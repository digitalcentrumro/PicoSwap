import { database, ensureDatabaseSchema } from './db';
import { RELAY_BITCOIN_CHAIN_ID, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';
import { getRelayRequestScope } from './relay-scope';
import { previousPayoutAddresses } from './previous-payout-addresses';

/**
 * The Relay swap ledger (moved out of the old /api/rewards on 4 Dec 2026, when rewards were removed): Relay's request
 * history into pico_relay_swaps / pico_relay_volume_requests, synced every minute by server/rewards-scheduler.ts.
 * Treasury, the public daily stats (/api/stats/daily, DefiLlama), profiles and the invite rules read it.
 * Fees go to Operations; older rows may carry a Rewards-wallet part (app_fee_usd) from before 4 Dec 2026.
 */

type RelayRequest = {
  id?: string; status?: string; user?: string; sender?: string; createdAt?: string;
  data?: {
    route?: { actual?: { origin?: { inputCurrency?: { amountUsd?: string; currency?: { chainId?: number } }; outputCurrency?: { currency?: { chainId?: number; address?: string } } }; destination?: { outputCurrency?: { currency?: { chainId?: number; address?: string } } } } };
    appFees?: { actual?: Array<{ recipient?: string; amountUsd?: string }> };
    fees?: { actual?: { sponsored?: { usd?: string } }; quoted?: { sponsored?: { usd?: string } } };
    inTxs?: Array<{ txHash?: string; status?: string }>;
    outTxs?: Array<{ txHash?: string; status?: string }>;
  };
};

const lower = (value: unknown) => typeof value === 'string' ? value.toLowerCase() : '';
// The ledger keeps every Relay swap since tracking began (Treasury, daily stats, history).
const requestedStartMs = Date.parse(process.env.REWARDS_START_AT || import.meta.env.REWARDS_START_AT || '2026-11-16T00:00:00.000Z');
const REWARDS_START_MS = Number.isFinite(requestedStartMs) ? requestedStartMs : Date.parse('2026-11-16T00:00:00.000Z');
const requestedTrackingStartMs = Date.parse(process.env.REWARDS_TRACKING_START_AT || import.meta.env.REWARDS_TRACKING_START_AT || '2026-11-16T00:00:00.000Z');
const REWARDS_TRACKING_START_MS = Number.isFinite(requestedTrackingStartMs) ? requestedTrackingStartMs : Date.parse('2026-11-16T00:00:00.000Z');
const LEDGER_START_MS = Math.min(REWARDS_TRACKING_START_MS, REWARDS_START_MS);
const HEAD_OVERLAP_MS = 15 * 60_000;
const MAX_HEAD_PAGES = 10;
const BACKFILL_PAGES_PER_TICK = 3;

async function syncRelayRequests() {
  const tickStartedMs = Date.now();
  const db = database();
  const apiKey = (process.env.RELAY_API_KEY || import.meta.env.RELAY_API_KEY || '').trim();
  if (!db || !apiKey) return;
  const scope = getRelayRequestScope();
  if (!scope) {
    console.error('Relay request sync skipped because no valid app or API key scope is configured.');
    return;
  }
  await ensureDatabaseSchema();
  const query = new URLSearchParams({ limit: '100', status: 'success', sortBy: 'createdAt', sortDirection: 'desc' });
  query.set(scope.parameter, scope.value);
  const rewardsRecipient = lower(process.env.PUBLIC_RELAY_REWARDS_FEE_RECIPIENT || import.meta.env.PUBLIC_RELAY_REWARDS_FEE_RECIPIENT);
  const operationsRecipient = lower(process.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT || import.meta.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT);
  // The Referral Rewards wallet (reserve) is part of PicoSwap's side of the fee: operations_fee_usd = reserve + Operations.
  const reserveRecipient = lower(process.env.PUBLIC_RELAY_REFERRAL_RESERVE_RECIPIENT || import.meta.env.PUBLIC_RELAY_REFERRAL_RESERVE_RECIPIENT);
  // Fee addresses change over time (the Rewards fee moved to the payout bot; a seed rotation moves both bot
  // accounts). Re-synced history must keep crediting fees paid to earlier addresses, so PAYOUT_PREVIOUS_ADDRESSES stay
  // recognised (an invalid entry stops the sync rather than drop fees).
  const previous = previousPayoutAddresses();
  const rewardsRecipients = new Set([rewardsRecipient, ...previous.rewards].filter(Boolean));
  const operationsRecipients = new Set([operationsRecipient, reserveRecipient, ...previous.reserve].filter(Boolean));
  // The reserve's own part, kept apart for Treasury ("Where every fee dollar goes"): it isn't PicoSwap's to keep.
  const reserveRecipients = new Set([reserveRecipient, ...previous.reserve].filter(Boolean));
  // Sync state: the backfill cursor lives under the original key (so an in-progress walk
  // resumes after deploy); the newest createdAt already synced lives under ":head".
  const backfillKey = `relay-request-ledger:${scope.key}`;
  const headKey = `${backfillKey}:head`;
  // One pass over the whole history once the reserve is recorded separately, so older swaps get their reserve too.
  const reserveKey = `${backfillKey}:reserve-fees`;
  const stateRows = await db.query('SELECT state_key, continuation FROM pico_relay_sync_state WHERE state_key = ANY($1)', [[backfillKey, headKey, reserveKey]]);
  const stateValue = (key: string) => String(stateRows.rows.find((row: any) => row.state_key === key)?.continuation || '');
  let backfillCursor = stateValue(backfillKey);
  const savedHeadMs = Date.parse(stateValue(headKey));
  const saveState = (key: string, value: string) => db.query(`INSERT INTO pico_relay_sync_state (state_key,continuation,updated_at) VALUES ($1,$2,now())
    ON CONFLICT (state_key) DO UPDATE SET continuation=EXCLUDED.continuation,updated_at=now()`, [key, value]);

  const syncPage = async (pageContinuation = '') => {
    if (pageContinuation) query.set('continuation', pageContinuation); else query.delete('continuation');
    const response = await fetch(`https://api.relay.link/requests/v3?${query}`, {
      headers: { 'x-api-key': apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Relay request ledger returned ${response.status}`);
    const body = await response.json() as { requests?: RelayRequest[]; continuation?: string };
    const createdTimes = (body.requests || []).map((request) => Date.parse(request.createdAt || '')).filter(Number.isFinite);
    const rows = (body.requests || []).flatMap((request) => {
      if (!request.id || request.status?.toLowerCase() !== 'success' || !request.createdAt) return [];
      const createdAt = new Date(request.createdAt);
      // Requests before tracking began are outside every rewards period; never store them.
      if (!(createdAt.getTime() >= LEDGER_START_MS)) return [];
      const amount = Number(request.data?.route?.actual?.origin?.inputCurrency?.amountUsd);
      if (!Number.isFinite(amount) || amount <= 0) return [];
      const fees = request.data?.appFees?.actual || [];
      const feeTo = (recipients: Set<string>) => fees.reduce((total, fee) => total + (recipients.has(lower(fee.recipient)) ? Math.max(0, Number(fee.amountUsd) || 0) : 0), 0);
      const rewardFeeUsd = feeTo(rewardsRecipients);
      const operationsFeeUsd = feeTo(operationsRecipients);
      const reserveFeeUsd = feeTo(reserveRecipients);
      // What PicoSwap's Relay sponsor balance paid for this swap (gas sponsorship's monthly budget, quote-policy.ts).
      const sponsoredUsd = Math.abs(Number(request.data?.fees?.actual?.sponsored?.usd ?? request.data?.fees?.quoted?.sponsored?.usd) || 0);
      const originChainId = Number(request.data?.route?.actual?.origin?.inputCurrency?.currency?.chainId) || null;
      const destinationChainId = Number(request.data?.route?.actual?.destination?.outputCurrency?.currency?.chainId
        ?? request.data?.route?.actual?.origin?.outputCurrency?.currency?.chainId) || null;
      const tx = [...(request.data?.outTxs || []), ...(request.data?.inTxs || [])].find((item) => item.status === 'success' && item.txHash)?.txHash || null;
      const wallet = request.user || request.sender;
      return [{ id: request.id, wallet: wallet || null, originChainId, destinationChainId, amount, rewardFeeUsd, operationsFeeUsd, reserveFeeUsd, sponsoredUsd, status: request.status!, tx, createdAt }];
    });
    for (const row of rows) {
      await db.query(`INSERT INTO pico_relay_volume_requests (request_id,relay_scope_key,origin_chain_id,input_usd,request_status,created_at,synced_at)
        VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (request_id) DO UPDATE SET
        relay_scope_key=EXCLUDED.relay_scope_key,origin_chain_id=EXCLUDED.origin_chain_id,input_usd=EXCLUDED.input_usd,
        request_status=EXCLUDED.request_status,created_at=EXCLUDED.created_at,synced_at=now()`,
      [row.id, scope.key, row.originChainId, row.amount, row.status, row.createdAt]);
      if (!row.wallet) continue;
      await db.query(`INSERT INTO pico_relay_swaps (request_id,wallet_address,origin_chain_id,destination_chain_id,input_usd,app_fee_usd,operations_fee_usd,reserve_fee_usd,request_status,transaction_hash,relay_scope_key,created_at,sponsored_usd,synced_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now()) ON CONFLICT (request_id) DO UPDATE SET
        wallet_address=EXCLUDED.wallet_address, origin_chain_id=EXCLUDED.origin_chain_id, destination_chain_id=EXCLUDED.destination_chain_id,
        input_usd=EXCLUDED.input_usd, app_fee_usd=EXCLUDED.app_fee_usd, operations_fee_usd=EXCLUDED.operations_fee_usd, reserve_fee_usd=EXCLUDED.reserve_fee_usd, sponsored_usd=EXCLUDED.sponsored_usd,
        request_status=EXCLUDED.request_status,
        transaction_hash=EXCLUDED.transaction_hash,relay_scope_key=EXCLUDED.relay_scope_key,created_at=EXCLUDED.created_at,synced_at=now()`,
      [row.id, row.wallet, row.originChainId, row.destinationChainId, row.amount, row.rewardFeeUsd, row.operationsFeeUsd, row.reserveFeeUsd, row.status, row.tx, scope.key, row.createdAt, row.sponsoredUsd]);
      const referredNamespace = row.originChainId === RELAY_SOLANA_CHAIN_ID ? 'solana' : row.originChainId === RELAY_BITCOIN_CHAIN_ID ? 'bip122' : 'eip155';
      const referredAddress = referredNamespace === 'solana' ? row.wallet : lower(row.wallet);
      // A referred wallet's first swap after its invite was applied (the "friend made their first swap" quest).
      // The backfill reads newest first, so keep the earliest swap seen.
      await db.query(`UPDATE pico_referral_attributions SET first_swap_at=$3 WHERE referred_address=$1 AND referred_namespace=$2
        AND attributed_at <= $3 AND (first_swap_at IS NULL OR first_swap_at > $3)`, [referredAddress, referredNamespace, row.createdAt]);
    }
    return {
      continuation: body.continuation || '',
      newestMs: createdTimes.length ? Math.max(...createdTimes) : Number.NaN,
      oldestMs: createdTimes.length ? Math.min(...createdTimes) : Number.NaN,
    };
  };

  // Head sync: read newest-first until we overlap what is already stored. The overlap
  // re-reads recent requests so swaps that finished late are not missed.
  const backfillFinished = Number.isFinite(savedHeadMs);
  const stopBeforeMs = backfillFinished ? savedHeadMs - HEAD_OVERLAP_MS : Number.POSITIVE_INFINITY;
  let newestSeenMs = backfillFinished ? savedHeadMs : Number.NaN;
  let headCursor = '';
  for (let page = 0; page < MAX_HEAD_PAGES; page += 1) {
    const result = await syncPage(headCursor);
    if (Number.isFinite(result.newestMs)) newestSeenMs = Number.isFinite(newestSeenMs) ? Math.max(newestSeenMs, result.newestMs) : result.newestMs;
    headCursor = result.continuation;
    // Until the first backfill finishes, one fresh page per tick keeps new swaps visible.
    if (!backfillFinished || !headCursor || !(result.oldestMs >= stopBeforeMs) || result.oldestMs < LEDGER_START_MS) break;
  }

  if (backfillFinished) {
    if (Number.isFinite(newestSeenMs) && newestSeenMs > savedHeadMs) await saveState(headKey, new Date(newestSeenMs).toISOString());
    // The one-time reserve pass: re-reads the history (newest first, resuming each tick) so every stored swap gets its
    // reserve_fee_usd. Re-reading is safe: each swap is an upsert.
    const reserveCursor = stateValue(reserveKey);
    if (reserveCursor !== 'done') {
      let cursor = reserveCursor;
      let finished = false;
      for (let page = 0; page < BACKFILL_PAGES_PER_TICK; page += 1) {
        const result = await syncPage(cursor);
        cursor = result.continuation;
        if (!cursor || result.oldestMs < LEDGER_START_MS) { finished = true; break; }
      }
      await saveState(reserveKey, finished ? 'done' : cursor);
    }
    // When this tick started: every swap created before it (less the overlap for late finishes) is stored. The public
    // daily stats (/api/stats/daily) only call a day complete once this has passed its end.
    await saveState(`${headKey}:checked`, new Date(tickStartedMs).toISOString());
    return;
  }

  // One-time backfill toward the tracking start; resumes from the saved cursor each tick.
  let reachedStart = false;
  for (let page = 0; page < BACKFILL_PAGES_PER_TICK; page += 1) {
    const result = await syncPage(backfillCursor);
    backfillCursor = result.continuation;
    if (!backfillCursor || result.oldestMs < LEDGER_START_MS) { reachedStart = true; break; }
  }
  if (reachedStart) {
    await db.query('DELETE FROM pico_relay_sync_state WHERE state_key=$1', [backfillKey]);
    await saveState(headKey, new Date(Number.isFinite(newestSeenMs) ? newestSeenMs : Date.now()).toISOString());
  } else {
    await saveState(backfillKey, backfillCursor);
  }
}

/** The ledger tick (every minute, server/rewards-scheduler.ts). */
export async function syncRelayLedger() {
  await syncRelayRequests();
}
