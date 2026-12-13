import { env } from 'node:process';
import { cacheGet, cacheSet } from './redis';

/**
 * Explorer data for chains GoPlus and Blockscout don't cover (owner, 26 Nov 2026), so PicoSafety can rate their tokens:
 *  - Elysium (99901): Elyscan's token-risk data (elyscan.live) — holder count, top-10 share without the pool and burn
 *    addresses, and whether the source is verified. It is the route Elyscan's own token page uses, not a documented
 *    API, so every field is checked and anything missing stays "unknown" (the score then just has less evidence).
 *  - HyperEVM (999): source verification from Etherscan's multichain API (hyperevmscan), with ETHERSCAN_API_KEY.
 *    Etherscan's holder list is a paid feature, so HyperEVM holder share stays unknown for now.
 * Results are cached for 15 minutes per token; failures for 2 minutes, so a slow explorer can't slow every check.
 */
export type ExplorerEvidence = { verified: boolean | null; top10Rate: number | null; holderCount: number | null; source: string };

const TIMEOUT_MS = 8_000;
const ELYSIUM = 99901;
const HYPEREVM = 999;
const ETHERSCAN_CHAINS = new Set([HYPEREVM]);
const etherscanKey = () => (env.ETHERSCAN_API_KEY ?? (import.meta.env as Record<string, string | undefined>).ETHERSCAN_API_KEY ?? '').trim();

export function explorerEvidenceAvailable(chainId: number) {
  return chainId === ELYSIUM || (ETHERSCAN_CHAINS.has(chainId) && Boolean(etherscanKey()));
}

const finite = (value: unknown) => { const n = Number(value); return value !== null && value !== undefined && value !== '' && Number.isFinite(n) ? n : null; };

async function elyscan(token: string): Promise<ExplorerEvidence | null> {
  const response = await fetch(`https://elyscan.live/api/token-risk/${token}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as { verified?: unknown; holders?: { total?: unknown; top10Pct?: unknown } } | null;
  if (!body || typeof body !== 'object') return null;
  const top10 = finite(body.holders?.top10Pct);
  const total = finite(body.holders?.total);
  return {
    verified: typeof body.verified === 'boolean' ? body.verified : null,
    // Always a fraction (0-1): the score reads values ≤ 1 as fractions.
    top10Rate: top10 !== null && top10 >= 0 && top10 <= 100 ? top10 / 100 : null,
    holderCount: total !== null && total >= 0 ? Math.round(total) : null,
    source: 'Elyscan',
  };
}

async function etherscan(chainId: number, token: string): Promise<ExplorerEvidence | null> {
  const key = etherscanKey();
  if (!key) return null;
  const url = `https://api.etherscan.io/v2/api?chainid=${chainId}&module=contract&action=getsourcecode&address=${token}&apikey=${encodeURIComponent(key)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as { status?: string; result?: Array<{ SourceCode?: string; ABI?: string }> | string } | null;
  if (!body || body.status !== '1' || !Array.isArray(body.result) || !body.result[0]) return null;
  const source = body.result[0].SourceCode ?? '';
  return { verified: source.trim().length > 0, top10Rate: null, holderCount: null, source: 'Etherscan' };
}

/**
 * Wallets in the token's latest transfers, from Etherscan's API (HyperEVM's public RPC rate-limits event searches and
 * Alchemy's free tier caps them at 10 blocks). The caller checks which of them still hold the token.
 */
export async function recentTransferAddresses(chainId: number, token: string): Promise<string[]> {
  const key = etherscanKey();
  if (!key || !ETHERSCAN_CHAINS.has(chainId)) return [];
  const url = `https://api.etherscan.io/v2/api?chainid=${chainId}&module=account&action=tokentx&contractaddress=${token}&page=1&offset=50&sort=desc&apikey=${encodeURIComponent(key)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  if (!response?.ok) return [];
  const body = await response.json().catch(() => null) as { status?: string; result?: Array<{ from?: string; to?: string }> | string } | null;
  if (!body || body.status !== '1' || !Array.isArray(body.result)) return [];
  const seen = new Set<string>();
  for (const row of body.result) for (const value of [row.from, row.to]) if (typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value)) seen.add(value.toLowerCase());
  return [...seen];
}

export async function loadExplorerEvidence(chainId: number, token: string): Promise<ExplorerEvidence | null> {
  if (!explorerEvidenceAvailable(chainId)) return null;
  const cacheKey = `explorer-evidence:${chainId}:${token.toLowerCase()}`;
  const cached = await cacheGet<ExplorerEvidence | { miss: true }>(cacheKey).catch(() => null);
  if (cached) return 'miss' in cached ? null : cached;
  const result = await (chainId === ELYSIUM ? elyscan(token) : etherscan(chainId, token)).catch(() => null);
  await cacheSet(cacheKey, result ?? { miss: true }, result ? 15 * 60 : 2 * 60).catch(() => undefined);
  return result;
}
