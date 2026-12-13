import { cached } from './redis';

/**
 * Wallet data providers (server only; keys never reach the browser).
 *  - Zerion: holdings across EVM chains and Solana, plus wallet PnL. Primary source.
 *  - Mobula: per-token realized/unrealized PnL, trades, wallet analysis and smart-money labels.
 * Every call is cached per wallet so the free quotas last.
 */

const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();
export const zerionConfigured = () => Boolean(env('ZERION_API_KEY'));
export const mobulaConfigured = () => Boolean(env('MOBULA_API_KEY'));

export const isEvmAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);
export const isSolanaAddress = (value: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
export const walletKey = (address: string) => (isEvmAddress(address) ? address.toLowerCase() : address);

export class ProviderError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

/**
 * Zerion's plan limits are per second and per day (the demo tier is 1 request/second, 300/day). Every
 * call goes through one queue that waits for the per-second window, retries once after a 429, and
 * remembers how many daily calls are left so background work can back off before users are affected.
 */
let zerionQueue: Promise<unknown> = Promise.resolve();
let zerionNextAt = 0;
let zerionSpacingMs = 1_050;
export const zerionBudget = { dayRemaining: Number.POSITIVE_INFINITY, dayLimit: Number.POSITIVE_INFINITY, tier: '' };

function readZerionLimits(response: Response) {
  const perSecond = Number(response.headers.get('ratelimit-org-second-limit') ?? Number.NaN);
  if (perSecond > 0) zerionSpacingMs = Math.ceil(1000 / perSecond) + 50;
  // A missing header must not read as 0 (Number(null) === 0), or background polling would pause itself.
  const remainingHeader = response.headers.get('ratelimit-org-day-remaining');
  const limitHeader = response.headers.get('ratelimit-org-day-limit');
  const remaining = remainingHeader == null ? Number.NaN : Number(remainingHeader);
  const limit = limitHeader == null ? Number.NaN : Number(limitHeader);
  if (Number.isFinite(remaining)) zerionBudget.dayRemaining = remaining;
  if (Number.isFinite(limit) && limit > 0) zerionBudget.dayLimit = limit;
  zerionBudget.tier = response.headers.get('ratelimit-org-tier') || zerionBudget.tier;
}

async function zerionFetch(url: string, key: string) {
  const run = async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const wait = zerionNextAt - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      zerionNextAt = Date.now() + zerionSpacingMs;
      const response = await fetch(url, {
        headers: { accept: 'application/json', authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` },
        signal: AbortSignal.timeout(12_000),
      });
      readZerionLimits(response);
      if (response.status !== 429 || attempt === 1 || zerionBudget.dayRemaining <= 0) return response;
      const reset = Number(response.headers.get('ratelimit-org-second-reset'));
      zerionNextAt = Date.now() + Math.max(1, Number.isFinite(reset) ? reset : 1) * 1000;
    }
    throw new Error('unreachable');
  };
  const result = zerionQueue.then(run, run);
  zerionQueue = result.catch(() => undefined);
  return result;
}

async function zerion(path: string) {
  const key = env('ZERION_API_KEY');
  if (!key) throw new ProviderError('Portfolio data is not configured yet.', 503);
  const response = await zerionFetch(`https://api.zerion.io${path}`, key);
  if (response.status === 429) throw new ProviderError(zerionBudget.dayRemaining <= 0 ? 'Portfolio data has reached today’s limit. It resets within 24 hours.' : 'Portfolio data is busy. Try again in a minute.', 429);
  if (response.status === 400 || response.status === 404) throw new ProviderError('This wallet is not supported by the portfolio provider.', 400);
  if (response.status === 503 || response.status === 202) throw new ProviderError('This wallet is being indexed for the first time. Try again in a minute.', 503);
  if (!response.ok) throw new ProviderError(`Portfolio provider returned ${response.status}.`);
  return response.json();
}

async function mobula(path: string) {
  const key = env('MOBULA_API_KEY');
  if (!key) throw new ProviderError('Mobula is not configured yet.', 503);
  const response = await fetch(`https://api.mobula.io/api${path}`, {
    headers: { accept: 'application/json', authorization: key },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 429) throw new ProviderError('Wallet analytics are busy. Try again in a minute.', 429);
  // Mobula's free plan has no API access: show "coming soon" instead of an error.
  if (response.status === 401 || response.status === 403) throw new ProviderError('Smart money data is coming soon.', 503);
  if (!response.ok) throw new ProviderError(`Wallet analytics returned ${response.status}.`);
  return response.json();
}

const num = (value: unknown) => {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
};

export type Holding = {
  id: string;
  symbol: string;
  name: string;
  icon: string | null;
  chain: string;
  address: string | null;
  quantity: number;
  /** Raw integer balance and token decimals (for balance-aware pickers). */
  rawQuantity?: string | null;
  decimals?: number | null;
  priceUsd: number | null;
  valueUsd: number | null;
  change24hPercent: number | null;
  realizedPnlUsd: number | null;
  unrealizedPnlUsd: number | null;
  /** Zerion fungible id (same token across chains), used for per-token PnL. */
  fungibleId?: string | null;
};

export type WalletPnl = {
  realizedUsd: number | null;
  unrealizedUsd: number | null;
  totalUsd: number | null;
  netInvestedUsd: number | null;
  totalGainPercent: number | null;
  feesUsd: number | null;
};

export type Portfolio = {
  address: string;
  totalValueUsd: number;
  change24hUsd: number;
  holdings: Holding[];
  pnl: WalletPnl | null;
  sources: string[];
  updatedAt: string;
};

async function zerionPositions(address: string): Promise<Holding[]> {
  const body = await zerion(`/v1/wallets/${encodeURIComponent(address)}/positions/?filter[positions]=only_simple&filter[trash]=only_non_trash&currency=usd&sort=-value`);
  const rows = Array.isArray(body?.data) ? body.data : [];
  return rows.flatMap((row: any): Holding[] => {
    const attributes = row?.attributes ?? {};
    const info = attributes.fungible_info ?? {};
    if (attributes.flags?.displayable === false || attributes.flags?.is_trash) return [];
    const chain = String(row?.relationships?.chain?.data?.id ?? '');
    const implementation = Array.isArray(info.implementations) ? info.implementations.find((item: any) => item?.chain_id === chain) : null;
    const quantity = num(attributes.quantity?.float) ?? 0;
    if (quantity <= 0) return [];
    return [{
      id: String(row?.id ?? `${chain}:${info.id}`),
      symbol: String(info.symbol ?? '?'),
      name: String(info.name ?? info.symbol ?? 'Token'),
      icon: typeof info.icon?.url === 'string' ? info.icon.url : null,
      chain,
      address: implementation?.address ?? null,
      quantity,
      rawQuantity: typeof attributes.quantity?.int === 'string' && /^\d+$/.test(attributes.quantity.int) ? attributes.quantity.int : null,
      decimals: Number.isInteger(attributes.quantity?.decimals) ? attributes.quantity.decimals : null,
      priceUsd: num(attributes.price),
      valueUsd: num(attributes.value),
      change24hPercent: num(attributes.changes?.percent_1d),
      realizedPnlUsd: null,
      unrealizedPnlUsd: null,
      fungibleId: typeof row?.relationships?.fungible?.data?.id === 'string' ? row.relationships.fungible.data.id : null,
    }];
  });
}

async function zerionPnl(address: string): Promise<WalletPnl | null> {
  try {
    const body = await zerion(`/v1/wallets/${encodeURIComponent(address)}/pnl?currency=usd`);
    const a = body?.data?.attributes ?? {};
    return {
      realizedUsd: num(a.realized_gain), unrealizedUsd: num(a.unrealized_gain), totalUsd: num(a.total_gain),
      netInvestedUsd: num(a.net_invested), totalGainPercent: num(a.relative_total_gain_percentage), feesUsd: num(a.total_fee),
    };
  } catch {
    return null; // PnL has its own smaller quota; holdings still show without it.
  }
}

/** Per-token PnL from Zerion (one call per token, so only for the most valuable holdings). */
const TOKEN_PNL_HOLDINGS = 8;
const TOKEN_PNL_MIN_BUDGET = 300;
async function zerionTokenPnl(address: string, fungibleId: string) {
  try {
    const body = await zerion(`/v1/wallets/${encodeURIComponent(address)}/pnl?currency=usd&filter[fungible_ids]=${encodeURIComponent(fungibleId)}`);
    const a = body?.data?.attributes ?? {};
    return { realized: num(a.realized_gain), unrealized: num(a.unrealized_gain) };
  } catch {
    return null;
  }
}

/** Per-token PnL from Mobula, keyed by lower-case symbol (best-effort enrichment). */
async function mobulaAssetPnl(address: string) {
  if (!mobulaConfigured()) return null;
  try {
    const chains = isSolanaAddress(address) ? 'solana' : 'ethereum,base,arbitrum,bnb,polygon,optimism,avalanche';
    const body = await mobula(`/1/wallet/portfolio?wallet=${encodeURIComponent(address)}&blockchains=${chains}&filterSpam=true&cache=true`);
    const data = body?.data ?? {};
    const bySymbol = new Map<string, { realized: number | null; unrealized: number | null }>();
    for (const asset of Array.isArray(data.assets) ? data.assets : []) {
      const symbol = String(asset?.asset?.symbol ?? '').toLowerCase();
      if (symbol) bySymbol.set(symbol, { realized: num(asset.realized_pnl), unrealized: num(asset.unrealized_pnl) });
    }
    return { bySymbol, realized: num(data.total_realized_pnl), unrealized: num(data.total_unrealized_pnl) };
  } catch {
    return null;
  }
}

/**
 * Holdings only (no PnL), cached 5 minutes per wallet: one Zerion call shared by the Portfolio page, the token
 * pickers' "Your tokens" lists and the Launches "Your position" box.
 */
/** When Zerion is busy or today's quota is used up, wallet pages show the last good copy (up to 6 hours old)
 *  instead of an error. */
const ZERION_STALE = { staleSeconds: 6 * 60 * 60 };

export async function loadHoldings(address: string, refresh = false): Promise<Holding[]> {
  return cached(`holdings:v1:${walletKey(address)}`, 300, () => zerionPositions(address), { ...ZERION_STALE, refresh });
}

type PortfolioPnl = {
  wallet: WalletPnl | null;
  /** Per-token PnL by Zerion fungible id and by lower-case symbol (Mobula). */
  byFungible: Record<string, { realized: number | null; unrealized: number | null }>;
  bySymbol: Record<string, { realized: number | null; unrealized: number | null }>;
  mobula: boolean;
};

/**
 * PnL only, cached 10 minutes per wallet: it costs up to 9 Zerion calls (wallet + top tokens) and is an estimate
 * anyway. Holdings are never held back by it (see loadPortfolio).
 */
async function loadPortfolioPnl(address: string, holdings: Holding[]): Promise<PortfolioPnl> {
  return cached(`portfolio-pnl:v1:${walletKey(address)}`, 600, async () => {
    const [pnl, mobulaPnl] = await Promise.all([zerionBudget.dayRemaining > 30 ? zerionPnl(address) : Promise.resolve(null), mobulaAssetPnl(address)]);
    const bySymbol = Object.fromEntries(mobulaPnl?.bySymbol ?? []);
    // Zerion per-token PnL for the top holdings Mobula didn't cover. A token held on several chains is
    // counted once (its PnL is wallet-wide), shown on its largest position.
    const seen = new Set<string>();
    const targets = [...holdings]
      .filter((row) => row.fungibleId && (row.valueUsd ?? 0) >= 1 && !bySymbol[row.symbol.toLowerCase()])
      .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))
      .filter((row) => (seen.has(row.fungibleId!) ? false : (seen.add(row.fungibleId!), true)))
      .slice(0, TOKEN_PNL_HOLDINGS);
    // One call per token: tested 23 Nov 2026, Zerion's filter[fungible_ids] with several ids returns only combined
    // totals (no per-token breakdown), so these can't be batched.
    const byFungible: PortfolioPnl['byFungible'] = {};
    for (const row of targets) {
      if (zerionBudget.dayRemaining < TOKEN_PNL_MIN_BUDGET) break;
      const tokenPnl = await zerionTokenPnl(address, row.fungibleId!);
      if (tokenPnl) byFungible[row.fungibleId!] = tokenPnl;
    }
    const wallet: WalletPnl | null = pnl ?? (mobulaPnl ? {
      realizedUsd: mobulaPnl.realized, unrealizedUsd: mobulaPnl.unrealized,
      totalUsd: mobulaPnl.realized != null || mobulaPnl.unrealized != null ? (mobulaPnl.realized ?? 0) + (mobulaPnl.unrealized ?? 0) : null,
      netInvestedUsd: null, totalGainPercent: null, feesUsd: null,
    } : null);
    return { wallet, byFungible, bySymbol, mobula: Boolean(mobulaPnl) };
  }, ZERION_STALE);
}

/**
 * `refresh`: read the holdings from Zerion now. The Portfolio page asks for this every time it opens (owner, 4 Dec
 * 2026: "Portfolio should be up to date always when user opens it"), so what you hold and Net worth are never an old
 * copy; only PnL is reused for up to 10 minutes. Without `refresh` (other pages) holdings may be up to 5 minutes old.
 */
export async function loadPortfolio(address: string, refresh = false): Promise<Portfolio> {
  const holdings = (await loadHoldings(address, refresh)).map((row) => ({ ...row }));
  const pnl = await loadPortfolioPnl(address, holdings).catch((): PortfolioPnl | null => null);
  if (pnl) {
    const seen = new Set<string>();
    for (const holding of [...holdings].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))) {
      const mobula = pnl.bySymbol[holding.symbol.toLowerCase()];
      const zerionToken = holding.fungibleId && !seen.has(holding.fungibleId) ? pnl.byFungible[holding.fungibleId] : undefined;
      const match = mobula ?? zerionToken;
      if (zerionToken && !mobula) seen.add(holding.fungibleId!); // wallet-wide: shown on the largest position only
      if (match) { holding.realizedPnlUsd = match.realized; holding.unrealizedPnlUsd = match.unrealized; }
    }
  }
  const totalValueUsd = holdings.reduce((sum, row) => sum + (row.valueUsd ?? 0), 0);
  const change24hUsd = holdings.reduce((sum, row) => {
    if (row.valueUsd == null || row.change24hPercent == null) return sum;
    const before = row.valueUsd / (1 + row.change24hPercent / 100);
    return sum + (row.valueUsd - before);
  }, 0);
  // Most valuable first; worthless dust (no price) is dropped, and the list is capped for the page.
  const ranked = holdings.filter((row) => (row.valueUsd ?? 0) > 0).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)).slice(0, 200);
  return { address, totalValueUsd, change24hUsd, holdings: ranked, pnl: pnl?.wallet ?? null, sources: pnl?.mobula ? ['Zerion', 'Mobula'] : ['Zerion'], updatedAt: new Date().toISOString() };
}

/* ---------------- Wallet activity + smart money (used by wallet tracking) ---------------- */

export type WalletTrade = {
  hash: string;
  at: string;
  side: 'buy' | 'sell' | 'swap' | 'send' | 'receive' | 'other';
  chain: string;
  tokenSymbol: string;
  tokenName: string;
  tokenIcon: string | null;
  tokenAddress: string | null;
  amountUsd: number | null;
};

/**
 * Which wallet events alert followers: every buy and sell, and sends worth $50 or more. Received tokens never alert
 * and are not shown in the feed (airdrops and spam land in wallets all the time).
 */
export const alertWorthy = (event: Pick<WalletTrade, 'side' | 'amountUsd'>) =>
  event.side === 'buy' || event.side === 'sell' || (event.side === 'send' && (event.amountUsd ?? 0) >= 50);

/** Tokens a trade is priced in (natives, wrapped natives, major stables). Giving one up is a buy; getting one back is a sell. */
export const QUOTE_SYMBOLS = new Set(['ETH', 'WETH', 'BNB', 'WBNB', 'POL', 'MATIC', 'WPOL', 'WMATIC', 'SOL', 'WSOL', 'AVAX', 'WAVAX',
  'USDC', 'USDT', 'DAI', 'USDC.E', 'USDBC', 'USDS', 'USDE', 'PYUSD', 'FDUSD']);

/**
 * Recent trades and sends for a wallet, newest first (Zerion transactions). Tokens received are left out (airdrops and
 * spam, noise nobody follows a wallet for). Trades follow the same rule as the real-time
 * alerts: a token (not a quote) coming in is a buy of it; otherwise a token going out for a quote is a sell of that token.
 */
export async function loadWalletActivity(address: string): Promise<WalletTrade[]> {
  return cached(`wallet-activity:v3:${walletKey(address)}`, 300, async () => {
    const body = await zerion(`/v1/wallets/${encodeURIComponent(address)}/transactions/?currency=usd&page[size]=40&filter[trash]=only_non_trash&filter[operation_types]=trade,send`);
    const rows = Array.isArray(body?.data) ? body.data : [];
    return rows.flatMap((row: any): WalletTrade[] => {
      const a = row?.attributes ?? {};
      const transfers: any[] = Array.isArray(a.transfers) ? a.transfers : [];
      const ins = transfers.filter((t) => t?.direction === 'in');
      const outs = transfers.filter((t) => t?.direction === 'out');
      const isQuote = (t: any) => QUOTE_SYMBOLS.has(String(t?.fungible_info?.symbol ?? '').toUpperCase());
      const biggest = (list: any[]) => list.reduce((best, t) => ((num(t?.value) ?? 0) > (num(best?.value) ?? 0) ? t : best), list[0]);
      let side: WalletTrade['side'];
      let focus: any;
      if (a.operation_type === 'trade' && ins.length && outs.length) {
        const bought = ins.filter((t) => !isQuote(t));
        const sold = outs.filter((t) => !isQuote(t));
        if (bought.length) { side = 'buy'; focus = biggest(bought); }
        else if (sold.length) { side = 'sell'; focus = biggest(sold); }
        else { side = 'buy'; focus = biggest(ins); }
      } else if (a.operation_type === 'trade') {
        side = ins.length ? 'buy' : 'sell';
        focus = biggest(ins.length ? ins : outs);
      } else {
        side = a.operation_type === 'send' ? 'send' : a.operation_type === 'receive' ? 'receive' : 'other';
        focus = biggest(ins.length ? ins : outs);
      }
      if (!focus || !a.hash) return [];
      const info = focus.fungible_info ?? {};
      const chain = String(row?.relationships?.chain?.data?.id ?? '');
      const implementation = Array.isArray(info.implementations) ? info.implementations.find((item: any) => item?.chain_id === chain) : null;
      return [{
        hash: String(a.hash),
        at: String(a.mined_at ?? ''),
        side,
        chain,
        tokenSymbol: String(info.symbol ?? '?'),
        tokenName: String(info.name ?? info.symbol ?? 'Token'),
        tokenIcon: typeof info.icon?.url === 'string' ? info.icon.url : null,
        tokenAddress: implementation?.address ?? null,
        amountUsd: num(focus.value),
      }];
    });
  }, ZERION_STALE);
}
