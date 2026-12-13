/**
 * One candle cache for every DEX token chart in the app (Launches, Swap, Limit & DCA, the trade header stats).
 * A chart loaded on one page is shown instantly on the next: same token + interval = same rows, no second request.
 * It also remembers each token's pool, so later requests skip the server's pool lookup (the slow part) and the chart
 * can follow the live price.
 *
 * Rows are GeckoTerminal OHLCV: [unix seconds, open, high, low, close, volume], oldest first.
 */
export type CandleRow = number[];

/** Rows newer than this are served straight from memory. */
const FRESH_MS = 3 * 60_000;
const pools = new Map<string, string>();
const rows = new Map<string, { at: number; rows: CandleRow[] }>();
const inFlight = new Map<string, Promise<CandleRow[]>>();

/** EVM addresses come in mixed checksum case from different sources; Solana's base58 is case-sensitive. */
const norm = (address: string) => (address.startsWith('0x') ? address.toLowerCase() : address);
const tokenKey = (network: string, address: string) => `${network}:${norm(address)}`;

export function rememberPool(network: string, token: string | undefined, pool: string | undefined | null) {
  if (token && pool) pools.set(tokenKey(network, token), pool);
}

export function knownPool(network: string, token: string | undefined) {
  return token ? pools.get(tokenKey(network, token)) : undefined;
}

export async function tokenCandles({ network, chain, token, pool, interval, maxAgeMs = FRESH_MS }: {
  /** GeckoTerminal network id; `chain` is the DEX Screener slug the server uses to find a pool fast. */
  network: string; chain?: string; token?: string; pool?: string; interval: string; maxAgeMs?: number;
}): Promise<CandleRow[]> {
  const id = token || pool;
  if (!id) return [];
  const key = `${tokenKey(network, id)}:${interval}`;
  const hit = rows.get(key);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.rows;
  const running = inFlight.get(key);
  if (running) return running;
  const usePool = pool || knownPool(network, token);
  const request = (async () => {
    const query = new URLSearchParams({ network, interval });
    if (chain) query.set('chain', chain);
    if (usePool) query.set('pool', usePool);
    if (token) query.set('token', token);
    const response = await fetch(`/api/token-candles?${query}`);
    if (!response.ok) {
      if (hit) return hit.rows; // busy upstream: an older chart beats none
      throw new Error(`Chart data ${response.status}`);
    }
    const body = await response.json() as { candles?: CandleRow[]; pool?: string | null; stale?: boolean };
    const list = Array.isArray(body.candles) ? body.candles : [];
    rememberPool(network, token, body.pool ?? usePool);
    // The server answered from an older copy while it refreshes: keep it for 20 s, then ask again.
    if (list.length) rows.set(key, { at: body.stale ? Date.now() - FRESH_MS + 20_000 : Date.now(), rows: list });
    return list;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}
