import { VersionedTransaction } from '@solana/web3.js';

/**
 * Solana limit orders (Jupiter Trigger v1) and DCA (Jupiter Recurring v1), via the /api/jupiter proxy.
 * Flow for both: Jupiter builds a transaction, the wallet signs it, Jupiter broadcasts it.
 * v1 accepts the transaction as the wallet signed it, so wallets that add their own instructions while
 * signing (Phantom/Solflare Lighthouse safety checks, priority fees) work. Trigger V2 rejected those.
 * No separate Jupiter sign-in is needed. Jupiter takes no PicoSwap fee on these orders.
 */
export const JUPITER_MIN_ORDER_USD = 5;
/** Recurring (DCA) orders need at least $50 per buy and at least 2 buys. */
export const JUPITER_DCA_MIN_PER_ORDER_USD = 50;
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SOL_MINT = 'So11111111111111111111111111111111111111112';
/** Our token lists name native SOL by the system program address; Jupiter wants the wrapped-SOL mint. */
const NATIVE_SOL = '11111111111111111111111111111111';
export const toJupiterMint = (mint: string) => (mint === NATIVE_SOL ? SOL_MINT : mint);

type Signers = {
  wallet: string;
  signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
};

async function call<T>(path: string, init: { body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api/jupiter/${path}`, {
    method: init.body ? 'POST' : 'GET',
    headers: init.body ? { 'content-type': 'application/json' } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await response.json().catch(() => ({})) as { error?: string; cause?: string; message?: string; status?: string };
  if (!response.ok || data.status === 'Failed') throw new Error(data.error || data.cause || data.message || `Jupiter request failed (${response.status}).`);
  return data as T;
}

const b64ToBytes = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const bytesToB64 = (bytes: Uint8Array) => { let out = ''; for (const byte of bytes) out += String.fromCharCode(byte); return btoa(out); };

/** Sign what Jupiter built and let Jupiter broadcast it. */
async function signAndExecute(signers: Signers, product: 'trigger' | 'recurring', built: { transaction: string; requestId: string }) {
  const signed = await signers.signTransaction(VersionedTransaction.deserialize(b64ToBytes(built.transaction)));
  return call<{ signature?: string; status?: string }>(`${product}/v1/execute`, { body: { signedTransaction: bytesToB64(signed.serialize()), requestId: built.requestId } });
}

export type LimitOrderInput = {
  inputMint: string; outputMint: string;
  /** Base units (lamports, token units). The order fills when Jupiter can return at least takingAmount. */
  makingAmount: string; takingAmount: string;
  expiresAt: number; // ms
};

export async function createLimitOrder(signers: Signers, input: LimitOrderInput) {
  const built = await call<{ transaction: string; requestId: string; order?: string }>('trigger/v1/createOrder', {
    body: {
      inputMint: toJupiterMint(input.inputMint), outputMint: toJupiterMint(input.outputMint),
      maker: signers.wallet, payer: signers.wallet,
      params: { makingAmount: input.makingAmount, takingAmount: input.takingAmount, expiredAt: String(Math.floor(input.expiresAt / 1000)) },
      computeUnitPrice: 'auto', wrapAndUnwrapSol: true,
    },
  });
  await signAndExecute(signers, 'trigger', built);
  return built.order;
}

export type DcaOrderInput = { inputMint: string; outputMint: string; inputAmount: string; orderCount: number; intervalSeconds: number };

export async function createDcaOrder(signers: Signers, input: DcaOrderInput) {
  const built = await call<{ transaction: string; requestId: string }>('recurring/v1/createOrder', {
    body: {
      user: signers.wallet, inputMint: toJupiterMint(input.inputMint), outputMint: toJupiterMint(input.outputMint),
      params: { time: { inAmount: Number(input.inputAmount), numberOfOrders: input.orderCount, interval: input.intervalSeconds, minPrice: null, maxPrice: null, startAt: null } },
    },
  });
  await signAndExecute(signers, 'recurring', built);
}

export type JupiterOrder = {
  id: string; kind: 'limit' | 'dca';
  /** Same words as CoW's order statuses, so both chains read alike in Recent orders. */
  status: 'open' | 'fulfilled' | 'cancelled' | 'expired';
  inputMint: string; outputMint: string; inputSymbol: string; outputSymbol: string;
  /** Human amounts. Limit: still to sell (active) or the order's size, and at least this much to receive. DCA: total deposited and per buy. */
  inputAmount: number | null; outputAmount: number | null; perBuy?: number | null;
  /** What actually traded so far (sum of fills), and the last fill's transaction. */
  filledInput?: number | null; filledOutput?: number | null; fillTx?: string | null;
  createdAt?: string; expiresAt?: string | null;
};

type Trade = { action?: string; inputAmount?: string; outputAmount?: string; txId?: string; confirmedAt?: string };
type TriggerRow = { orderKey: string; inputMint: string; outputMint: string; makingAmount?: string; takingAmount?: string; remainingMakingAmount?: string; createdAt?: string; expiredAt?: string | null; status?: string; trades?: Trade[] };
type RecurringRow = { orderKey: string; inputMint: string; outputMint: string; inDeposited?: string; inAmountPerCycle?: string; createdAt?: string; userClosed?: boolean; trades?: Trade[] };

async function tokenSymbols(mints: string[]) {
  const symbols = new Map<string, string>([[SOL_MINT, 'SOL'], [USDC_MINT, 'USDC']]);
  const unknown = [...new Set(mints)].filter((mint) => !symbols.has(mint));
  if (unknown.length) {
    try {
      const response = await fetch(`/api/jupiter/tokens/v2/search?query=${encodeURIComponent(unknown.join(','))}`);
      for (const token of await response.json() as Array<{ id: string; symbol?: string }>) if (token.symbol) symbols.set(token.id, token.symbol);
    } catch { /* fall back to short mints */ }
  }
  return (mint: string) => symbols.get(mint) ?? `${mint.slice(0, 4)}…`;
}

const num = (value: unknown) => { const n = Number(value); return value != null && Number.isFinite(n) ? n : null; };

/** Sum of what traded in an order's fills (withdrawals and other actions are not trades). */
function filled(trades: Trade[] | undefined) {
  const fills = (trades ?? []).filter((trade) => /fill/i.test(trade.action || ''));
  if (!fills.length) return { filledInput: null, filledOutput: null, fillTx: null };
  const last = [...fills].sort((a, b) => Date.parse(b.confirmedAt || '') - Date.parse(a.confirmedAt || ''))[0];
  return {
    filledInput: fills.reduce((sum, trade) => sum + (num(trade.inputAmount) ?? 0), 0),
    filledOutput: fills.reduce((sum, trade) => sum + (num(trade.outputAmount) ?? 0), 0),
    fillTx: last.txId ?? null,
  };
}
/** Jupiter Trigger's finished statuses, in CoW's words. */
function triggerStatus(status: string | undefined): JupiterOrder['status'] {
  const value = (status || '').toLowerCase();
  return value === 'cancelled' ? 'cancelled' : value === 'expired' ? 'expired' : 'fulfilled';
}

/**
 * A wallet's limit orders and DCAs: the active ones plus the most recent finished ones (filled, cancelled, expired),
 * so an order that fills in seconds still shows up. Public data: no wallet signature needed.
 */
export async function listJupiterOrders(wallet: string): Promise<JupiterOrder[]> {
  const user = encodeURIComponent(wallet);
  const [limits, limitHistory, dcas, dcaHistory] = await Promise.all([
    call<{ orders?: TriggerRow[] }>(`trigger/v1/getTriggerOrders?user=${user}&orderStatus=active`).catch(() => ({ orders: [] as TriggerRow[] })),
    call<{ orders?: TriggerRow[] }>(`trigger/v1/getTriggerOrders?user=${user}&orderStatus=history`).catch(() => ({ orders: [] as TriggerRow[] })),
    call<{ time?: RecurringRow[] }>(`recurring/v1/getRecurringOrders?user=${user}&orderStatus=active&recurringType=time&includeFailedTx=false`).catch(() => ({ time: [] as RecurringRow[] })),
    call<{ time?: RecurringRow[] }>(`recurring/v1/getRecurringOrders?user=${user}&orderStatus=history&recurringType=time&includeFailedTx=false`).catch(() => ({ time: [] as RecurringRow[] })),
  ]);
  const limitRows = [...(limits.orders ?? []).map((row) => ({ row, open: true })), ...(limitHistory.orders ?? []).map((row) => ({ row, open: false }))];
  const dcaRows = [...(dcas.time ?? []).map((row) => ({ row, open: true })), ...(dcaHistory.time ?? []).map((row) => ({ row, open: false }))];
  const symbol = await tokenSymbols([...limitRows, ...dcaRows].flatMap(({ row }) => [row.inputMint, row.outputMint]));
  return [
    ...limitRows.map(({ row, open }): JupiterOrder => ({
      id: row.orderKey, kind: 'limit', status: open ? 'open' : triggerStatus(row.status),
      inputMint: row.inputMint, outputMint: row.outputMint, inputSymbol: symbol(row.inputMint), outputSymbol: symbol(row.outputMint),
      inputAmount: num(open ? row.remainingMakingAmount ?? row.makingAmount : row.makingAmount), outputAmount: num(row.takingAmount),
      ...filled(row.trades), createdAt: row.createdAt, expiresAt: row.expiredAt ?? null,
    })),
    ...dcaRows.map(({ row, open }): JupiterOrder => ({
      id: row.orderKey, kind: 'dca', status: open ? 'open' : row.userClosed ? 'cancelled' : 'fulfilled',
      inputMint: row.inputMint, outputMint: row.outputMint, inputSymbol: symbol(row.inputMint), outputSymbol: symbol(row.outputMint),
      inputAmount: num(row.inDeposited), outputAmount: null, perBuy: num(row.inAmountPerCycle), ...filled(row.trades), createdAt: row.createdAt,
    })),
  ];
}

export async function cancelJupiterOrder(signers: Signers, order: Pick<JupiterOrder, 'id' | 'kind'>) {
  const built = order.kind === 'dca'
    ? await call<{ transaction: string; requestId: string }>('recurring/v1/cancelOrder', { body: { order: order.id, user: signers.wallet, recurringType: 'time' } })
    : await call<{ transaction: string; requestId: string }>('trigger/v1/cancelOrder', { body: { maker: signers.wallet, order: order.id, computeUnitPrice: 'auto' } });
  return signAndExecute(signers, order.kind === 'dca' ? 'recurring' : 'trigger', built);
}
