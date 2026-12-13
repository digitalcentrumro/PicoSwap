import { database, ensureDatabaseSchema } from './db';
import { cached } from './redis';
import { getRelayRequestScope } from './relay-scope';
import { getAppChainLabel as appChainLabel, RELAY_HYPERLIQUID_CHAIN_ID, RELAY_TON_CHAIN_ID, RELAY_TRON_CHAIN_ID, RELAY_XRP_CHAIN_ID } from '../lib/chain-registry';

/**
 * PicoSwap Wrapped (GET /api/wrapped) for a set of wallets (wallet model v3, 4 Dec 2026: the wallets connected on this
 * device, no account). Reads PicoSwap's own ledger and public data (Relay's request API scoped to PicoSwap's app),
 * so it costs nothing.
 */

const EXTRA_CHAINS = new Map([[RELAY_HYPERLIQUID_CHAIN_ID, 'Hyperliquid'], [RELAY_TRON_CHAIN_ID, 'Tron'], [RELAY_TON_CHAIN_ID, 'TON'], [RELAY_XRP_CHAIN_ID, 'XRP']]);
export const getAppChainLabel = (chainId?: number) => EXTRA_CHAINS.get(chainId ?? 0) ?? appChainLabel(chainId);

const env = (name: string) => (process.env[name] ?? (import.meta.env as Record<string, string | undefined>)[name] ?? '').trim();
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

/** Most wallets one Wrapped covers. */
export const WRAPPED_MAX_WALLETS = 6;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Pure: the wallets of a ?wallets=a,b,c list (EVM lower-case, Solana as-is), de-duplicated; null when one is invalid or too many. */
export function parseWrappedWallets(raw: string): string[] | null {
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length || parts.length > WRAPPED_MAX_WALLETS) return null;
  if (parts.some((part) => !EVM.test(part) && !SOLANA.test(part))) return null;
  return [...new Set(parts.map((part) => (EVM.test(part) ? part.toLowerCase() : part)))];
}

/* ---------- Relay history (public, PicoSwap-scoped) ---------- */

export type SwapLeg = {
  id: string; at: string;
  inChainId: number | null; inAddress: string; inSymbol: string; inAmount: number; inUsd: number;
  outChainId: number | null; outAddress: string; outSymbol: string; outAmount: number; outUsd: number;
};

type RelayCurrency = { amountUsd?: string; amountFormatted?: string; currency?: { chainId?: number; address?: string; symbol?: string } };
type RelayHistoryRequest = {
  id?: string; status?: string; createdAt?: string;
  data?: { route?: { actual?: { origin?: { inputCurrency?: RelayCurrency; outputCurrency?: RelayCurrency }; destination?: { outputCurrency?: RelayCurrency } } } };
};

export function legFromRelay(request: RelayHistoryRequest): SwapLeg | null {
  const route = request.data?.route?.actual;
  const input = route?.origin?.inputCurrency;
  const output = route?.destination?.outputCurrency ?? route?.origin?.outputCurrency;
  if (!request.id || !request.createdAt || !input?.currency || !output?.currency) return null;
  return {
    id: request.id, at: request.createdAt,
    inChainId: Number(input.currency.chainId) || null, inAddress: String(input.currency.address || ''), inSymbol: String(input.currency.symbol || '?'),
    inAmount: num(input.amountFormatted), inUsd: num(input.amountUsd),
    outChainId: Number(output.currency.chainId) || null, outAddress: String(output.currency.address || ''), outSymbol: String(output.currency.symbol || '?'),
    outAmount: num(output.amountFormatted), outUsd: num(output.amountUsd),
  };
}

/** The wallet's successful PicoSwap swaps from Relay, newest first (up to `pages` × 50). Cached 5 minutes. */
export async function relayHistory(wallet: string, pages = 1): Promise<SwapLeg[]> {
  const apiKey = env('RELAY_API_KEY');
  const scope = getRelayRequestScope();
  if (!apiKey || !scope || !wallet) return [];
  return cached(`profile-relay:v1:${wallet.startsWith('0x') ? wallet.toLowerCase() : wallet}:${pages}`, 300, async () => {
    const legs: SwapLeg[] = [];
    let continuation = '';
    for (let page = 0; page < pages; page += 1) {
      const query = new URLSearchParams({ user: wallet, limit: '50', status: 'success', sortBy: 'createdAt', sortDirection: 'desc' });
      query.set(scope.parameter, scope.value);
      if (continuation) query.set('continuation', continuation);
      const response = await fetch(`https://api.relay.link/requests/v3?${query}`, { headers: { 'x-api-key': apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`Relay history returned ${response.status}`);
      const body = await response.json() as { requests?: RelayHistoryRequest[]; continuation?: string };
      for (const request of body.requests ?? []) {
        if (request.status?.toLowerCase() !== 'success') continue;
        const leg = legFromRelay(request);
        if (leg) legs.push(leg);
      }
      continuation = body.continuation || '';
      if (!continuation || (body.requests?.length ?? 0) < 50) break;
    }
    return legs;
  }, { staleSeconds: 3600 });
}

/** SQL condition matching a wallet column, case-insensitive for EVM addresses. */
export const walletMatch = (column: string, param: string) => `(CASE WHEN ${param} LIKE '0x%' THEN lower(${column})=lower(${param}) ELSE ${column}=${param} END)`;

/* ---------- Wrapped 2026 ---------- */

export const WRAPPED_YEAR = 2026;
/** MetaMask's built-in swap fee, the comparison PicoSwap uses everywhere for "saved". */
const METAMASK_FEE = 0.00875;

export type Wrapped = {
  year: number; volumeUsd: number; swaps: number; chains: string[]; topToken: { symbol: string; usd: number } | null;
  feesPaidUsd: number; savedVsMetaMaskUsd: number;
  bestSwap: { from: string; to: string; usd: number; at: string } | null; firstSwapAt: string | null;
};

/** Wrapped for up to six wallets (EVM or Solana): their swaps this year. Cached 10 minutes. */
export async function wrappedFor(walletsRaw: string[]): Promise<Wrapped> {
  const db = database();
  if (!db) throw new Error('Database is not configured.');
  await ensureDatabaseSchema();
  const wallets = [...new Set(walletsRaw.map((wallet) => (EVM.test(wallet) ? wallet.toLowerCase() : wallet)))].slice(0, WRAPPED_MAX_WALLETS);
  if (!wallets.length) throw new Error('No wallets.');
  const anyWallet = (column: string) => `(${wallets.map((_, index) => walletMatch(column, `$${index + 3}::text`)).join(' OR ')})`;
  return cached(`wrapped:v5:${[...wallets].sort().join(',')}:${WRAPPED_YEAR}`, 600, async () => {
    const from = `${WRAPPED_YEAR}-01-01T00:00:00Z`; const to = `${WRAPPED_YEAR + 1}-01-01T00:00:00Z`;
    const [relay, direct, chains] = await Promise.all([
      db.query(`SELECT COALESCE(SUM(input_usd),0)::float AS volume, COUNT(*)::int AS swaps,
          COALESCE(SUM(COALESCE(app_fee_usd,0)+COALESCE(operations_fee_usd,0)),0)::float AS fees, MIN(created_at) AS first
        FROM pico_relay_swaps WHERE request_status='success' AND created_at >= $1 AND created_at < $2 AND ${anyWallet('wallet_address')}`, [from, to, ...wallets]),
      db.query(`SELECT COALESCE(SUM(amount_usd),0)::float AS volume, COUNT(*)::int AS swaps,
          COALESCE(SUM(amount_usd * fee_bps / 10000.0),0)::float AS fees, MIN(created_at) AS first
        FROM pico_direct_swaps WHERE created_at >= $1 AND created_at < $2 AND ${anyWallet('wallet_address')}`, [from, to, ...wallets]),
      db.query(`SELECT DISTINCT unnest(ARRAY[origin_chain_id, destination_chain_id]) AS id FROM pico_relay_swaps
        WHERE request_status='success' AND created_at >= $1 AND created_at < $2 AND ${anyWallet('wallet_address')}
        UNION SELECT DISTINCT chain_id::int FROM pico_direct_swaps WHERE created_at >= $1 AND created_at < $2 AND ${anyWallet('wallet_address')}`, [from, to, ...wallets]),
    ]);
    const r = relay.rows[0]; const d = direct.rows[0];
    const volumeUsd = num(r.volume) + num(d.volume);
    const feesPaidUsd = num(r.fees) + num(d.fees);
    const firsts = [r.first, d.first].filter(Boolean).map((value) => new Date(value).getTime());
    const legs = (await Promise.all(wallets.slice(0, 6).map((wallet) => relayHistory(wallet, 5).catch(() => [] as SwapLeg[])))).flat().filter((leg) => leg.at >= from && leg.at < to);
    const byToken = new Map<string, number>();
    for (const leg of legs) byToken.set(leg.outSymbol, (byToken.get(leg.outSymbol) ?? 0) + leg.outUsd);
    const top = [...byToken.entries()].sort((a, b) => b[1] - a[1])[0];
    const best = legs.reduce<SwapLeg | null>((a, b) => (!a || b.inUsd > a.inUsd ? b : a), null);
    return {
      year: WRAPPED_YEAR, volumeUsd, swaps: num(r.swaps) + num(d.swaps),
      chains: [...new Set(chains.rows.map((c) => Number(c.id)).filter((id) => id > 0).map((id) => getAppChainLabel(id)))],
      topToken: top ? { symbol: top[0], usd: top[1] } : null,
      feesPaidUsd, savedVsMetaMaskUsd: Math.max(0, volumeUsd * METAMASK_FEE - feesPaidUsd),
      bestSwap: best ? { from: best.inSymbol, to: best.outSymbol, usd: best.inUsd, at: best.at } : null,
      firstSwapAt: firsts.length ? new Date(Math.min(...firsts)).toISOString() : null,
    };
  });
}
