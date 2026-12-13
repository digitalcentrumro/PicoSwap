import type { APIRoute } from 'astro';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { verifyWalletSignature } from '../../../server/wallet-signature';
import { isSanctioned } from '../../../server/sanctions';
import { sendInboxEmail } from '../../../server/notify';
import { noteSignIn } from '../../../server/first-seen';
import { database, ensureDatabaseSchema, normalizeAccountAddress } from '../../../server/db';
import { takeRateLimitToken } from '../../../server/rate-limit';
import { signInMessage, signInOrigin } from '../../../server/sign-in-message';
import { clientIp } from '../../../server/client-ip';
import { sessionCookieHeaders, sessionToken } from '../../../server/session';

/**
 * Wallet sessions (wallet model v3, owner 4 Dec 2026: no PicoSwap accounts). A wallet proves itself once with a
 * signature; the session is that wallet (address, namespace) for 30 days. POST {action:'challenge'} → the message to
 * sign; POST {action:'verify'} → the session cookie. GET says who is signed in; DELETE signs out.
 */
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const cookieValue = sessionToken;

export const GET: APIRoute = async ({ request, clientAddress, url }) => {
  const { retryAfterSeconds } = takeRateLimitToken('account-session-check', clientIp(request, clientAddress), { globalCapacity: 60, globalPerSecond: 1, clientCapacity: 30, clientPerSecond: 0.5 });
  if (retryAfterSeconds) return json({ authenticated: false }, 429);
  const token = cookieValue(request);
  const db = database();
  if (!db || !token) return json({ authenticated: false });
  await ensureDatabaseSchema();
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return json({ authenticated: false });
  const { rows } = await db.query('SELECT address, namespace, expires_at AS "expiresAt" FROM pico_wallet_sessions WHERE token_hash=$1 AND expires_at>now()', [hash(token)]);
  if (!rows[0]) return json({ authenticated: false });
  void db.query(`UPDATE pico_wallet_sessions SET last_used_at=now() WHERE token_hash=$1 AND (last_used_at IS NULL OR last_used_at < now() - interval '10 minutes')`, [hash(token)]).catch(() => undefined);
  const maxAge = Math.max(0, Math.floor((new Date(rows[0].expiresAt).getTime() - Date.now()) / 1000));
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
  for (const line of sessionCookieHeaders(url, token, maxAge)) headers.append('Set-Cookie', line);
  const address = String(rows[0].address);
  const namespace = String(rows[0].namespace);
  return new Response(JSON.stringify({ authenticated: true, address, namespace, expiresAt: new Date(rows[0].expiresAt).toISOString() }), { headers });
};

export const DELETE: APIRoute = async ({ request, clientAddress, url }) => {
  const { retryAfterSeconds } = takeRateLimitToken('account-session-delete', clientIp(request, clientAddress), { globalCapacity: 20, globalPerSecond: 0.3, clientCapacity: 10, clientPerSecond: 0.1 });
  if (retryAfterSeconds) return json({ error: 'Please wait before signing out again.' }, 429);
  const token = cookieValue(request);
  const db = database();
  if (db && token) {
    await ensureDatabaseSchema();
    if (/^[A-Za-z0-9_-]{30,100}$/.test(token)) await db.query('DELETE FROM pico_wallet_sessions WHERE token_hash=$1', [hash(token)]);
  }
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  for (const line of sessionCookieHeaders(url, '', 0)) headers.append('Set-Cookie', line);
  return new Response(null, { status: 204, headers });
};

export const POST: APIRoute = async ({ request, clientAddress, url }) => {
  const { retryAfterSeconds } = takeRateLimitToken('account-session', clientIp(request, clientAddress), {
    globalCapacity: 20, globalPerSecond: 0.5, clientCapacity: 8, clientPerSecond: 0.1,
  });
  if (retryAfterSeconds) return json({ error: 'Please wait before trying again.' }, 429);
  const db = database();
  if (!db) return json({ error: 'Account storage is not configured yet.' }, 503);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  const namespace = body?.namespace;
  const address = typeof body?.address === 'string' ? body.address.trim() : '';
  if (!['solana', 'eip155'].includes(namespace) || address.length > 64) return json({ error: 'Connect a supported wallet.' }, 400);
  if (namespace === 'eip155' && !/^0x[a-f\d]{40}$/i.test(address)) return json({ error: 'Invalid EVM address.' }, 400);
  if (namespace === 'solana') {
    try { if (new PublicKey(address).toBase58() !== address) throw new Error(); }
    catch { return json({ error: 'Invalid Solana address.' }, 400); }
  }
  const normalized = normalizeAccountAddress(address, namespace);
  await ensureDatabaseSchema();

  if (body.action === 'challenge') {
    const id = randomUUID();
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + 5 * 60_000);
    const message = signInMessage({ origin: signInOrigin(url), address, namespace, nonce: randomBytes(16).toString('hex'), issuedAt, expiresAt });
    await db.query('INSERT INTO pico_wallet_challenges (id,address,namespace,message,expires_at) VALUES ($1,$2,$3,$4,$5)', [id, normalized, namespace, message, expiresAt]);
    return json({ challengeId: id, message, expiresAt: expiresAt.toISOString() });
  }

  if (body.action !== 'verify' || typeof body.challengeId !== 'string' || typeof body.signature !== 'string') return json({ error: 'Invalid sign-in request.' }, 400);
  const { rows } = await db.query('SELECT id,message FROM pico_wallet_challenges WHERE id=$1 AND address=$2 AND namespace=$3 AND used_at IS NULL AND expires_at>now()', [body.challengeId, normalized, namespace]);
  if (!rows.length) return json({ error: 'Sign-in request expired. Please try again.' }, 401);
  const message = String(rows[0].message);
  const valid = await verifyWalletSignature(namespace, address, message, body.signature, Number(body.chainId));
  if (!valid) return json({ error: 'Wallet signature could not be verified.' }, 401);
  // Sanctioned wallets get no session. Fails open: if screening is down, sign-in still works (payouts re-screen).
  if (await isSanctioned(normalized).catch(() => false)) {
    void sendInboxEmail('Sign-in blocked: sanctioned wallet', [['Address', normalized], ['Namespace', namespace]]).catch(() => undefined);
    return json({ error: 'This wallet can’t be used with PicoSwap.' }, 403);
  }
  const consumed = await db.query('UPDATE pico_wallet_challenges SET used_at=now() WHERE id=$1 AND used_at IS NULL AND expires_at>now()', [body.challengeId]);
  if (!consumed.rowCount) return json({ error: 'Sign-in request was already used.' }, 401);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60_000);
  // The session is the wallet itself (wallet model v3). PicoSwap's own wallets sign in like any other (the owner uses
  // the Operations wallet).
  await db.query('INSERT INTO pico_wallet_sessions (token_hash,address,namespace,expires_at,last_used_at) VALUES ($1,$2,$3,$4,now())',
    [hash(token), normalized, namespace, expiresAt]);
  // A wallet's very first sign-in is recorded (onboarding); in the background, so sign-in never waits on it.
  void noteSignIn(normalized);
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const line of sessionCookieHeaders(url, token, 2592000)) headers.append('Set-Cookie', line);
  return new Response(JSON.stringify({ address: normalized, namespace, expiresAt: expiresAt.toISOString() }), { headers });
};
