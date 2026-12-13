import { OrderBookApi, type SupportedChainId } from '@cowprotocol/cow-sdk';
import { erc20Abi, formatUnits } from 'viem';
import { database, ensureDatabaseSchema } from './db';
import { serverPublicClient } from './evm-client';
import { jupiterFetch } from './jupiter-api';
import { tryLock } from './redis';

/**
 * Limit orders and DCA placed through PicoSwap, and their fills, for the public daily stats (/api/stats/daily).
 *
 * Which orders are ours, without trusting the browser:
 * - Solana (Jupiter Trigger = limit, Jupiter Recurring = DCA): both are created through our own /api/jupiter proxy,
 *   which records the order when Jupiter confirms its opening transaction. The order is matched by that transaction.
 * - EVM (CoW limit orders): the app posts them to CoW directly and then sends us the order id. We only record it after
 *   CoW confirms the order carries appCode "PicoSwap" (and note our partner fee when it is paid to our Operations wallet).
 *
 * Fills come only from CoW's and Jupiter's own APIs (amounts, transaction, time), every 10 minutes. Dollar values use
 * DefiLlama's historical token prices at the fill time. Jupiter takes no PicoSwap fee on these orders, so Solana
 * fills count as volume with $0 fees; CoW fills carry our partner fee (volume × its bps).
 */

export const COW_ORDER_CHAINS = new Set([1, 56, 137, 4663, 8453, 9745, 42161, 43114, 57073, 59144]);
const SOLANA_CHAIN_ID = 792703809;
const COW_NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ZERO = '0x0000000000000000000000000000000000000000';
const SYNC_STATE_KEY = 'order-fills:checked';
const POLL_MINUTES = 10;
const MAX_ORDERS_PER_RUN = 120;
/** A Jupiter order we recorded but never find again (the open transaction failed after all) stops being checked. */
const GIVE_UP_UNSEEN_MS = 3 * 86_400_000;
/** DefiLlama's chain names for its price API. */
const LLAMA_CHAIN: Record<number, string> = {
  1: 'ethereum', 56: 'bsc', 137: 'polygon', 4663: 'robinhood', 8453: 'base', 9745: 'plasma', 42161: 'arbitrum',
  43114: 'avax', 57073: 'ink', 59144: 'linea', [SOLANA_CHAIN_ID]: 'solana',
};

const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();
const operationsRecipient = () => env('PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT').toLowerCase();

// ---------------------------------------------------------------- registering orders

type PartnerFee = { volumeBps?: number; bps?: number; recipient?: string };

/** Reads a CoW order's app data: is it PicoSwap's, and the partner fee (bps) paid to our Operations wallet. */
export function cowAppData(fullAppData: string | null | undefined) {
  try {
    const data = JSON.parse(fullAppData || 'null') as { appCode?: string; metadata?: { partnerFee?: PartnerFee | PartnerFee[] } } | null;
    if (!data || data.appCode !== 'PicoSwap') return null;
    const fees = ([] as PartnerFee[]).concat(data.metadata?.partnerFee ?? []);
    const ours = operationsRecipient();
    const fee = fees.find((item) => ours && (item.recipient || '').toLowerCase() === ours);
    const bps = Number(fee?.volumeBps ?? fee?.bps ?? 0);
    return { feeBps: Number.isFinite(bps) ? Math.max(0, Math.min(100, Math.round(bps))) : 0 };
  } catch {
    return null;
  }
}

/** Records a CoW limit order the app just placed, once CoW confirms it is PicoSwap's. */
export async function registerCowOrder(chainId: number, orderUid: string): Promise<'saved' | 'not-picoswap' | 'unavailable'> {
  const db = database();
  if (!db || !COW_ORDER_CHAINS.has(chainId) || !/^0x[a-fA-F0-9]{112}$/.test(orderUid)) return 'unavailable';
  // CoW indexes a new order within moments; try a few times.
  let order: Awaited<ReturnType<OrderBookApi['getOrder']>> | null = null;
  for (let attempt = 0; attempt < 3 && !order; attempt += 1) {
    try { order = await new OrderBookApi({ chainId: chainId as SupportedChainId }).getOrder(orderUid); } catch { await new Promise((resolve) => setTimeout(resolve, 1_500)); }
  }
  if (!order) return 'unavailable';
  const app = cowAppData(order.fullAppData);
  if (!app) return 'not-picoswap';
  await ensureDatabaseSchema();
  await db.query(`INSERT INTO pico_order_watch (order_id, venue, kind, chain_id, wallet_address, fee_bps)
    VALUES ($1, 'cow', 'limit', $2, $3, $4) ON CONFLICT (order_id) DO NOTHING`, [orderUid.toLowerCase(), chainId, String(order.owner).toLowerCase(), app.feeBps]);
  return 'saved';
}

/**
 * Records a Jupiter limit order (trigger) or DCA (recurring) whose opening transaction Jupiter just confirmed through
 * our proxy. The order's key isn't known yet; the next sync finds the order by its opening transaction.
 */
export async function registerJupiterOrder(product: 'trigger' | 'recurring', wallet: string, openTx: string) {
  const db = database();
  if (!db || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet) || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(openTx)) return;
  await ensureDatabaseSchema();
  await db.query(`INSERT INTO pico_order_watch (order_id, venue, kind, chain_id, wallet_address, open_tx)
    VALUES ($1, 'jupiter', $2, $3, $4, $5) ON CONFLICT (order_id) DO NOTHING`,
  [`pending:${openTx}`, product === 'recurring' ? 'dca' : 'limit', SOLANA_CHAIN_ID, wallet, openTx]);
}

// ---------------------------------------------------------------- prices

type TokenInfo = { price: number | null; decimals: number | null };

/** DefiLlama historical prices (and decimals) for tokens on one chain, at a time (ms). */
async function llamaPrices(chainId: number, tokens: string[], atMs: number): Promise<Map<string, TokenInfo>> {
  const chain = LLAMA_CHAIN[chainId];
  const out = new Map<string, TokenInfo>();
  if (!chain || !tokens.length) return out;
  const key = (token: string) => (chainId === SOLANA_CHAIN_ID ? token : token.toLowerCase());
  const coins = [...new Set(tokens.map(key))].map((token) => `${chain}:${token}`);
  try {
    const response = await fetch(`https://coins.llama.fi/prices/historical/${Math.floor(atMs / 1000)}/${coins.join(',')}?searchWidth=6h`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return out;
    const body = await response.json() as { coins?: Record<string, { price?: number; decimals?: number }> };
    for (const [coin, info] of Object.entries(body.coins ?? {})) {
      const token = coin.slice(chain.length + 1);
      out.set(key(token), { price: Number.isFinite(info.price) ? Number(info.price) : null, decimals: Number.isInteger(info.decimals) ? Number(info.decimals) : null });
    }
  } catch { /* priced later, or left unpriced */ }
  return out;
}

/**
 * USD value of a raw token amount now (DefiLlama price; decimals from DefiLlama or the chain), or null when it can't be
 * priced. Used to value a recorded 0x / Jupiter swap from the server's own quote, never from the browser (27 Nov: a
 * $0.30 swap was recorded as $1,000,000 from the browser's number).
 */
export async function tokenAmountUsd(chainId: number, token: string, rawAmount: string): Promise<number | null> {
  if (!/^\d{1,40}$/.test(rawAmount)) return null;
  const asked = chainId !== SOLANA_CHAIN_ID && /^0xe{40}$/i.test(token) ? ZERO : token;
  const info = (await llamaPrices(chainId, [asked], Date.now())).get(chainId === SOLANA_CHAIN_ID ? asked : asked.toLowerCase());
  const decimals = chainId === SOLANA_CHAIN_ID ? info?.decimals ?? null : await tokenDecimals(chainId, asked, info);
  if (info?.price == null || decimals == null) return null;
  const value = Number(formatUnits(BigInt(rawAmount), decimals)) * info.price;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

const usdOf = (amount: number, info: TokenInfo | undefined) => (info?.price != null && Number.isFinite(amount) ? amount * info.price : null);

// ---------------------------------------------------------------- syncing fills

export type WatchRow = { order_id: string; venue: string; kind: string; chain_id: string; wallet_address: string; fee_bps: number; open_tx: string | null; created_at: Date };

async function saveFill(fill: { fillId: string; orderId: string; venue: string; kind: string; chainId: number; wallet: string; txHash: string; sellToken: string; buyToken: string; sellAmount: number; buyAmount: number; amountUsd: number | null; feeUsd: number; filledAt: Date }) {
  const db = database()!;
  await db.query(`INSERT INTO pico_order_fills (fill_id, order_id, venue, kind, chain_id, wallet_address, tx_hash, sell_token, buy_token, sell_amount, buy_amount, amount_usd, fee_usd, filled_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (fill_id) DO NOTHING`,
  [fill.fillId, fill.orderId, fill.venue, fill.kind, fill.chainId, fill.wallet, fill.txHash, fill.sellToken, fill.buyToken, fill.sellAmount, fill.buyAmount, fill.amountUsd, fill.feeUsd, fill.filledAt]);
}

async function knownFills(orderId: string) {
  const { rows } = await database()!.query('SELECT fill_id FROM pico_order_fills WHERE order_id=$1', [orderId]);
  return new Set(rows.map((row) => String(row.fill_id)));
}

async function tokenDecimals(chainId: number, token: string, info: TokenInfo | undefined) {
  if (info?.decimals != null) return info.decimals;
  if (token === ZERO) return 18;
  const client = serverPublicClient(chainId);
  if (!client) return null;
  try { return Number(await client.readContract({ address: token as `0x${string}`, abi: erc20Abi, functionName: 'decimals' })); } catch { return null; }
}

/** One CoW order: every settled trade becomes a fill; the order closes once CoW says it's filled, cancelled or expired. */
export async function syncCowOrder(row: WatchRow) {
  const chainId = Number(row.chain_id);
  const api = new OrderBookApi({ chainId: chainId as SupportedChainId });
  const client = serverPublicClient(chainId);
  // Status first, then trades: an order that finishes between the two calls still gets its last trade recorded.
  const order = await api.getOrder(row.order_id);
  const finished = ['fulfilled', 'cancelled', 'expired'].includes(String(order.status));
  const trades = await api.getTrades({ orderUid: row.order_id });
  const known = await knownFills(row.order_id);
  for (const trade of trades) {
    if (!trade.txHash || !client) continue;
    const fillId = `${trade.txHash.toLowerCase()}:${trade.logIndex}`;
    if (known.has(fillId)) continue;
    const block = await client.getBlock({ blockNumber: BigInt(trade.blockNumber) });
    const filledAt = new Date(Number(block.timestamp) * 1000);
    const sellToken = String(trade.sellToken).toLowerCase();
    const buyToken = String(trade.buyToken).toLowerCase() === COW_NATIVE ? ZERO : String(trade.buyToken).toLowerCase();
    const prices = await llamaPrices(chainId, [sellToken, buyToken], filledAt.getTime());
    const [sellDecimals, buyDecimals] = await Promise.all([tokenDecimals(chainId, sellToken, prices.get(sellToken)), tokenDecimals(chainId, buyToken, prices.get(buyToken))]);
    if (sellDecimals == null || buyDecimals == null) continue; // tried again next run
    const sellAmount = Number(formatUnits(BigInt(trade.sellAmount), sellDecimals));
    const buyAmount = Number(formatUnits(BigInt(trade.buyAmount), buyDecimals));
    const amountUsd = usdOf(sellAmount, prices.get(sellToken)) ?? usdOf(buyAmount, prices.get(buyToken));
    await saveFill({ fillId, orderId: row.order_id, venue: 'cow', kind: row.kind, chainId, wallet: row.wallet_address, txHash: trade.txHash.toLowerCase(), sellToken, buyToken,
      sellAmount, buyAmount, amountUsd, feeUsd: amountUsd != null ? (amountUsd * row.fee_bps) / 10_000 : 0, filledAt });
  }
  return finished;
}

type JupiterTrade = { txId?: string; confirmedAt?: string; action?: string; inputMint?: string; outputMint?: string; inputAmount?: string; outputAmount?: string; rawInputAmount?: string };
type JupiterOrderRow = { orderKey: string; userPubkey?: string; inputMint: string; outputMint: string; openTx?: string; trades?: JupiterTrade[] };

/** A wallet's Jupiter orders of one kind: active and history (a few pages at most). */
async function jupiterOrders(product: 'trigger' | 'recurring', wallet: string) {
  const list = async (status: 'active' | 'history') => {
    const rows: JupiterOrderRow[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const path = product === 'trigger'
        ? `trigger/v1/getTriggerOrders?user=${wallet}&orderStatus=${status}&page=${page}`
        : `recurring/v1/getRecurringOrders?user=${wallet}&orderStatus=${status}&recurringType=time&includeFailedTx=false&page=${page}`;
      const response = await jupiterFetch('background', path, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`Jupiter ${response.status}`);
      const body = await response.json() as { orders?: JupiterOrderRow[]; time?: JupiterOrderRow[]; totalPages?: number };
      rows.push(...(product === 'trigger' ? body.orders ?? [] : body.time ?? []));
      if (!body.totalPages || page >= body.totalPages) break;
    }
    return rows;
  };
  const [active, history] = await Promise.all([list('active'), list('history')]);
  return { active, history };
}

/** Jupiter orders of one wallet: resolves orders recorded by their opening transaction, saves new fills, closes finished ones. */
export async function syncJupiterWallet(wallet: string, rows: WatchRow[]) {
  const db = database()!;
  for (const product of ['trigger', 'recurring'] as const) {
    const mine = rows.filter((row) => row.kind === (product === 'recurring' ? 'dca' : 'limit'));
    if (!mine.length) continue;
    const { active, history } = await jupiterOrders(product, wallet);
    const all = [...active, ...history];
    const activeKeys = new Set(active.map((order) => order.orderKey));
    for (const row of mine) {
      let orderId = row.order_id;
      const order = all.find((item) => (orderId.startsWith('pending:') ? item.openTx === row.open_tx : item.orderKey === orderId));
      if (!order) {
        if (Date.now() - new Date(row.created_at).getTime() > GIVE_UP_UNSEEN_MS) await db.query(`UPDATE pico_order_watch SET status='unseen', closed_at=now() WHERE order_id=$1`, [row.order_id]);
        else await db.query('UPDATE pico_order_watch SET checked_at=now() WHERE order_id=$1', [row.order_id]);
        continue;
      }
      if (orderId.startsWith('pending:')) {
        // Now we know the order's key: the watch row takes it (unless the same order was already recorded).
        const moved = await db.query(`UPDATE pico_order_watch SET order_id=$2 WHERE order_id=$1 AND NOT EXISTS (SELECT 1 FROM pico_order_watch WHERE order_id=$2)`, [orderId, order.orderKey]);
        if (!moved.rowCount) { await db.query('DELETE FROM pico_order_watch WHERE order_id=$1', [orderId]); continue; }
        orderId = order.orderKey;
      }
      const known = await knownFills(orderId);
      for (const trade of order.trades ?? []) {
        if (!trade.txId || !/fill/i.test(trade.action || '') || !(Number(trade.rawInputAmount) > 0)) continue;
        const fillId = `${trade.txId}:${orderId}`;
        if (known.has(fillId)) continue;
        const filledAt = new Date(trade.confirmedAt || '');
        if (!Number.isFinite(filledAt.getTime())) continue;
        const sellToken = trade.inputMint || order.inputMint;
        const buyToken = trade.outputMint || order.outputMint;
        const sellAmount = Number(trade.inputAmount);
        const buyAmount = Number(trade.outputAmount);
        const prices = await llamaPrices(SOLANA_CHAIN_ID, [sellToken, buyToken], filledAt.getTime());
        const amountUsd = usdOf(sellAmount, prices.get(sellToken)) ?? usdOf(buyAmount, prices.get(buyToken));
        await saveFill({ fillId, orderId, venue: 'jupiter', kind: row.kind, chainId: SOLANA_CHAIN_ID, wallet, txHash: trade.txId, sellToken, buyToken,
          sellAmount: Number.isFinite(sellAmount) ? sellAmount : 0, buyAmount: Number.isFinite(buyAmount) ? buyAmount : 0, amountUsd, feeUsd: 0, filledAt });
      }
      const closed = !activeKeys.has(order.orderKey);
      await db.query(`UPDATE pico_order_watch SET checked_at=now(), status=$2, closed_at=CASE WHEN $2='closed' THEN now() ELSE closed_at END WHERE order_id=$1`, [orderId, closed ? 'closed' : 'open']);
    }
  }
}

let running = false;

/** One pass over open orders. Records when a full pass finished, so the daily stats know which days are complete. */
export async function syncOrderFills() {
  const db = database();
  if (running || !db) return;
  running = true;
  const startedAt = new Date();
  try {
    if (!(await tryLock('order-fills', (POLL_MINUTES - 1) * 60))) return;
    await ensureDatabaseSchema();
    const { rows } = await db.query<WatchRow>(`SELECT order_id, venue, kind, chain_id, wallet_address, fee_bps, open_tx, created_at
      FROM pico_order_watch WHERE status='open' ORDER BY checked_at NULLS FIRST LIMIT $1`, [MAX_ORDERS_PER_RUN + 1]);
    const batch = rows.slice(0, MAX_ORDERS_PER_RUN);
    let failures = 0;
    for (const row of batch.filter((item) => item.venue === 'cow')) {
      try {
        const closed = await syncCowOrder(row);
        await db.query(`UPDATE pico_order_watch SET checked_at=now(), status=$2, closed_at=CASE WHEN $2='closed' THEN now() ELSE closed_at END WHERE order_id=$1`, [row.order_id, closed ? 'closed' : 'open']);
      } catch (error) {
        failures += 1;
        console.error('CoW order sync failed', row.order_id.slice(0, 12), error instanceof Error ? error.message : 'unknown');
      }
    }
    const byWallet = new Map<string, WatchRow[]>();
    for (const row of batch.filter((item) => item.venue === 'jupiter')) byWallet.set(row.wallet_address, [...(byWallet.get(row.wallet_address) ?? []), row]);
    for (const [wallet, walletRows] of byWallet) {
      try { await syncJupiterWallet(wallet, walletRows); } catch (error) {
        failures += 1;
        console.error('Jupiter order sync failed', wallet.slice(0, 6), error instanceof Error ? error.message : 'unknown');
      }
    }
    // Every open order was checked without errors: fills up to the start of this pass are all recorded.
    if (!failures && rows.length <= MAX_ORDERS_PER_RUN) {
      await db.query(`INSERT INTO pico_relay_sync_state (state_key, continuation, updated_at) VALUES ($1, $2, now())
        ON CONFLICT (state_key) DO UPDATE SET continuation=EXCLUDED.continuation, updated_at=now()`, [SYNC_STATE_KEY, startedAt.toISOString()]);
    }
  } catch (error) {
    console.error('Order fill sync failed', error instanceof Error ? error.message : 'unknown');
  } finally {
    running = false;
  }
}

/** When the last complete pass started (fills before this time are all recorded), or null. */
export async function orderFillsCheckedThrough(): Promise<Date | null> {
  const db = database();
  if (!db) return null;
  const { rows } = await db.query('SELECT continuation FROM pico_relay_sync_state WHERE state_key=$1', [SYNC_STATE_KEY]);
  const at = new Date(String(rows[0]?.continuation || ''));
  return Number.isFinite(at.getTime()) ? at : null;
}

let started = false;
/**
 * Every 10 minutes, in production. PICOSWAP_ORDER_FILLS_ENABLED=false turns it off; local development only runs it
 * with PICOSWAP_ORDER_FILLS_ENABLED=true (a dev server can point at the live database).
 */
export function startOrderFillScheduler() {
  const flag = env('PICOSWAP_ORDER_FILLS_ENABLED');
  if (started || flag === 'false' || (import.meta.env.DEV && flag !== 'true') || !database()) return;
  started = true;
  const first = setTimeout(() => { void syncOrderFills(); }, 45_000);
  first.unref?.();
  const interval = setInterval(() => { void syncOrderFills(); }, POLL_MINUTES * 60_000);
  interval.unref?.();
}
