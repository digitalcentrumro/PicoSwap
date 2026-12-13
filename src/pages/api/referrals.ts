import type { APIRoute } from 'astro';
import type { Pool } from 'pg';
import { randomBytes } from 'node:crypto';
import { database, ensureDatabaseSchema } from '../../server/db';
import { takeRateLimitToken } from '../../server/rate-limit';
import { TURNSTILE_ERROR, verifyTurnstile } from '../../server/turnstile';
import { getRelayRequestScope } from '../../server/relay-scope';
import { clientIp } from '../../server/client-ip';
import { isInviteCode, normalizeInvite } from '../../lib/invite-code';
import { sessionAccount } from '../../server/session';

/**
 * Invites: referral tracking only (no money, no fee perks). Invite codes (PICO-…) belong to the signed-in wallet, and an
 * invite applies to the signed-in wallet. Rules: one inviter per wallet, set before its first trade, never its own code.
 */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const referralId = () => `PICO-${randomBytes(5).toString('hex').toUpperCase()}`;
type Wallet = { address: string; namespace: string };

/** The signed-in wallet's invite code and how many wallets it invited. No money, no leaderboard. */
export const GET: APIRoute = async ({ request, clientAddress }) => {
  const { retryAfterSeconds } = takeRateLimitToken('referrals-read', clientIp(request, clientAddress), { globalCapacity: 2400, globalPerSecond: 40, clientCapacity: 30, clientPerSecond: 0.5 });
  if (retryAfterSeconds) return json({ error: 'Busy. Try again shortly.' }, 429);
  const db = database();
  if (!db) return json({ error: 'Invite storage is not configured yet.' }, 503);
  await ensureDatabaseSchema();
  const user = await sessionAccount(request).catch(() => null);
  if (!user) return json({ authenticated: false, profile: null });
  const profile = await ensureInviteProfile(db, user);
  const invited = await db.query('SELECT COUNT(*)::int AS count FROM pico_referral_attributions WHERE referrer_address=$1 AND referrer_namespace=$2', [user.address, user.namespace]);
  // `handle` stays null (usernames were removed); kept so older app versions read the same shape.
  return json({ authenticated: true, profile: { ...profile, handle: null, address: user.address, namespace: user.namespace, referredWallets: Number(invited.rows[0]?.count) || 0 } });
};

/** The wallet's invite profile (its PICO-… code), made on first use. */
export async function ensureInviteProfile(db: Pool, user: Wallet) {
  await db.query(`INSERT INTO pico_referral_profiles (address,namespace,referral_id,public_opt_in,public_opted_in_at)
    VALUES ($1,$2,$3,true,now()) ON CONFLICT (address,namespace) DO UPDATE SET updated_at=now()`, [user.address, user.namespace, referralId()]);
  const { rows } = await db.query('SELECT referral_id AS "referralId", public_opt_in AS "publicOptIn", created_at AS "createdAt" FROM pico_referral_profiles WHERE address=$1 AND namespace=$2', [user.address, user.namespace]);
  return rows[0] as { referralId: string; publicOptIn: boolean; createdAt: string };
}

/**
 * True once the wallet traded through PicoSwap: a swap (Relay, in this app's scope), a direct swap or an order fill.
 */
async function walletHasTraded(db: Pool, user: Wallet, scopeKey: string | null) {
  const wallets = [...new Set([user.address, user.address.toLowerCase()])];
  const checks: Array<[string, unknown[]]> = [
    ...(scopeKey ? [[`SELECT 1 FROM pico_relay_swaps WHERE request_status='success' AND relay_scope_key=$2 AND wallet_address = ANY($1) LIMIT 1`, [wallets, scopeKey]] as [string, unknown[]]] : []),
    ['SELECT 1 FROM pico_direct_swaps WHERE wallet_address = ANY($1) LIMIT 1', [wallets]],
    ['SELECT 1 FROM pico_order_fills WHERE wallet_address = ANY($1) LIMIT 1', [wallets]],
  ];
  for (const [sql, params] of checks) {
    const { rowCount } = await db.query(sql, params).catch(() => ({ rowCount: 0 }));
    if (rowCount) return true;
  }
  return false;
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  // The welcome status is a read (on the read budget), so it never uses up the few writes a new wallet needs right
  // after it (applying an invite).
  const { retryAfterSeconds } = body?.action === 'welcome-status'
    ? takeRateLimitToken('referrals-read', clientIp(request, clientAddress), { globalCapacity: 2400, globalPerSecond: 40, clientCapacity: 30, clientPerSecond: 0.5 })
    : takeRateLimitToken('referrals-write', clientIp(request, clientAddress), { globalCapacity: 12, globalPerSecond: 0.15, clientCapacity: 4, clientPerSecond: 0.03 });
  if (retryAfterSeconds) return json({ error: 'Please wait a moment and try again.' }, 429);
  const db = database();
  if (!db) return json({ error: 'Invite storage is not configured yet.' }, 503);
  await ensureDatabaseSchema();

  const user = await sessionAccount(request).catch(() => null);
  if (!user) return json({ error: 'Sign in to manage invites.' }, 401);
  // The welcome pop-up: can this wallet still use an invite code (once, before its first trade)?
  if (body?.action === 'welcome-status') {
    const relayScope = getRelayRequestScope();
    const [attribution, traded] = await Promise.all([
      db.query('SELECT referral_id FROM pico_referral_attributions WHERE referred_address=$1 AND referred_namespace=$2', [user.address, user.namespace]),
      walletHasTraded(db, user, relayScope?.key ?? null),
    ]);
    const appliedCode = attribution.rows[0]?.referral_id ?? null;
    return json({ referral: { appliedCode, canApply: !appliedCode && !traded } });
  }
  if (body?.action === 'attribute') {
    if (!(await verifyTurnstile(body.turnstileToken, clientIp(request, clientAddress)))) return json({ error: TURNSTILE_ERROR }, 403);
    const relayScope = getRelayRequestScope();
    const invite = normalizeInvite(body.referralId);
    const code = invite && isInviteCode(invite) ? invite : null;
    if (!code) return json({ error: 'Enter an invite code (like PICO-1A2B3C4D5E).' }, 400);
    const inviter = await db.query('SELECT address,namespace FROM pico_referral_profiles WHERE referral_id=$1', [code]);
    if (!inviter.rows[0]) return json({ error: 'We couldn’t find that invite code.' }, 404);
    const sameWallet = inviter.rows[0].namespace === user.namespace
      && (user.namespace === 'eip155' ? String(inviter.rows[0].address).toLowerCase() === user.address.toLowerCase() : inviter.rows[0].address === user.address);
    if (sameWallet) return json({ error: 'You cannot use your own invite code.' }, 400);
    const existing = await db.query('SELECT referral_id FROM pico_referral_attributions WHERE referred_address=$1 AND referred_namespace=$2', [user.address, user.namespace]);
    if (existing.rows[0]) return existing.rows[0].referral_id === code ? json({ ok: true, alreadyAttributed: true }) : json({ error: 'An invite can only be applied once to a wallet.' }, 409);
    if (await walletHasTraded(db, user, relayScope?.key ?? null)) return json({ error: 'Invites must be applied before your first trade on PicoSwap.' }, 409);
    await db.query(`INSERT INTO pico_referral_attributions (referred_address,referred_namespace,referrer_address,referrer_namespace,referral_id)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (referred_address,referred_namespace) DO NOTHING`, [user.address, user.namespace, inviter.rows[0].address, inviter.rows[0].namespace, code]);
    return json({ ok: true, attributed: true });
  }
  return json({ error: 'Unknown referral action.' }, 400);
};
