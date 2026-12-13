import { env } from 'node:process';
import { PublicKey } from '@solana/web3.js';

/**
 * On-chain evidence for Solana tokens that the security provider often leaves out:
 * top-10 holder share (excluding pools and other program-held accounts) and the share of
 * PumpSwap LP tokens that has been burned. Every read is best effort; a failure returns null.
 */

const PUBLIC_MAINNET_RPC_URL = 'https://api.mainnet.solana.com';
const ALCHEMY_KEY = (env.ALCHEMY_API_KEY || import.meta.env.ALCHEMY_API_KEY || '').trim();
const PRIMARY_RPC_URL = (env.ALCHEMY_SOLANA_RPC_URL || import.meta.env.ALCHEMY_SOLANA_RPC_URL || '').trim()
  || (ALCHEMY_KEY ? `https://solana-mainnet.g.alchemy.com/v2/${ALCHEMY_KEY}` : PUBLIC_MAINNET_RPC_URL);
const FALLBACK_RPC_URL = (env.SOLANA_RPC_FALLBACK_URL || import.meta.env.SOLANA_RPC_FALLBACK_URL || '').trim() || PUBLIC_MAINNET_RPC_URL;
const RPC_TIMEOUT_MS = 6_000;

// Pools that issue LP tokens. Offsets were checked against live pools (token mint at the expected slot,
// LP mint authority = the DEX's pool authority). `issued` is the pool's own record of LP minted.
const LP_TOKEN_POOLS: Record<string, { venue: string; lpMintOffset: number; issuedOffset: number }> = {
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { venue: 'PumpSwap', lpMintOffset: 8 + 1 + 2 + 32 * 3, issuedOffset: 8 + 1 + 2 + 32 * 6 },
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': { venue: 'Raydium AMM', lpMintOffset: 464, issuedOffset: 720 },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { venue: 'Raydium CPMM', lpMintOffset: 8 + 32 * 4, issuedOffset: 8 + 32 * 10 + 5 },
};
// Launchpad bonding curves: liquidity sits inside the launchpad program until graduation; the creator cannot withdraw it.
const BONDING_CURVES: Record<string, string> = {
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'pump.fun bonding curve',
};
// Liquidity held as positions (no LP token), so a burn or lock cannot be read the same way.
const POSITION_POOLS: Record<string, string> = {
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium CLMM',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca Whirlpool',
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora DLMM',
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: 'Meteora DAMM v2',
};

export type LiquidityLockEvidence =
  | { kind: 'burned'; venue: string; burnedPercent: number }
  | { kind: 'bonding-curve'; venue: string }
  | { kind: 'positions'; venue: string };

export type SolanaPool = { dexId: string; pairAddress: string; liquidityUsd: number | null };
export type SolanaEvidence = {
  topTenPercent: number | null;
  liquidity: LiquidityLockEvidence | null;
};

async function rpcAt<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`RPC ${method} returned ${response.status}`);
  const body = await response.json() as { result?: T; error?: unknown };
  if (body.error || body.result === undefined) throw new Error(`RPC ${method} failed`);
  return body.result;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  try {
    return await rpcAt<T>(PRIMARY_RPC_URL, method, params);
  } catch (error) {
    if (FALLBACK_RPC_URL === PRIMARY_RPC_URL) throw error;
    return rpcAt<T>(FALLBACK_RPC_URL, method, params);
  }
}

type TokenAmount = { amount: string; decimals: number };

/** Top-10 wallet share of total supply. Pools, bonding curves, vaults and lockers are program-derived (off-curve) owners and are excluded. */
async function topTenHolderPercent(mint: string): Promise<number | null> {
  const [supply, largest] = await Promise.all([
    rpc<{ value: TokenAmount }>('getTokenSupply', [mint]),
    rpc<{ value: Array<{ address: string; amount: string }> }>('getTokenLargestAccounts', [mint]),
  ]);
  const total = BigInt(supply.value.amount);
  if (total <= 0n || !largest.value.length) return null;
  const accounts = await rpc<{ value: Array<{ data?: { parsed?: { info?: { owner?: string } } } } | null> }>(
    'getMultipleAccounts', [largest.value.map((account) => account.address), { encoding: 'jsonParsed' }],
  );
  const byOwner = new Map<string, bigint>();
  largest.value.forEach((account, index) => {
    const owner = accounts.value[index]?.data?.parsed?.info?.owner;
    if (!owner) return;
    let onCurve = false;
    try { onCurve = PublicKey.isOnCurve(new PublicKey(owner).toBytes()); } catch { return; }
    if (!onCurve) return;
    byOwner.set(owner, (byOwner.get(owner) ?? 0n) + BigInt(account.amount));
  });
  const topTen = [...byOwner.values()].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0)).slice(0, 10);
  const held = topTen.reduce((sum, value) => sum + value, 0n);
  return Number((held * 10_000n) / total) / 100;
}

function base58(bytes: Uint8Array) {
  return new PublicKey(bytes).toBase58();
}

/** How the main pool's liquidity is held, and for LP-token pools the share of LP that has been burned. */
async function liquidityLock(pool: string): Promise<LiquidityLockEvidence | null> {
  const info = await rpc<{ value: { owner: string; data: [string, string] } | null }>('getAccountInfo', [pool, { encoding: 'base64' }]);
  if (!info.value) return null;
  const owner = info.value.owner;
  if (BONDING_CURVES[owner]) return { kind: 'bonding-curve', venue: BONDING_CURVES[owner] };
  if (POSITION_POOLS[owner]) return { kind: 'positions', venue: POSITION_POOLS[owner] };
  const layout = LP_TOKEN_POOLS[owner];
  if (!layout) return null;
  const data = Buffer.from(info.value.data[0], 'base64');
  if (data.length < Math.max(layout.lpMintOffset + 32, layout.issuedOffset + 8)) return null;
  const lpMint = base58(data.subarray(layout.lpMintOffset, layout.lpMintOffset + 32));
  const issued = data.readBigUInt64LE(layout.issuedOffset);
  if (issued <= 0n) return null;
  const supply = await rpc<{ value: TokenAmount }>('getTokenSupply', [lpMint]);
  const outstanding = BigInt(supply.value.amount);
  // More LP outstanding than the pool says it issued means the read is not trustworthy: report nothing.
  if (outstanding > issued) return null;
  return { kind: 'burned', venue: layout.venue, burnedPercent: Number(((issued - outstanding) * 10_000n) / issued) / 100 };
}

export async function loadSolanaEvidence(mint: string, pools: SolanaPool[]): Promise<SolanaEvidence> {
  const mainPool = [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
  const [topTenPercent, liquidity] = await Promise.all([
    topTenHolderPercent(mint).catch(() => null),
    mainPool ? liquidityLock(mainPool.pairAddress).catch(() => null) : Promise.resolve(null),
  ]);
  return { topTenPercent, liquidity };
}
