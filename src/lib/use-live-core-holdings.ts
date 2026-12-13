import { useQuery } from '@tanstack/react-query';
import { useLiveTokenBalance } from './use-wallet-holdings';
import { SOLANA_NATIVE_MINT, NATIVE_TOKEN_ADDRESS } from './zerion-chains';

/**
 * Your main coins read live from the chain (owner, 27 Nov: Portfolio showed a minutes-old picture while the sidebar,
 * which reads the chain, already had the new USDC). SOL and USDC on Solana, ETH and USDC on Base: where deposits,
 * withdrawals and most swaps land. Portfolio lays these over its cached holdings, so it agrees with the sidebar.
 */
export type LiveCoin = { chain: 'Solana' | 'Base'; symbol: 'SOL' | 'USDC' | 'ETH'; name: string; address: string | null; quantity: number | null; priceUsd: number | null };

const SOLANA = 792703809;
const BASE = 8453;
const SOL = { address: SOLANA_NATIVE_MINT, decimals: 9 };
const SOL_USDC = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 };
const BASE_ETH = { address: NATIVE_TOKEN_ADDRESS, decimals: 18 };
const BASE_USDC = { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };
const amount = (raw: bigint | undefined, decimals: number) => (raw == null ? null : Number(raw) / 10 ** decimals);

export function useLiveCoreHoldings({ solana, evm }: { solana?: string | null; evm?: string | null }): LiveCoin[] {
  const markets = useQuery<Record<string, { px: number }>>({
    queryKey: ['picoswap', 'deck-markets'],
    queryFn: () => fetch('/api/landing?kind=markets').then((response) => (response.ok ? response.json() : {})),
    enabled: Boolean(solana || evm), staleTime: 20_000, refetchInterval: 30_000,
  });
  const sol = useLiveTokenBalance(SOLANA, solana ? SOL : null, solana);
  const solUsdc = useLiveTokenBalance(SOLANA, solana ? SOL_USDC : null, solana);
  const eth = useLiveTokenBalance(BASE, evm ? BASE_ETH : null, evm);
  const baseUsdc = useLiveTokenBalance(BASE, evm ? BASE_USDC : null, evm);
  const out: LiveCoin[] = [];
  if (solana) {
    out.push({ chain: 'Solana', symbol: 'SOL', name: 'Solana', address: null, quantity: amount(sol.data, SOL.decimals), priceUsd: markets.data?.SOL?.px ?? null });
    out.push({ chain: 'Solana', symbol: 'USDC', name: 'USD Coin', address: SOL_USDC.address, quantity: amount(solUsdc.data, SOL_USDC.decimals), priceUsd: 1 });
  }
  if (evm) {
    out.push({ chain: 'Base', symbol: 'ETH', name: 'Ethereum', address: null, quantity: amount(eth.data, BASE_ETH.decimals), priceUsd: markets.data?.ETH?.px ?? null });
    out.push({ chain: 'Base', symbol: 'USDC', name: 'USD Coin', address: BASE_USDC.address, quantity: amount(baseUsdc.data, BASE_USDC.decimals), priceUsd: 1 });
  }
  return out;
}
