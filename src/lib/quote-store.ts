/** Latest Relay quote seen by the swap widget, in USD. Feeds the "you saved" line and the share card. */
export type QuoteSummary = {
  amountInUsd: number;
  amountOutUsd: number | null;
  appFeeUsd: number;
  currencyIn: string;
  currencyOut: string;
  chainIn: number | null;
  chainOut: number | null;
  receivedAt: number;
  /** Raw request and amounts, used to ask a second source (0x, Jupiter) for the same same-chain trade. */
  trade?: {
    originCurrency: string; destinationCurrency: string; amountRaw: string; tradeType: string;
    user: string; recipient: string; amountOutRaw: string; amountOutFormatted: number; currencyOutSymbol: string; currencyInSymbol: string;
  };
};

/** Published fees of popular wallet swaps, used for the comparison (Nov 2026). */
export const WALLET_SWAP_FEES = [
  { name: 'MetaMask', rate: 0.00875 },
  { name: 'Phantom', rate: 0.0085 },
] as const;

let latest: QuoteSummary | null = null;
const listeners = new Set<(quote: QuoteSummary | null) => void>();

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export function publishQuote(data: Record<string, unknown> | undefined) {
  const amountInUsd = num(data?.amount_in_usd);
  if (amountInUsd == null || amountInUsd <= 0) return;
  latest = {
    amountInUsd,
    amountOutUsd: num(data?.amount_out_usd),
    appFeeUsd: Math.max(0, num(data?.app_fee_usd) ?? 0),
    currencyIn: String(data?.currency_in ?? ''),
    currencyOut: String(data?.currency_out ?? ''),
    chainIn: num(data?.chain_id_in),
    chainOut: num(data?.chain_id_out),
    receivedAt: Date.now(),
    trade: (() => {
      const p = (data?.parameters ?? {}) as Record<string, unknown>;
      const amountOutRaw = String(data?.amount_out_raw ?? '');
      if (!p.originCurrency || !p.destinationCurrency || !p.amount || !/^\d+$/.test(amountOutRaw)) return undefined;
      return {
        originCurrency: String(p.originCurrency), destinationCurrency: String(p.destinationCurrency), amountRaw: String(p.amount),
        tradeType: String(p.tradeType ?? 'EXACT_INPUT'), user: String(p.user ?? ''), recipient: String(p.recipient ?? p.user ?? ''),
        amountOutRaw, amountOutFormatted: num(data?.amount_out) ?? 0, currencyOutSymbol: String(data?.currency_out ?? ''), currencyInSymbol: String(data?.currency_in ?? ''),
      };
    })(),
  };
  for (const listener of listeners) listener(latest);
}

export function latestQuote() {
  return latest;
}

export function subscribeQuote(listener: (quote: QuoteSummary | null) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Savings against each wallet for a quote: what that wallet's fee would be minus PicoSwap's fee. */
export function walletSavings(quote: Pick<QuoteSummary, 'amountInUsd' | 'appFeeUsd'>) {
  return WALLET_SWAP_FEES.map((wallet) => ({ name: wallet.name, savedUsd: Math.max(0, quote.amountInUsd * wallet.rate - quote.appFeeUsd) }));
}

let swapStartedAt: number | null = null;
/** Called when the wallet prompt opens, so the share card can say how long the swap took. */
export function markSwapStart() { swapStartedAt = Date.now(); }
export function swapDurationSeconds() {
  return swapStartedAt ? Math.max(1, Math.round((Date.now() - swapStartedAt) / 1000)) : null;
}
