import type { APIRoute } from 'astro';
import { database, ensureDatabaseSchema } from '../../../server/db';
import { getRelayRequestScope } from '../../../server/relay-scope';
import { takeRateLimitToken } from '../../../server/rate-limit';
import { cached } from '../../../server/redis';
import { clientIp } from '../../../server/client-ip';
import { dailyStatsWindow } from '../../../lib/daily-stats';
import { orderFillsCheckedThrough } from '../../../server/order-fills';
import { publicUrl } from '../../../lib/site';

export const prerender = false;

/**
 * Public daily stats for data sites such as DefiLlama: one UTC day of PicoSwap swap volume and fees, per chain the
 * swap was paid from (Relay chain ids, e.g. 792703809 = Solana, 8453 = Base). Totals only, no addresses or wallets.
 *
 * - `relay`: swaps PicoSwap routed through Relay. `sameChain` / `crossChain` split by whether the swap arrived on the
 *   chain it was paid from. Fees are PicoSwap's Relay app fees: `rewardsPoolUsd` (the part paid back to traders as
 *   USDC Rewards) and `picoswapUsd` (PicoSwap's earnings). `referralsUsd` is the part of `picoswapUsd` owed to
 *   referrers on that day's swaps (level 1 and 2 referral earnings, recorded per swap by the ledger sync).
 * - `direct`: "better price" swaps through 0x or Jupiter. `feesUsd` there is an estimate (volume × recorded fee
 *   rate), not a recorded charge.
 *
 * `complete` is true only once the Relay ledger sync has checked past the end of the day, so a day still syncing is
 * never mistaken for a quiet one.
 *
 * - `orders` (separate, with its own `complete`): limit orders and DCA placed through PicoSwap that filled that day, per
 *   chain. EVM limit orders settle through CoW Protocol (PicoSwap's partner fee, recorded per fill as volume × its
 *   rate); Solana limit orders and DCA through Jupiter Trigger and Recurring (no PicoSwap fee, so `feesUsd` is 0).
 *   Fills come from CoW's and Jupiter's own APIs; dollar values use DefiLlama's token prices at the fill time.
 *   `unpricedFills` counts fills with no price for either token (not in `volumeUsd`). Recorded from 24 Nov 2026.
 *   `toTradersUsd` / `toReferrersUsd`: the part of `feesUsd` paid back to traders and to their inviters.
 *
 * `rewardsPoolUsd`, `referralsUsd`, `toTradersUsd` and `toReferrersUsd` are kept for older ledger rows; new trades send
 * every fee to Operations.
 * `GET /api/stats/daily?date=YYYY-MM-DD`. Cached 5 minutes.
 */
export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const { retryAfterSeconds } = takeRateLimitToken('stats-daily', clientIp(request, clientAddress), { globalCapacity: 600, globalPerSecond: 10, clientCapacity: 60, clientPerSecond: 1 });
  if (retryAfterSeconds) return Response.json({ error: 'Too many requests.' }, { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } });
  const window = dailyStatsWindow(url.searchParams.get('date'), Date.now());
  if ('error' in window) return Response.json({ error: window.error }, { status: 400 });
  const db = database();
  const scope = getRelayRequestScope();
  if (!db || !scope) return Response.json({ error: 'Not configured.' }, { status: 503 });
  try {
    const stats = await cached(`stats-daily:v4:${scope.key}:${window.date}`, 300, async () => {
      await ensureDatabaseSchema();
      // A swap with no destination chain recorded stayed on its own chain: Relay gives same-chain swaps no separate
      // destination leg (checked against Relay's own request history, 23 Nov 2026).
      const [relay, direct, checked, referrals, fills, fillsChecked] = await Promise.all([
        db.query(`SELECT origin_chain_id AS "chainId",
            COUNT(*) FILTER (WHERE destination_chain_id IS NULL OR origin_chain_id = destination_chain_id)::int AS "sameSwaps",
            COALESCE(SUM(input_usd) FILTER (WHERE destination_chain_id IS NULL OR origin_chain_id = destination_chain_id),0)::float8 AS "sameVolume",
            COUNT(*) FILTER (WHERE destination_chain_id IS NOT NULL AND origin_chain_id <> destination_chain_id)::int AS "crossSwaps",
            COALESCE(SUM(input_usd) FILTER (WHERE destination_chain_id IS NOT NULL AND origin_chain_id <> destination_chain_id),0)::float8 AS "crossVolume",
            COALESCE(SUM(app_fee_usd),0)::float8 AS "rewardsPool",
            COALESCE(SUM(operations_fee_usd),0)::float8 AS "picoswap"
          FROM pico_relay_swaps
          WHERE relay_scope_key=$1 AND request_status='success' AND origin_chain_id IS NOT NULL AND created_at >= $2 AND created_at < $3
          GROUP BY origin_chain_id`, [scope.key, window.start, window.end]),
        db.query(`SELECT chain_id::int AS "chainId", COUNT(*)::int AS swaps, COALESCE(SUM(amount_usd),0)::float8 AS volume,
            COALESCE(SUM(amount_usd * fee_bps / 10000.0),0)::float8 AS fees
          FROM pico_direct_swaps WHERE amount_usd > 0 AND created_at >= $1 AND created_at < $2 GROUP BY chain_id`, [window.start, window.end]),
        db.query('SELECT continuation FROM pico_relay_sync_state WHERE state_key=$1', [`relay-request-ledger:${scope.key}:head:checked`]),
        // Referral earnings (levels 1 and 2) on the day's Relay swaps.
        db.query(`SELECT s.origin_chain_id AS "chainId", COALESCE(SUM(e.amount_usd),0)::float8 AS referrals
          FROM pico_referral_earnings e JOIN pico_relay_swaps s ON s.request_id = split_part(e.request_id, ':', 1)
          WHERE e.level < 3 AND s.relay_scope_key=$1 AND s.request_status='success' AND s.origin_chain_id IS NOT NULL
            AND s.created_at >= $2 AND s.created_at < $3
          GROUP BY s.origin_chain_id`, [scope.key, window.start, window.end]),
        db.query(`SELECT f.chain_id::bigint AS "chainId", f.kind, COUNT(*)::int AS fills, COALESCE(SUM(f.amount_usd), 0) AS volume,
            COALESCE(SUM(f.fee_usd), 0) AS fees, COUNT(*) FILTER (WHERE f.amount_usd IS NULL)::int AS unpriced,
            0 AS traders,
            COALESCE(SUM(e.amount_usd), 0) AS referrers
          FROM pico_order_fills f LEFT JOIN pico_referral_earnings e ON e.request_id = 'order:' || f.fill_id AND e.level = 1
          WHERE f.filled_at >= $1 AND f.filled_at < $2 GROUP BY f.chain_id, f.kind`, [window.start, window.end]),
        orderFillsCheckedThrough(),
      ]);
      const checkedMs = Date.parse(String(checked.rows[0]?.continuation || ''));
      // Late-finishing swaps are re-read for 15 minutes after they start (server/relay-ledger.ts HEAD_OVERLAP_MS); wait that long too.
      const complete = Number.isFinite(checkedMs) && checkedMs >= window.end.getTime() + 15 * 60_000;
      const chains = new Map<number, { chainId: number; relay: { sameChain: { swaps: number; volumeUsd: number }; crossChain: { swaps: number; volumeUsd: number }; fees: { rewardsPoolUsd: number; picoswapUsd: number; referralsUsd: number } }; direct: { swaps: number; volumeUsd: number; feesUsd: number } }>();
      const entry = (chainId: number) => {
        if (!chains.has(chainId)) chains.set(chainId, { chainId, relay: { sameChain: { swaps: 0, volumeUsd: 0 }, crossChain: { swaps: 0, volumeUsd: 0 }, fees: { rewardsPoolUsd: 0, picoswapUsd: 0, referralsUsd: 0 } }, direct: { swaps: 0, volumeUsd: 0, feesUsd: 0 } });
        return chains.get(chainId)!;
      };
      const round = (value: unknown) => Math.round((Number(value) || 0) * 1e6) / 1e6;
      for (const row of relay.rows) {
        const item = entry(Number(row.chainId));
        item.relay.sameChain = { swaps: Number(row.sameSwaps) || 0, volumeUsd: round(row.sameVolume) };
        item.relay.crossChain = { swaps: Number(row.crossSwaps) || 0, volumeUsd: round(row.crossVolume) };
        item.relay.fees = { ...item.relay.fees, rewardsPoolUsd: round(row.rewardsPool), picoswapUsd: round(row.picoswap) };
      }
      // Owed to referrers out of PicoSwap's earnings, never more than those earnings.
      for (const row of referrals.rows) {
        const item = entry(Number(row.chainId));
        item.relay.fees.referralsUsd = round(Math.min(Number(row.referrals) || 0, item.relay.fees.picoswapUsd));
      }
      for (const row of direct.rows) entry(Number(row.chainId)).direct = { swaps: Number(row.swaps) || 0, volumeUsd: round(row.volume), feesUsd: round(row.fees) };
      // Limit and DCA fills: kept apart from `chains`, with their own completeness (a full sync pass after the day ended).
      type OrderTotals = { fills: number; volumeUsd: number; feesUsd: number; unpricedFills: number; toTradersUsd: number; toReferrersUsd: number };
      const empty = (): OrderTotals => ({ fills: 0, volumeUsd: 0, feesUsd: 0, unpricedFills: 0, toTradersUsd: 0, toReferrersUsd: 0 });
      const orderChains = new Map<number, { chainId: number; limit: OrderTotals; dca: OrderTotals }>();
      for (const row of fills.rows) {
        const chainId = Number(row.chainId);
        if (!orderChains.has(chainId)) orderChains.set(chainId, { chainId, limit: empty(), dca: empty() });
        orderChains.get(chainId)![row.kind === 'dca' ? 'dca' : 'limit'] = { fills: Number(row.fills) || 0, volumeUsd: round(row.volume), feesUsd: round(row.fees), unpricedFills: Number(row.unpriced) || 0,
          toTradersUsd: round(row.traders), toReferrersUsd: round(Math.min(Number(row.referrers) || 0, Number(row.fees) || 0)) };
      }
      const ordersComplete = Boolean(fillsChecked && fillsChecked.getTime() >= window.end.getTime() + 15 * 60_000);
      return {
        date: window.date,
        start: window.start.toISOString(),
        end: window.end.toISOString(),
        complete,
        checkedThrough: Number.isFinite(checkedMs) ? new Date(checkedMs).toISOString() : null,
        chains: [...chains.values()].sort((a, b) => a.chainId - b.chainId),
        orders: {
          complete: ordersComplete,
          checkedThrough: fillsChecked ? fillsChecked.toISOString() : null,
          chains: [...orderChains.values()].sort((a, b) => a.chainId - b.chainId),
        },
        source: publicUrl('/docs/trading/fees'),
      };
    });
    // A finished day never changes, so it can be cached longer by clients.
    return Response.json(stats, { headers: { 'Cache-Control': `public, max-age=${stats.complete && stats.orders.complete ? 3600 : 60}`, 'Access-Control-Allow-Origin': '*' } });
  } catch (error) {
    console.error('Daily stats failed', error instanceof Error ? error.message : 'unknown');
    return Response.json({ error: 'Stats are not available right now.' }, { status: 502 });
  }
};
