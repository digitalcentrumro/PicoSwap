import { heartbeat } from './heartbeat';
import { database, ensureDatabaseSchema } from './db';
import { pushToAccount } from './push';
import { tryLock } from './redis';
import { loadWalletActivity, zerionBudget, zerionConfigured, alertWorthy, type WalletTrade } from './wallet-data';
import { flushAlertDigests, syncAlertWebhooks } from './realtime-alerts';

/**
 * Wallet alerts. Every TRACKER_POLL_MINUTES (default 15) the server reads recent activity for wallets
 * someone follows with alerts on, stores new events, and sends one summary per follower by web push.
 * Only trades made after someone started following alert them,
 * so following an active wallet never floods the follower with its history.
 * Off unless PICOSWAP_TRACKER_ALERTS_ENABLED=true (keep it off in local development).
 */
const MAX_WALLETS_PER_RUN = 60;
const RESERVED_FOR_USERS = 150;
const pollMinutes = () => Math.min(Math.max(Number(process.env.TRACKER_POLL_MINUTES) || 15, 5), 120);
let started = false;
let running = false;

const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

function describe(wallet: string, label: string | null, event: WalletTrade) {
  const who = label ? `${label} (${short(wallet)})` : short(wallet);
  const verb = ({ buy: 'bought', sell: 'sold', send: 'sent', receive: 'received' } as Record<string, string>)[event.side] ?? 'traded';
  return `${who} ${verb} ${event.tokenSymbol}${event.amountUsd ? ` worth ${usd.format(event.amountUsd)}` : ''} on ${event.chain}.`;
}

async function pollOnce() {
  if (running) return;
  running = true;
  const db = database();
  try {
    await syncAlertWebhooks();
    await flushAlertDigests().catch((error) => console.error('Alert digest failed', error instanceof Error ? error.message : 'unknown'));
    heartbeat('TRACKER');
    if (!db || !zerionConfigured() || !(await tryLock('tracker-poll', 10 * 60))) return;
    // Background polling never eats into the calls people need on Portfolio and Tracker: it pauses when
    // fewer than RESERVED_FOR_USERS daily calls are left, and checks only a few wallets per run on small plans.
    if (zerionBudget.dayRemaining < RESERVED_FOR_USERS) return;
    // At most half the plan's daily calls go to background polling, spread evenly over the day's runs
    // (Developer plan: 2,000/day, 15-minute runs → 10 wallets per run).
    const runsPerDay = Math.max(1, Math.floor(1440 / pollMinutes()));
    const perRun = Number.isFinite(zerionBudget.dayLimit)
      ? Math.max(1, Math.min(MAX_WALLETS_PER_RUN, Math.floor((zerionBudget.dayLimit * 0.5) / runsPerDay)))
      : 2;
    await ensureDatabaseSchema();
    const { rows: wallets } = await db.query(`SELECT wallet, MIN(created_at) AS followed_since
      FROM pico_tracked_wallets WHERE alerts GROUP BY wallet ORDER BY random() LIMIT $1`, [perRun]);
    const fresh = new Map<string, WalletTrade[]>();
    for (const { wallet, followed_since: followedSince } of wallets) {
      const since = new Date(followedSince).getTime();
      let activity: WalletTrade[];
      try { activity = await loadWalletActivity(wallet); } catch { continue; }
      const added: WalletTrade[] = [];
      for (const event of activity.slice(0, 20)) {
        const at = Date.parse(event.at);
        if (!Number.isFinite(at)) continue;
        const inserted = await db.query('INSERT INTO pico_wallet_events (wallet,tx_hash,occurred_at,payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [wallet, event.hash, new Date(at), JSON.stringify(event)]);
        // New to us, made after the wallet was first followed, and worth telling someone about.
        if (inserted.rowCount && at >= since && alertWorthy(event)) added.push(event);
      }
      if (added.length) fresh.set(wallet, added);
    }
    if (!fresh.size) return;
    const { rows: followers } = await db.query(`SELECT t.account_address, t.account_namespace, t.wallet, t.label, t.created_at AS followed_at
      FROM pico_tracked_wallets t WHERE t.alerts AND t.wallet = ANY($1)`, [[...fresh.keys()]]);
    const byAccount = new Map<string, { lines: string[]; address: string; namespace: string }>();
    for (const row of followers) {
      const key = `${row.account_namespace}:${row.account_address}`;
      const entry = byAccount.get(key) ?? { lines: [] as string[], address: row.account_address, namespace: row.account_namespace };
      // Each follower only hears about trades from after they followed this wallet.
      const followedAt = new Date(row.followed_at).getTime();
      for (const event of fresh.get(row.wallet) ?? []) if (Date.parse(event.at) >= followedAt) entry.lines.push(describe(row.wallet, row.label, event));
      byAccount.set(key, entry);
    }
    for (const entry of byAccount.values()) {
      if (!entry.lines.length) continue;
      const lines = entry.lines.slice(0, 12);
      const delivered = await pushToAccount({ address: entry.address, namespace: entry.namespace }, 'wallet', { title: lines.length === 1 ? 'Wallet alert' : `${lines.length} new wallet trades`, body: lines[0], url: '/tracker', tag: 'wallet-digest' }).catch(() => false);
      if (delivered) await db.query('UPDATE pico_alert_contacts SET last_alert_at=now() WHERE account_address=$1 AND account_namespace=$2', [entry.address, entry.namespace]);
    }
    await db.query("DELETE FROM pico_wallet_events WHERE occurred_at < now() - interval '30 days'");
  } catch (error) {
    console.error('Wallet alert poll failed', error instanceof Error ? error.message : 'unknown');
  } finally {
    running = false;
  }
}

export function startTrackerScheduler() {
  if (started || process.env.PICOSWAP_TRACKER_ALERTS_ENABLED !== 'true') return;
  started = true;
  const minutes = pollMinutes();
  const first = setTimeout(() => { void pollOnce(); }, 20_000);
  first.unref?.();
  const interval = setInterval(() => { void pollOnce(); }, minutes * 60_000);
  interval.unref?.();
}
