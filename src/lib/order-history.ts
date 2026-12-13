import { OrderBookApi, type EnrichedOrder, type SupportedChainId } from '@cowprotocol/cow-sdk';
import { formatUnits } from 'viem';
import { COW_CHAIN_IDS } from './cow-orders';
import { RELAY_SOLANA_CHAIN_ID } from './chain-registry';

/**
 * Limit order and DCA history for the Activity page:
 * EVM limit orders placed through PicoSwap on CoW Protocol, and Solana limit orders / DCAs on Jupiter.
 * Public data, read by wallet address; no signature needed.
 */
export type OrderKind = 'limit' | 'dca' | 'swap';
export type OrderStatus = 'open' | 'filled' | 'partial' | 'cancelled' | 'expired';

export type OrderActivity = {
  kind: OrderKind;
  id: string;
  date: string;
  chainId: number;
  status: OrderStatus;
  inputToken: string;
  inputAmount: string;
  outputToken: string;
  outputAmount: string;
  /** Fill (or closing) transaction, when there is one. */
  transactionHash?: string;
  walletAddress: string;
  /** Extra detail for the row, when there is any. */
  detail?: string;
  /** Where it was executed when that isn't implied by the kind (e.g. 0x, Jupiter for direct swaps). */
  venue?: string;
};

const fmt = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: value >= 1 ? 4 : 8 });
const num = (value: unknown) => { const n = Number(value); return value != null && value !== '' && Number.isFinite(n) ? n : null; };

/* ---------- EVM: CoW Protocol ---------- */

type TokenMeta = { symbol: string; decimals: number };

async function tokenMeta(keys: string[]): Promise<Map<string, TokenMeta>> {
  const out = new Map<string, TokenMeta>();
  const unique = [...new Set(keys)];
  for (let i = 0; i < unique.length; i += 20) {
    try {
      const response = await fetch('/api/relay/currencies/v2', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tokens: unique.slice(i, i + 20), limit: 100 }),
      });
      for (const token of await response.json() as Array<{ chainId: number; address: string; symbol?: string; decimals?: number }>) {
        if (token.symbol && typeof token.decimals === 'number') out.set(`${token.chainId}:${token.address.toLowerCase()}`, { symbol: token.symbol, decimals: token.decimals });
      }
    } catch { /* unknown tokens fall back to short addresses */ }
  }
  return out;
}

const NATIVE_BUY = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

function cowStatus(order: EnrichedOrder): OrderStatus {
  const sold = BigInt(order.executedSellAmount || '0');
  if (order.status === 'fulfilled') return 'filled';
  if (order.status === 'cancelled') return sold > 0n ? 'partial' : 'cancelled';
  if (order.status === 'expired') return sold > 0n ? 'partial' : 'expired';
  return 'open';
}

/** Fill transaction per CoW order uid. A filled order's transaction never changes, so it's remembered per browser. */
const COW_FILL_KEY = 'picoswap:cow-fill-tx';
const cowFillTx: Map<string, string> = (() => {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem(COW_FILL_KEY) || '{}') as Record<string, string>)); } catch { return new Map(); }
})();
function rememberCowFills() {
  try { localStorage.setItem(COW_FILL_KEY, JSON.stringify(Object.fromEntries([...cowFillTx].slice(-500)))); } catch { /* this visit only */ }
}

export async function loadCowOrderHistory(owner: string): Promise<OrderActivity[]> {
  const perChain = await Promise.all(COW_CHAIN_IDS.map(async (chainId) => {
    try {
      const api = new OrderBookApi({ chainId: chainId as SupportedChainId });
      const orders = await api.getOrders({ owner, limit: 100, offset: 0 });
      // Only orders placed through PicoSwap.
      return orders.filter((order) => /"appCode"\s*:\s*"PicoSwap"/.test(order.fullAppData || '')).map((order) => ({ chainId, order, api }));
    } catch { return []; }
  }));
  const rows = perChain.flat();
  if (!rows.length) return [];

  const meta = await tokenMeta(rows.flatMap(({ chainId, order }) => [
    `${chainId}:${order.sellToken.toLowerCase()}`,
    `${chainId}:${order.buyToken.toLowerCase() === NATIVE_BUY ? '0x0000000000000000000000000000000000000000' : order.buyToken.toLowerCase()}`,
  ]));
  const token = (chainId: number, address: string) => {
    const key = address.toLowerCase() === NATIVE_BUY ? '0x0000000000000000000000000000000000000000' : address.toLowerCase();
    return meta.get(`${chainId}:${key}`) ?? { symbol: `${address.slice(0, 6)}…`, decimals: 18 };
  };

  // Fill transactions: one owner-wide trades call per chain that still has unknown fills (not one call per order).
  const unresolved = rows.filter(({ order }) => {
    const status = cowStatus(order);
    return (status === 'filled' || status === 'partial') && !cowFillTx.has(order.uid);
  });
  const chainsToLook = [...new Map(unresolved.map((row) => [row.chainId, row.api])).entries()];
  await Promise.all(chainsToLook.map(async ([, api]) => {
    try {
      const trades = await api.getTrades({ owner, limit: 1000 });
      // Newest first: keep the first transaction seen for each order.
      for (const trade of trades) if (trade.orderUid && trade.txHash && !cowFillTx.has(trade.orderUid)) cowFillTx.set(trade.orderUid, trade.txHash);
    } catch { /* links stay empty this time */ }
  }));
  if (chainsToLook.length) rememberCowFills();

  return Promise.all(rows.map(async ({ chainId, order, api }): Promise<OrderActivity> => {
    const status = cowStatus(order);
    const sell = token(chainId, order.sellToken);
    const buy = token(chainId, order.buyToken);
    const done = status === 'filled' || status === 'partial';
    const sellAmount = done ? order.executedSellAmount : order.sellAmount;
    const buyAmount = done ? order.executedBuyAmount : order.buyAmount;
    let transactionHash = done ? cowFillTx.get(order.uid) : undefined;
    // An owner with more than 1,000 trades: look this one order up on its own.
    if (done && !transactionHash) {
      try { transactionHash = (await api.getTrades({ orderUid: order.uid }))[0]?.txHash ?? undefined; } catch { /* link stays empty */ }
      if (transactionHash) { cowFillTx.set(order.uid, transactionHash); rememberCowFills(); }
    }
    return {
      kind: 'limit', id: order.uid, date: order.creationDate, chainId, status,
      inputToken: sell.symbol, inputAmount: fmt(Number(formatUnits(BigInt(sellAmount || '0'), sell.decimals))),
      outputToken: buy.symbol, outputAmount: `${done ? '' : '≥ '}${fmt(Number(formatUnits(BigInt(buyAmount || '0'), buy.decimals)))}`,
      transactionHash, walletAddress: owner,
    };
  }));
}

/* ---------- Solana: Jupiter Trigger v1 + Recurring v1 ---------- */

type JupTrade = { txId?: string; inputAmount?: string; outputAmount?: string };
type TriggerRow = {
  orderKey: string; inputMint: string; outputMint: string; status?: string;
  makingAmount?: string; takingAmount?: string; remainingMakingAmount?: string;
  createdAt?: string; updatedAt?: string; closeTx?: string; openTx?: string; trades?: JupTrade[];
};
type RecurringRow = {
  orderKey: string; inputMint: string; outputMint: string;
  inDeposited?: string; inUsed?: string; outReceived?: string; userClosed?: boolean;
  createdAt?: string; updatedAt?: string; closeTx?: string; openTx?: string;
};

async function jup<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`/api/jupiter/${path}`);
    return response.ok ? await response.json() as T : null;
  } catch { return null; }
}

async function solanaSymbols(mints: string[]) {
  const symbols = new Map<string, string>([
    ['So11111111111111111111111111111111111111112', 'SOL'],
    ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC'],
  ]);
  const unknown = [...new Set(mints)].filter((mint) => !symbols.has(mint));
  for (let i = 0; i < unknown.length; i += 50) {
    try {
      const response = await fetch(`/api/jupiter/tokens/v2/search?query=${encodeURIComponent(unknown.slice(i, i + 50).join(','))}`);
      for (const item of await response.json() as Array<{ id: string; symbol?: string }>) if (item.symbol) symbols.set(item.id, item.symbol);
    } catch { /* short mints below */ }
  }
  return (mint: string) => symbols.get(mint) ?? `${mint.slice(0, 4)}…`;
}

async function pages<T, R>(path: (page: number) => string, pick: (body: T) => R[]): Promise<R[]> {
  const out: R[] = [];
  for (let page = 1; page <= 5; page += 1) {
    const body = await jup<T & { totalPages?: number }>(path(page));
    if (!body) break;
    out.push(...pick(body));
    if (!body.totalPages || page >= body.totalPages) break;
  }
  return out;
}

export async function loadJupiterOrderHistory(wallet: string): Promise<OrderActivity[]> {
  const user = encodeURIComponent(wallet);
  const [activeLimits, pastLimits, activeDcas, pastDcas] = await Promise.all([
    pages<{ orders?: TriggerRow[] }, TriggerRow>((p) => `trigger/v1/getTriggerOrders?user=${user}&orderStatus=active&page=${p}`, (b) => b.orders ?? []),
    pages<{ orders?: TriggerRow[] }, TriggerRow>((p) => `trigger/v1/getTriggerOrders?user=${user}&orderStatus=history&page=${p}`, (b) => b.orders ?? []),
    pages<{ time?: RecurringRow[] }, RecurringRow>((p) => `recurring/v1/getRecurringOrders?user=${user}&orderStatus=active&recurringType=time&includeFailedTx=false&page=${p}`, (b) => b.time ?? []),
    pages<{ time?: RecurringRow[] }, RecurringRow>((p) => `recurring/v1/getRecurringOrders?user=${user}&orderStatus=history&recurringType=time&includeFailedTx=false&page=${p}`, (b) => b.time ?? []),
  ]);
  const symbol = await solanaSymbols([...activeLimits, ...pastLimits, ...activeDcas, ...pastDcas].flatMap((row) => [row.inputMint, row.outputMint]));

  const limitRow = (row: TriggerRow, active: boolean): OrderActivity => {
    const trades = row.trades ?? [];
    const soldInTrades = trades.reduce((sum, trade) => sum + (num(trade.inputAmount) ?? 0), 0);
    const gotInTrades = trades.reduce((sum, trade) => sum + (num(trade.outputAmount) ?? 0), 0);
    const state = (row.status || '').toLowerCase();
    const status: OrderStatus = active ? 'open'
      : state.includes('complet') || state.includes('fill') ? 'filled'
      : soldInTrades > 0 ? 'partial'
      : state.includes('expir') ? 'expired' : 'cancelled';
    const filled = status === 'filled' || status === 'partial';
    return {
      kind: 'limit', id: row.orderKey, date: row.createdAt || row.updatedAt || new Date(0).toISOString(), chainId: RELAY_SOLANA_CHAIN_ID, status,
      inputToken: symbol(row.inputMint), inputAmount: fmt(filled && soldInTrades ? soldInTrades : num(row.makingAmount)),
      outputToken: symbol(row.outputMint), outputAmount: filled && gotInTrades ? fmt(gotInTrades) : `≥ ${fmt(num(row.takingAmount))}`,
      transactionHash: trades.find((trade) => trade.txId)?.txId || row.closeTx || row.openTx, walletAddress: wallet,
    };
  };
  const dcaRow = (row: RecurringRow, active: boolean): OrderActivity => {
    const used = num(row.inUsed) ?? 0;
    const deposited = num(row.inDeposited);
    const status: OrderStatus = active ? 'open'
      : deposited != null && used >= deposited * 0.999 ? 'filled'
      : used > 0 ? 'partial' : 'cancelled';
    return {
      kind: 'dca', id: row.orderKey, date: row.createdAt || row.updatedAt || new Date(0).toISOString(), chainId: RELAY_SOLANA_CHAIN_ID, status,
      inputToken: symbol(row.inputMint), inputAmount: active ? `${fmt(used)} of ${fmt(deposited)}` : fmt(used || deposited),
      outputToken: symbol(row.outputMint), outputAmount: fmt(num(row.outReceived) ?? 0),
      transactionHash: row.closeTx || row.openTx, walletAddress: wallet,
    };
  };

  return [
    ...activeLimits.map((row) => limitRow(row, true)), ...pastLimits.map((row) => limitRow(row, false)),
    ...activeDcas.map((row) => dcaRow(row, true)), ...pastDcas.map((row) => dcaRow(row, false)),
  ];
}

/* ---------- Same-chain swaps through 0x or Jupiter (the "Better price" option) ---------- */

export async function loadDirectSwapHistory(wallets: string[]): Promise<OrderActivity[]> {
  const response = await fetch(`/api/direct-swaps?wallets=${encodeURIComponent(wallets.join(','))}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('direct swaps unavailable');
  const body = await response.json() as { swaps: Array<{ txHash: string; source: string; chainId: number; wallet: string; sellSymbol: string; buySymbol: string; sellAmount: string; buyAmount: string; createdAt: string }> };
  return body.swaps.map((swap) => ({
    kind: 'swap', id: `direct:${swap.txHash}`, date: new Date(swap.createdAt).toISOString(), chainId: swap.chainId, status: 'filled',
    inputToken: swap.sellSymbol || '—', inputAmount: '—', outputToken: swap.buySymbol || '—', outputAmount: swap.buyAmount || '—',
    transactionHash: swap.txHash, walletAddress: swap.wallet, venue: swap.source,
  }));
}
