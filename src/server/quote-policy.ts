import { cached } from './redis';
import { SWAP_FEES } from '../lib/fee-rules';
import { assetGroup, isMajorSymbol, isStablecoinSymbol } from '../lib/stablecoins';
import { database } from './db';
import { swapVolumeUsd, accountSwapVolumeUsd } from './swap-volume';

/**
 * Server-side quote policy, applied to every quote that passes through the Relay proxy:
 *  - PicoSwap's app fees always come from server config (a client cannot remove or redirect them),
 *  - stablecoin-to-stablecoin swaps between Relay-verified USD stablecoins carry no PicoSwap fee,
 *  - cross-chain swaps that start from USDC on an EVM chain use a permit signature (no gas needed),
 *  - optional fee sponsorship from PicoSwap's linked Relay sponsor balance, behind a flag and a cap.
 */

const RELAY_API = 'https://api.relay.link';
const SOLANA_CHAIN_ID = 792703809;
const BITCOIN_CHAIN_ID = 8253038;

type Currency = { chainId: number; address: string; symbol?: string; verified?: boolean; decimals?: number };

const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();
const isEvmAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);

/** The swap fee for every token that isn't a major pair, bridge or stablecoin swap: 0.15% (lib/fee-rules.ts SWAP_FEES). */
export const standardFeeBps = () => SWAP_FEES.otherBps;

/** Fee for major pairs (ETH, BTC, SOL, BNB, HYPE, POL with each other or with stablecoins): 0.05%. */
export const majorsFeeBps = () => SWAP_FEES.majorBps;

/** PicoSwap's Relay app fee: the whole fee to the treasury (Operations wallet); nobody earns a share of it. */
export function serverAppFees(totalBps: number = standardFeeBps()) {
  const operations = env('PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT');
  if (!isEvmAddress(operations)) return null;
  return totalBps > 0 ? [{ recipient: operations, fee: String(totalBps) }] : [];
}

const NATIVE_ADDRESSES = new Set(['0x0000000000000000000000000000000000000000', '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee']);

/** Major pair: both sides are ETH/BTC/SOL or a stablecoin (verified by Relay), and not both stablecoins. */
export async function isMajorPair(origin: { chainId: number; currency: string }, destination: { chainId: number; currency: string }) {
  const [a, b] = await Promise.all([currencyInfo(origin.chainId, origin.currency), currencyInfo(destination.chainId, destination.currency)]);
  const eligible = (c: Currency | null) => Boolean(c?.verified && (isMajorSymbol(c.symbol) || isStablecoinSymbol(c.symbol)));
  return eligible(a) && eligible(b) && !(isStablecoinSymbol(a?.symbol) && isStablecoinSymbol(b?.symbol));
}

/** Relay's metadata for one currency, cached for a day. Unknown or failed lookups count as not stable. */
async function currencyInfo(chainId: number, address: string): Promise<Currency | null> {
  if (!Number.isSafeInteger(chainId) || !address || address.length > 80) return null;
  const key = `relay-currency:v2:${chainId}:${chainId === SOLANA_CHAIN_ID ? address : address.toLowerCase()}`;
  try {
    return await cached(key, 24 * 3600, async () => {
      const apiKey = env('RELAY_API_KEY');
      const response = await fetch(`${RELAY_API}/currencies/v2`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
        body: JSON.stringify({ chainIds: [chainId], address, limit: 1 }),
        signal: AbortSignal.timeout(6_000),
      });
      if (!response.ok) throw new Error(`currencies ${response.status}`);
      const rows = await response.json() as Array<{ chainId: number; address: string; symbol?: string; decimals?: number; metadata?: { verified?: boolean } }>;
      const row = rows.find((item) => item.chainId === chainId && (chainId === SOLANA_CHAIN_ID ? item.address === address : item.address.toLowerCase() === address.toLowerCase()));
      return row ? { chainId, address: row.address, symbol: row.symbol, decimals: row.decimals, verified: Boolean(row.metadata?.verified) } : { chainId, address };
    });
  } catch {
    return null;
  }
}

/** Bridge (swap fees of 4 Dec 2026): the same Relay-verified asset on both sides (ETH → WETH, BTC → cbBTC, USDC →
 *  USDT…), on the same or another chain. Free. */
export async function isBridgePair(origin: { chainId: number; currency: string }, destination: { chainId: number; currency: string }) {
  const [a, b] = await Promise.all([currencyInfo(origin.chainId, origin.currency), currencyInfo(destination.chainId, destination.currency)]);
  const groupA = a?.verified ? assetGroup(a.symbol) : null;
  return Boolean(groupA && b?.verified && groupA === assetGroup(b.symbol));
}

export async function isStablePair(origin: { chainId: number; currency: string }, destination: { chainId: number; currency: string }) {
  const [a, b] = await Promise.all([currencyInfo(origin.chainId, origin.currency), currencyInfo(destination.chainId, destination.currency)]);
  return Boolean(a?.verified && b?.verified && isStablecoinSymbol(a.symbol) && isStablecoinSymbol(b.symbol));
}

/** Relay's USD price for one currency, shared for 30 s. */
async function usdPrice(chainId: number, address: string): Promise<number | null> {
  try {
    return await cached(`relay-price:${chainId}:${chainId === SOLANA_CHAIN_ID ? address : address.toLowerCase()}`, 30, async () => {
      const response = await fetch(`${RELAY_API}/currencies/token/price/v2?address=${encodeURIComponent(address)}&chainId=${chainId}`, { signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw new Error(`price ${response.status}`);
      const price = Number((await response.json() as { price?: string | number }).price);
      if (!(Number.isFinite(price) && price > 0)) throw new Error('no price');
      return price;
    });
  } catch {
    return null;
  }
}

/** The quote's size in USD, from the amount it asks for (the input, or the output for exact-output quotes). */
async function quoteAmountUsd(body: Record<string, unknown>): Promise<number | null> {
  // EXACT_OUTPUT and EXPECTED_OUTPUT give the amount in the token received; an unknown type is never sized (full fee).
  const tradeType = String(body.tradeType || 'EXACT_INPUT').toUpperCase();
  if (!['EXACT_INPUT', 'EXACT_OUTPUT', 'EXPECTED_OUTPUT'].includes(tradeType)) return null;
  const exactOutput = tradeType !== 'EXACT_INPUT';
  const chainId = Number(exactOutput ? body.destinationChainId : body.originChainId);
  const currency = String((exactOutput ? body.destinationCurrency : body.originCurrency) || '');
  const amount = Number(body.amount);
  if (!currency || !(amount > 0)) return null;
  const [info, price] = await Promise.all([currencyInfo(chainId, currency), usdPrice(chainId, currency)]);
  if (!info || typeof info.decimals !== 'number' || !price) return null;
  return (amount / 10 ** info.decimals) * price;
}

/** Relay's placeholder for quotes without a wallet (signed out): never gets a newcomer's free swaps or gas. */
const PLACEHOLDER_USER = /^(?:0x0{30,}.*|1{32})$/i;

/** Gas sponsorship covers a wallet's swaps while it is still inside its first $1,000 of swap volume. */
const SPONSOR_FIRST_USD = 1_000;
/**
 * Gas sponsorship (audit B2): only for a wallet's first swaps (its first $1,000), only with RELAY_SPONSOR_FEES=true, and
 * never past the month's budget (RELAY_SPONSOR_MONTHLY_USD, $15 at most), measured from what Relay actually sponsored
 * this month.
 */
const SPONSOR_MONTHLY_HARD_CAP_USD = 15;
async function sponsorBudgetLeftUsd(): Promise<number> {
  const monthly = Math.min(Math.max(Number(env('RELAY_SPONSOR_MONTHLY_USD') || SPONSOR_MONTHLY_HARD_CAP_USD), 0), SPONSOR_MONTHLY_HARD_CAP_USD);
  const db = database();
  if (!db) return 0;
  try {
    const spent = await cached('relay-sponsored:month', 30, async () => {
      const result = await db.query(`SELECT COALESCE(SUM(sponsored_usd),0)::float8 AS spent FROM pico_relay_swaps WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`);
      return Number(result.rows[0]?.spent) || 0;
    });
    return Math.max(0, monthly - spent);
  } catch {
    return 0;
  }
}

/** The same quote without gas sponsorship: what the Relay proxy retries when Relay refuses a sponsored quote. */
export function withoutSponsorship(body: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...body };
  delete copy.subsidizeFees; delete copy.sponsoredFeeComponents; delete copy.maxSubsidizationAmount; delete copy.subsidizationBps;
  if (copy.subsidizeRent === true) delete copy.subsidizeRent;
  return copy;
}

export type QuotePolicyResult = { body: Record<string, unknown>; stablePair: boolean; majorPair: boolean; gaslessUsdc: boolean; sponsored: boolean; gasTopUp: boolean };

/** `version` is the quote endpoint's version (quote/v3 = 3). v3 rejects the legacy `relay` fee component (now `platform`). */
export async function applyQuotePolicy(input: Record<string, unknown>, version = 3, signedIn: boolean | { address: string; namespace: string } = false): Promise<QuotePolicyResult> {
  const body: Record<string, unknown> = { ...input };
  const originChainId = Number(body.originChainId);
  const destinationChainId = Number(body.destinationChainId);
  const originCurrency = String(body.originCurrency || '');
  const destinationCurrency = String(body.destinationCurrency || '');

  // Stablecoin ↔ stablecoin and any bridge of the same asset carry no PicoSwap fee.
  const stablePair = await isStablePair({ chainId: originChainId, currency: originCurrency }, { chainId: destinationChainId, currency: destinationCurrency })
    || await isBridgePair({ chainId: originChainId, currency: originCurrency }, { chainId: destinationChainId, currency: destinationCurrency });
  const majorsBps = majorsFeeBps();
  const standardBps = standardFeeBps();
  const majorPair = !stablePair && majorsBps < standardBps && await isMajorPair({ chainId: originChainId, currency: originCurrency }, { chainId: destinationChainId, currency: destinationCurrency });
  // Swap volume so far (gas sponsorship for first swaps). Only for a signed-in visitor: a signed-out quote uses Relay's
  // placeholder wallet, which has never swapped.
  const wallet = signedIn && typeof body.user === 'string' && !PLACEHOLDER_USER.test(body.user) ? body.user : '';
  // The signed-in wallet's swaps count too, not just this one's.
  const usedUsd = !wallet ? Number.POSITIVE_INFINITY : typeof signedIn === 'object' ? await accountSwapVolumeUsd(signedIn, wallet).catch(() => Number.POSITIVE_INFINITY) : await swapVolumeUsd(wallet).catch(() => Number.POSITIVE_INFINITY);
  const totalBps = majorPair ? majorsBps : standardBps;
  const fees = totalBps > 0 ? serverAppFees(totalBps) : null;
  if (stablePair || totalBps <= 0) delete body.appFees;
  else if (fees) body.appFees = fees;

  const originIsEvm = originChainId !== SOLANA_CHAIN_ID && originChainId !== BITCOIN_CHAIN_ID;
  const crossChain = originChainId !== destinationChainId;
  const origin = originIsEvm ? await currencyInfo(originChainId, originCurrency) : null;
  const originIsUsdc = Boolean(origin?.verified && origin.symbol?.toUpperCase() === 'USDC');

  // Permit (EIP-3009) lets a USDC holder bridge with a signature only; the solver pays origin gas.
  const gaslessUsdc = originIsUsdc && crossChain && env('RELAY_GASLESS_USDC') !== 'false' && !body.useDepositAddress;
  if (gaslessUsdc) body.usePermit = true;

  // Fee sponsorship spends PicoSwap's Relay sponsor balance: off unless explicitly enabled, always capped.
  // Relay rejects sponsorship settings on deposit-address requests, so those are never sponsored.
  const capUsd = Math.min(Math.max(Number(env('RELAY_SPONSOR_MAX_USD') || '0.5'), 0), 5);
  const sponsored = originIsUsdc && !body.useDepositAddress && env('RELAY_SPONSOR_FEES') === 'true'
    && Boolean(wallet) && usedUsd < SPONSOR_FIRST_USD && capUsd > 0 && await sponsorBudgetLeftUsd() >= capUsd;
  if (sponsored) {
    body.subsidizeFees = true;
    body.sponsoredFeeComponents = ['execution', version >= 3 ? 'platform' : 'relay'];
    body.maxSubsidizationAmount = String(Math.round(capUsd * 1_000_000));
  } else {
    delete body.subsidizeFees;
    delete body.sponsoredFeeComponents;
    delete body.maxSubsidizationAmount;
    delete body.subsidizationBps;
    // quote/v3 returns 400 for subsidizeRent: true without subsidizeFees.
    if (body.subsidizeRent === true) delete body.subsidizeRent;
  }

  // Gas on arrival (Relay topupGas) is the user's choice: the swap widget offers "Add Gas" and only a quote where the
  // user tapped it carries topupGas, which is kept (capped at $3). PicoSwap never adds it on its own, so the quote
  // always matches what the widget shows. Never when it can't apply (non-EVM destination, same chain, buying the gas
  // token itself, deposit-address flows).
  const destinationIsEvm = destinationChainId !== SOLANA_CHAIN_ID && destinationChainId !== BITCOIN_CHAIN_ID;
  const topUpPossible = crossChain && destinationIsEvm && !NATIVE_ADDRESSES.has(destinationCurrency.toLowerCase()) && !body.useDepositAddress;
  const MAX_TOPUP = 3_000_000;
  let gasTopUp = false;
  if (topUpPossible && body.topupGas === true) {
    const requested = Number(body.topupGasAmount);
    body.topupGasAmount = String(Number.isFinite(requested) && requested > 0 ? Math.min(Math.round(requested), MAX_TOPUP) : 2_000_000);
    gasTopUp = true;
  } else {
    delete body.topupGas;
    delete body.topupGasAmount;
  }

  return { body, stablePair, majorPair, gaslessUsdc, sponsored, gasTopUp };
}
