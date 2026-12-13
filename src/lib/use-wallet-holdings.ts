import { useQueries, useQuery } from '@tanstack/react-query';
import { erc20Abi } from 'viem';
import { usePublicClient } from 'wagmi';
import { dedupeWalletTokens, SOLANA_NATIVE_MINT, type WalletToken } from './zerion-chains';

const SOLANA_CHAIN_ID = 792703809;

async function fetchHoldings(address: string): Promise<WalletToken[]> {
  const response = await fetch(`/api/holdings?address=${encodeURIComponent(address)}`);
  if (!response.ok) return [];
  const data = await response.json() as { holdings?: WalletToken[] };
  return Array.isArray(data.holdings) ? data.holdings : [];
}

/**
 * Token balances of the connected wallets (cached server-side for 5 minutes), most valuable first. Used for
 * "Your tokens" in pickers and the "Your position" box on Launches. Not exact to the second: amounts in forms use
 * useLiveTokenBalance instead.
 */
export function useWalletHoldings(addresses: Array<string | null | undefined>, options: { refetchInterval?: number } = {}) {
  const list = [...new Set(addresses.filter((value): value is string => Boolean(value)))];
  const results = useQueries({
    queries: list.map((address) => ({ queryKey: ['picoswap', 'holdings', address], queryFn: () => fetchHoldings(address), staleTime: 60_000, retry: 1, refetchInterval: options.refetchInterval })),
  });
  const tokens = dedupeWalletTokens(results.flatMap((result) => result.data ?? [])).sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
  return { tokens, loading: results.some((result) => result.isPending && result.fetchStatus !== 'idle') };
}

async function solanaRpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch('/api/solana-rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }) });
  const body = await response.json().catch(() => ({})) as { result?: T; error?: { message?: string } };
  if (!response.ok || body.error) throw new Error(body.error?.message || 'Solana balance unavailable.');
  return body.result as T;
}

/** Decimals of a Solana SPL mint, read from its mint account (for tokens Relay's list doesn't know yet). */
export async function solanaMintDecimals(mint: string): Promise<number | null> {
  try {
    const result = await solanaRpc<{ value: { data?: { parsed?: { info?: { decimals?: number } } } } | null }>('getAccountInfo', [mint]);
    const decimals = result.value?.data?.parsed?.info?.decimals;
    return Number.isInteger(decimals) ? decimals! : null;
  } catch { return null; }
}

/** Exact balance (raw units) of one token for one wallet, read from the chain. Refreshes every 60 seconds while the
 *  tab is visible (and right after a swap, when callers invalidate it), to keep shared RPC capacity for everyone. */
export function useLiveTokenBalance(chainId: number, token: { address: string; decimals: number } | null, owner: string | null | undefined) {
  const publicClient = usePublicClient({ chainId: chainId === SOLANA_CHAIN_ID ? undefined : chainId });
  return useQuery({
    queryKey: ['picoswap', 'live-balance', chainId, token?.address, owner],
    enabled: Boolean(token && owner && (chainId === SOLANA_CHAIN_ID || publicClient)),
    staleTime: 20_000,
    refetchInterval: 60_000,
    queryFn: async (): Promise<bigint> => {
      if (!token || !owner) return 0n;
      if (chainId === SOLANA_CHAIN_ID) {
        if (token.address === SOLANA_NATIVE_MINT) {
          // "confirmed", not the default "finalized" (about 13 s later): a deposit shows as soon as it lands (owner, 27 Nov).
          const result = await solanaRpc<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]);
          return BigInt(result.value ?? 0);
        }
        const result = await solanaRpc<{ value: Array<{ account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }> }>('getTokenAccountsByOwner', [owner, { mint: token.address }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
        return (result.value ?? []).reduce((sum, row) => sum + BigInt(row.account.data.parsed.info.tokenAmount.amount || '0'), 0n);
      }
      if (!publicClient) return 0n;
      if (/^0x0{40}$/i.test(token.address) || /^0xe{40}$/i.test(token.address)) return publicClient.getBalance({ address: owner as `0x${string}` });
      return publicClient.readContract({ address: token.address as `0x${string}`, abi: erc20Abi, functionName: 'balanceOf', args: [owner as `0x${string}`] });
    },
  });
}
