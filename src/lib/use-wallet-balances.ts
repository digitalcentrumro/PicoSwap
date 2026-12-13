import { useQuery } from '@tanstack/react-query';
import { useLiveTokenBalance, useWalletHoldings } from './use-wallet-holdings';
import { NATIVE_TOKEN_ADDRESS, SOLANA_NATIVE_MINT, type WalletToken } from './zerion-chains';

const SOLANA_CHAIN_ID = 792703809;
const BASE_CHAIN_ID = 8453;
const REFRESH_MS = 60_000;
const SOL = { address: SOLANA_NATIVE_MINT, decimals: 9 };
const SOL_USDC = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 };
const BASE_ETH = { address: NATIVE_TOKEN_ADDRESS, decimals: 18 };
const BASE_USDC = { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };
const ARBITRUM_CHAIN_ID = 42161;
const ETHEREUM_CHAIN_ID = 1;
const NATIVE_ETH = { address: NATIVE_TOKEN_ADDRESS, decimals: 18 };
const ARBITRUM_USDC = { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 };
const ETHEREUM_USDC = { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 };
const toAmount = (raw: bigint | undefined, decimals: number) => (raw == null ? null : Number(raw) / 10 ** decimals);

/**
 * One coin across the wallet's chains, with the chain-read (live) amount where we have one. The portfolio data behind
 * `tokens` is cached for minutes server-side, so a deposit used to take minutes to show here while the swap form (which
 * reads the chain) had it at once (owner, 26 Nov). Every network Deposit / Withdraw uses (Solana, Base, Arbitrum,
 * Ethereum; owner, 27 Nov: an Arbitrum deposit still took minutes) is read from the chain; other chains keep the
 * portfolio figure. A chain whose live read hasn't come back yet keeps its portfolio figure meanwhile.
 */
function liveTotal(tokens: WalletToken[], symbol: string, solana: boolean, live: Array<{ chainId: number; amount: number | null }>, price: number | null): WalletBalance {
  const known = live.filter((entry): entry is { chainId: number; amount: number } => entry.amount != null);
  if (!known.length) return total(tokens, symbol, solana);
  const cached = total(tokens.filter((token) => !known.some((entry) => entry.chainId === token.chainId)), symbol, solana);
  const liveAmount = known.reduce((sum, entry) => sum + entry.amount, 0);
  const liveUsd = symbol === 'USDC' ? liveAmount : price != null ? liveAmount * price : null;
  const amount = cached.amount + liveAmount;
  return { symbol, amount, usd: cached.usd != null && liveUsd != null ? cached.usd + liveUsd : amount === 0 ? 0 : null };
}

export type WalletBalanceKind = 'solana' | 'evm' | 'bitcoin';
export type WalletBalance = { symbol: string; amount: number; usd: number | null };
/** `chainId`: the chain whose icon stands for the wallet (Solana, Ethereum for EVM, Bitcoin). */
export type WalletBalances = { kind: WalletBalanceKind; label: string; chainId: number; address: string; items: WalletBalance[]; usd: number | null; loading: boolean };

/** Adds up one coin across the wallet's chains (ETH on Ethereum, Base, Arbitrum…; USDC on every chain). */
function total(tokens: WalletToken[], symbol: string, solana: boolean): WalletBalance {
  const rows = tokens.filter((token) => token.symbol.toUpperCase() === symbol && (token.chainId === SOLANA_CHAIN_ID) === solana);
  const amount = rows.reduce((sum, token) => sum + (token.quantity || 0), 0);
  const priced = rows.filter((token) => token.valueUsd != null);
  return { symbol, amount, usd: priced.length ? priced.reduce((sum, token) => sum + (token.valueUsd ?? 0), 0) : amount === 0 ? 0 : null };
}
const sumUsd = (items: WalletBalance[]) => (items.every((item) => item.usd != null) ? items.reduce((sum, item) => sum + (item.usd ?? 0), 0) : null);

/**
 * The key balances of each connected wallet: SOL and USDC (Solana), ETH and USDC across EVM chains, BTC (Bitcoin).
 * Not the whole portfolio. Refreshed every minute (balances are cached for a few minutes server-side, BTC for 30 s).
 */
export function useWalletBalances({ solana, evm, bitcoin }: { solana?: string | null; evm?: string | null; bitcoin?: string | null }): WalletBalances[] {
  const sol = useWalletHoldings([solana], { refetchInterval: REFRESH_MS });
  const eth = useWalletHoldings([evm], { refetchInterval: REFRESH_MS });
  const btc = useQuery({
    queryKey: ['picoswap', 'btc-balance', bitcoin],
    queryFn: async () => {
      const response = await fetch(`/api/btc-balance?address=${encodeURIComponent(bitcoin!)}`);
      const body = await response.json().catch(() => ({})) as { btc?: number; error?: string };
      if (!response.ok || typeof body.btc !== 'number') throw new Error(body.error || 'Bitcoin balance unavailable.');
      return body.btc;
    },
    enabled: Boolean(bitcoin), staleTime: 30_000, refetchInterval: REFRESH_MS, retry: 1,
  });
  // BTC, SOL and ETH in dollars: the live prices the header tape already loads.
  const markets = useQuery<Record<string, { px: number }>>({
    queryKey: ['picoswap', 'deck-markets'],
    queryFn: () => fetch('/api/landing?kind=markets').then((response) => (response.ok ? response.json() : {})),
    enabled: Boolean(bitcoin || solana || evm), staleTime: 20_000, refetchInterval: 30_000,
  });
  // Read from the chain (refreshed every minute, when the tab comes back into view, and right after a swap).
  const liveSol = useLiveTokenBalance(SOLANA_CHAIN_ID, solana ? SOL : null, solana);
  const liveSolUsdc = useLiveTokenBalance(SOLANA_CHAIN_ID, solana ? SOL_USDC : null, solana);
  const liveBaseEth = useLiveTokenBalance(BASE_CHAIN_ID, evm ? BASE_ETH : null, evm);
  const liveBaseUsdc = useLiveTokenBalance(BASE_CHAIN_ID, evm ? BASE_USDC : null, evm);
  const liveArbEth = useLiveTokenBalance(ARBITRUM_CHAIN_ID, evm ? NATIVE_ETH : null, evm);
  const liveArbUsdc = useLiveTokenBalance(ARBITRUM_CHAIN_ID, evm ? ARBITRUM_USDC : null, evm);
  const liveMainEth = useLiveTokenBalance(ETHEREUM_CHAIN_ID, evm ? NATIVE_ETH : null, evm);
  const liveMainUsdc = useLiveTokenBalance(ETHEREUM_CHAIN_ID, evm ? ETHEREUM_USDC : null, evm);
  const solPx = markets.data?.SOL?.px ?? null;
  const ethPx = markets.data?.ETH?.px ?? null;

  const out: WalletBalances[] = [];
  if (solana) {
    const items = [
      liveTotal(sol.tokens, 'SOL', true, [{ chainId: SOLANA_CHAIN_ID, amount: toAmount(liveSol.data, SOL.decimals) }], solPx),
      liveTotal(sol.tokens, 'USDC', true, [{ chainId: SOLANA_CHAIN_ID, amount: toAmount(liveSolUsdc.data, SOL_USDC.decimals) }], 1),
    ];
    out.push({ kind: 'solana', label: 'Solana', chainId: SOLANA_CHAIN_ID, address: solana, items, usd: sumUsd(items), loading: sol.loading && liveSol.data == null });
  }
  if (evm) {
    const items = [
      liveTotal(eth.tokens, 'ETH', false, [
        { chainId: BASE_CHAIN_ID, amount: toAmount(liveBaseEth.data, BASE_ETH.decimals) },
        { chainId: ARBITRUM_CHAIN_ID, amount: toAmount(liveArbEth.data, 18) },
        { chainId: ETHEREUM_CHAIN_ID, amount: toAmount(liveMainEth.data, 18) },
      ], ethPx),
      liveTotal(eth.tokens, 'USDC', false, [
        { chainId: BASE_CHAIN_ID, amount: toAmount(liveBaseUsdc.data, BASE_USDC.decimals) },
        { chainId: ARBITRUM_CHAIN_ID, amount: toAmount(liveArbUsdc.data, 6) },
        { chainId: ETHEREUM_CHAIN_ID, amount: toAmount(liveMainUsdc.data, 6) },
      ], 1),
    ];
    out.push({ kind: 'evm', label: 'EVM', chainId: 1, address: evm, items, usd: sumUsd(items), loading: eth.loading && liveBaseEth.data == null });
  }
  if (bitcoin) {
    const amount = btc.data ?? 0;
    const px = markets.data?.BTC?.px;
    const items = [{ symbol: 'BTC', amount, usd: btc.data != null && px ? amount * px : null }];
    out.push({ kind: 'bitcoin', label: 'Bitcoin', chainId: 8253038, address: bitcoin, items, usd: items[0].usd, loading: btc.isPending });
  }
  return out;
}

/** The formatter for one coin, for numbers that animate (the digits stay steady while they roll). */
export function balanceFormat(symbol: string) {
  return (amount: number) => {
    if (amount === 0) return '0';
    const digits = symbol === 'USDC' ? 2 : symbol === 'BTC' ? (amount >= 1 ? 4 : 6) : amount >= 100 ? 2 : 4;
    return amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  };
}
export function formatUsd(value: number | null) {
  if (value == null) return '';
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: value >= 1000 ? 0 : 2 });
}
