import { database } from './db';
import { getRelayRequestScope } from './relay-scope';
import { cached, tryLock } from './redis';
import { isDraining } from './shutdown';
import { swapOrigin } from '../lib/site';

/**
 * Swap success rate for the Status page: how many of PicoSwap's own Relay requests (scoped to our app / API key,
 * like the Rewards ledger) ended in success, failure or refund, per UTC day. Counts only, no wallets or amounts.
 * Refreshed at most once an hour (Redis lock + cache), so the Status page never waits on Relay for long.
 */
export type SwapOutcomeStatus = 'success' | 'failure' | 'refund';
export const SWAP_OUTCOME_STATUSES: SwapOutcomeStatus[] = ['success', 'failure', 'refund'];
export type SwapSuccess = { days7: { success: number; failure: number; refund: number; rate: number | null }; sinceIso: string };

const WINDOW_DAYS = 7;
const MAX_PAGES_PER_STATUS = 20;
const DAY_MS = 86_400_000;

let schemaReady: Promise<void> | null = null;
function ensureSchema() {
  const db = database();
  if (!db) return Promise.resolve();
  schemaReady ??= db.query(`CREATE TABLE IF NOT EXISTS pico_swap_outcomes (
      day date NOT NULL, status text NOT NULL CHECK (status IN ('success','failure','refund')), requests integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (day, status)
    )`).then(() => undefined).catch((error) => { schemaReady = null; throw error; });
  return schemaReady;
}

const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Counts requests per UTC day for one status, newest first, until the window start (or the page cap). */
async function countStatus(status: SwapOutcomeStatus, sinceMs: number, apiKey: string, scope: { parameter: string; value: string }) {
  const counts = new Map<string, number>();
  const query = new URLSearchParams({ limit: '100', status, sortBy: 'createdAt', sortDirection: 'desc' });
  query.set(scope.parameter, scope.value);
  for (let page = 0; page < MAX_PAGES_PER_STATUS; page += 1) {
    const response = await fetch(`https://api.relay.link/requests/v3?${query}`, { headers: { 'x-api-key': apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Relay requests returned ${response.status}`);
    const body = await response.json() as { requests?: Array<{ status?: string; createdAt?: string }>; continuation?: string };
    let reachedStart = false;
    for (const request of body.requests ?? []) {
      const at = Date.parse(request.createdAt || '');
      if (!Number.isFinite(at)) continue;
      if (at < sinceMs) { reachedStart = true; break; }
      if (request.status?.toLowerCase() !== status) continue;
      const day = utcDay(at);
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    if (reachedStart || !body.continuation) break;
    query.set('continuation', body.continuation);
  }
  return counts;
}

/** Pulls the last WINDOW_DAYS of outcomes from Relay and stores daily counts. One run per hour across replicas. */
export async function syncSwapOutcomes() {
  const db = database();
  const apiKey = env('RELAY_API_KEY');
  const scope = getRelayRequestScope();
  if (!db || !apiKey || !scope) return false;
  if (!(await tryLock('swap-outcomes-sync', 3_300))) return false;
  await ensureSchema();
  const sinceMs = Date.now() - WINDOW_DAYS * DAY_MS;
  // Today and the previous WINDOW_DAYS days; the oldest day is partial, so it's only ever topped up, not replaced.
  const firstFullDay = utcDay(sinceMs + DAY_MS);
  for (const status of SWAP_OUTCOME_STATUSES) {
    const counts = await countStatus(status, sinceMs, apiKey, scope);
    for (let ms = Date.parse(`${firstFullDay}T00:00:00Z`); ms <= Date.now(); ms += DAY_MS) {
      const day = utcDay(ms);
      await db.query(`INSERT INTO pico_swap_outcomes (day,status,requests,updated_at) VALUES ($1,$2,$3,now())
        ON CONFLICT (day,status) DO UPDATE SET requests=EXCLUDED.requests, updated_at=now()`, [day, status, counts.get(day) ?? 0]);
    }
  }
  await db.query(`DELETE FROM pico_swap_outcomes WHERE day < (now() - interval '120 days')::date`);
  return true;
}

/** Success rate over the last 7 full days plus today. null when nothing is configured or no swaps ended yet. */
export function swapSuccessSummary(): Promise<SwapSuccess | null> {
  return cached('swap-success:v1', 3_600, async () => {
    const db = database();
    if (!db || !getRelayRequestScope()) return null;
    await syncSwapOutcomes().catch((error) => console.warn('Swap outcome sync failed', error instanceof Error ? error.message : 'unknown'));
    await ensureSchema();
    const result = await db.query(`SELECT status, COALESCE(SUM(requests),0)::int AS requests, MIN(day) AS since FROM pico_swap_outcomes
      WHERE day >= (now() - interval '7 days')::date GROUP BY status`);
    const total = (status: SwapOutcomeStatus) => Number(result.rows.find((row: { status: string }) => row.status === status)?.requests) || 0;
    const success = total('success'); const failure = total('failure'); const refund = total('refund');
    const ended = success + failure + refund;
    if (!ended) return null;
    const since = result.rows.map((row: { since: Date | string }) => new Date(row.since)).sort((a: Date, b: Date) => a.getTime() - b.getTime())[0];
    return { days7: { success, failure, refund, rate: Math.round((success / ended) * 1000) / 10 }, sinceIso: (since ?? new Date(Date.now() - 7 * DAY_MS)).toISOString() };
  });
}

/** Pure helper (tests): rate in % with one decimal, null without ended swaps. */
export function successRate(counts: { success: number; failure: number; refund: number }) {
  const ended = counts.success + counts.failure + counts.refund;
  return ended ? Math.round((counts.success / ended) * 1000) / 10 : null;
}

/** Pure helper (tests): whether the last two days' outcomes need an alert (enough swaps, and failures above the limit). */
export function failureAlertNeeded(counts: { success: number; failure: number; refund: number }, minEnded = 10, maxFailureShare = 0.05) {
  const ended = counts.success + counts.failure + counts.refund;
  return ended >= minEnded && (counts.failure + counts.refund) / ended > maxFailureShare;
}

let alertsStarted = false;
/**
 * Hourly (R5): refresh the outcome counts and, when more than 5% of the last two days' swaps failed or were refunded
 * (at least 10 swaps), write a warning to the server log (Railway). At most one every 12 hours. (Sent to the owner's
 * Telegram until the Telegram bot was removed on 4 Dec 2026.)
 */
export function startSwapFailureAlerts() {
  if (alertsStarted || import.meta.env.DEV) return;
  alertsStarted = true;
  const run = async () => {
    const db = database();
    if (!db || !getRelayRequestScope() || isDraining()) return;
    await syncSwapOutcomes().catch(() => false);
    await ensureSchema();
    const { rows } = await db.query(`SELECT status, COALESCE(SUM(requests),0)::int AS requests FROM pico_swap_outcomes
      WHERE day >= (now() - interval '1 day')::date GROUP BY status`);
    const count = (status: SwapOutcomeStatus) => Number(rows.find((row: { status: string }) => row.status === status)?.requests) || 0;
    const counts = { success: count('success'), failure: count('failure'), refund: count('refund') };
    if (!failureAlertNeeded(counts) || !(await tryLock('swap-failure-alert', 12 * 3600))) return;
    const ended = counts.success + counts.failure + counts.refund;
    const text = `⚠️ Swap failures are high: ${counts.failure} failed and ${counts.refund} refunded out of ${ended} swaps since yesterday (${successRate(counts)}% succeeded). Check ${swapOrigin()}/uptime and Relay's status.`;
    console.warn('[swap-outcomes]', text);
  };
  setTimeout(() => { void run().catch(() => undefined); }, 3 * 60_000).unref?.();
  setInterval(() => { void run().catch(() => undefined); }, 60 * 60_000).unref?.();
}
