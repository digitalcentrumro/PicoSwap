import type { APIRoute } from 'astro';
import { database, ensureDatabaseSchema } from '../../server/db';
import { sharedRateLimit } from '../../server/redis';
import { sessionAccount } from '../../server/session';
import { isEvmAddress, isSolanaAddress, walletKey } from '../../server/wallet-data';
import { followAllowance } from '../../server/follow-limits';
import { ALCHEMY_NETWORKS, alchemyConfigured, heliusConfigured, scheduleAlertWebhookSync } from '../../server/realtime-alerts';
import { clientIp } from '../../server/client-ip';

export const prerender = false;

/** Chains whose wallets get instant (webhook) alerts; the rest are checked every few minutes. */
const realtimeChains = () => [...(heliusConfigured() ? ['Solana'] : []), ...(alchemyConfigured() ? ALCHEMY_NETWORKS.map((n) => n.label) : [])];

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** Wallets the signed-in account follows, plus its alert settings. */
export const GET: APIRoute = async ({ request }) => {
  const db = database();
  if (!db) return json({ error: 'Tracking is not configured yet.' }, 503);
  await ensureDatabaseSchema();
  const user = await sessionAccount(request);
  if (!user) return json({ wallets: [], signedIn: false, channels: { email: false }, realtime: realtimeChains() });
  const [wallets, contact] = await Promise.all([
    db.query('SELECT wallet, label, alerts, created_at AS "createdAt" FROM pico_tracked_wallets WHERE account_address=$1 AND account_namespace=$2 ORDER BY created_at DESC', [user.address, user.namespace]),
    db.query('SELECT email, email_verified_at AS "emailVerifiedAt" FROM pico_alert_contacts WHERE account_address=$1 AND account_namespace=$2', [user.address, user.namespace]),
  ]);
  const allowance = await followAllowance(user);
  return json({ signedIn: true, wallets: wallets.rows, contact: contact.rows[0] ?? null, channels: { email: false }, allowance, realtime: realtimeChains() });
};

export const POST: APIRoute = async ({ request, clientAddress, url }) => {
  const wait = await sharedRateLimit('tracker-write', clientIp(request, clientAddress), 30, 60);
  if (wait) return json({ error: 'Too many changes. Try again shortly.' }, 429);
  const db = database();
  if (!db) return json({ error: 'Tracking is not configured yet.' }, 503);
  await ensureDatabaseSchema();
  const user = await sessionAccount(request);
  if (!user) return json({ error: 'Sign in with your wallet to follow wallets.' }, 401);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  const raw = typeof body?.wallet === 'string' ? body.wallet.trim() : '';
  const wallet = isEvmAddress(raw) || isSolanaAddress(raw) ? walletKey(raw) : '';

  if (body?.action === 'follow') {
    if (!wallet) return json({ error: 'Enter a valid EVM or Solana wallet address.' }, 400);
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 40) : null;
    const [count, existing] = await Promise.all([
      db.query('SELECT COUNT(*)::int AS n FROM pico_tracked_wallets WHERE account_address=$1 AND account_namespace=$2', [user.address, user.namespace]),
      db.query('SELECT 1 FROM pico_tracked_wallets WHERE account_address=$1 AND account_namespace=$2 AND wallet=$3', [user.address, user.namespace, wallet]),
    ]);
    const allowance = await followAllowance(user);
    if (!existing.rowCount && Number(count.rows[0]?.n) >= allowance.limit) {
      return json({ error: allowance.next ? `${allowance.limit} wallets at ${allowance.level} · ${allowance.next.level}: ${allowance.next.limit}` : `You can follow up to ${allowance.limit} wallets.` }, 409);
    }
    await db.query(`INSERT INTO pico_tracked_wallets (account_address,account_namespace,wallet,label) VALUES ($1,$2,$3,$4)
      ON CONFLICT (account_address,account_namespace,wallet) DO UPDATE SET label=COALESCE(EXCLUDED.label,pico_tracked_wallets.label)`, [user.address, user.namespace, wallet, label || null]);
    scheduleAlertWebhookSync();
    return json({ ok: true });
  }
  if (body?.action === 'unfollow') {
    await db.query('DELETE FROM pico_tracked_wallets WHERE account_address=$1 AND account_namespace=$2 AND wallet=$3', [user.address, user.namespace, wallet]);
    scheduleAlertWebhookSync();
    return json({ ok: true });
  }
  if (body?.action === 'alerts' && typeof body.enabled === 'boolean') {
    await db.query('UPDATE pico_tracked_wallets SET alerts=$4 WHERE account_address=$1 AND account_namespace=$2 AND wallet=$3', [user.address, user.namespace, wallet, body.enabled]);
    scheduleAlertWebhookSync();
    return json({ ok: true });
  }
  if (body?.action === 'email') {
    // Email alerts were removed (alerts are instant: push; Telegram alerts went with the public bot on 4 Dec 2026). Removing a saved address still works.
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email) return json({ error: 'Email alerts are no longer offered. Turn on push notifications for instant alerts.' }, 410);
    await db.query('UPDATE pico_alert_contacts SET email=NULL,email_verified_at=NULL,email_token_hash=NULL,updated_at=now() WHERE account_address=$1 AND account_namespace=$2', [user.address, user.namespace]);
    return json({ ok: true, removed: true });
  }
  return json({ error: 'Unknown action.' }, 400);
};
