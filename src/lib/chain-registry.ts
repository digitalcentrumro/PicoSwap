import type { Chain } from 'viem';
import { defineChain } from 'viem';
import {
  arbitrum, avalanche, arc, base, bsc, celo, cronos, hyperEvm, ink, linea, mainnet, mantle, megaeth,
  monad, optimism, plasma, polygon, robinhood, scroll, sonic, worldchain, zksync,
  abstract, berachain, soneium, unichain,
} from 'viem/chains';
import RELAY_CHAIN_DATA from './relay-chains.generated.json';

export const RELAY_SOLANA_CHAIN_ID = 792703809;
export const RELAY_BITCOIN_CHAIN_ID = 8253038;
/** Hyperliquid core as a Relay destination. Swap-to only (paste a receiving address), never a source chain. */
export const RELAY_HYPERLIQUID_CHAIN_ID = 1337;
/** Destination-only chains: swap to them from any supported chain by pasting a receiving address. No wallet
 *  connection for these yet (Tron, TON, XRP). */
export const RELAY_TRON_CHAIN_ID = 728126428;
export const RELAY_TON_CHAIN_ID = 224235520;
export const RELAY_XRP_CHAIN_ID = 537724;
/**
 * Every network Relay has switched on (scripts/sync-relay-chains.mjs, run before each build and dev start). Owner, 4 Dec
 * 2026: PicoSwap supports all of them. The swap picker still reads Relay's live list, so a network Relay switches off
 * disappears at once; this file gives the wallet layer what it needs before the page starts.
 */
type RelayChainToken = { address: string; symbol: string; name: string; decimals: number; logo: string | null };
export type RelayChainData = {
  id: number; name: string; displayName: string; vmType: string; rpc: string | null; explorer: string | null; explorerName: string | null;
  currency: { symbol: string; name: string; decimals: number } | null; multicall3: string | null; depositAddress: boolean;
  stable: RelayChainToken | null;
  /** Only for networks whose gas coin is a dollar: their verified (W)ETH, the default Sell. */
  eth: RelayChainToken | null;
  dexScreenerSlug: string | null;
};
export const RELAY_CHAINS = (RELAY_CHAIN_DATA as { chains: RelayChainData[] }).chains;
export const RELAY_CHAIN_BY_ID = new Map(RELAY_CHAINS.map((chain) => [chain.id, chain]));
/** Wallets connect on EVM, Solana and Bitcoin. Every other Relay network (Hyperliquid, Tron, TON, XRP, Lighter,
 *  Eclipse…) is send-to only: the user pastes a receiving address. */
const WALLET_VM_TYPES = new Set(['evm']);
export const DESTINATION_ONLY_CHAIN_IDS = new Set([
  RELAY_HYPERLIQUID_CHAIN_ID, RELAY_TRON_CHAIN_ID, RELAY_TON_CHAIN_ID, RELAY_XRP_CHAIN_ID,
  ...RELAY_CHAINS.filter((chain) => !WALLET_VM_TYPES.has(chain.vmType) && chain.id !== RELAY_SOLANA_CHAIN_ID && chain.id !== RELAY_BITCOIN_CHAIN_ID).map((chain) => chain.id),
]);


type EvmChainConfig = {
  chain: Chain;
  label: string;
  /** Alchemy's network name; '' when Alchemy doesn't serve the network (reads use its public RPC). */
  alchemyNetwork: string;
  fallbackRpcUrl: string;
  dexScreenerSlugs: readonly string[];
};

/**
 * EVM chains with hand-checked Alchemy and DEX Screener settings. Every other EVM network Relay supports is added
 * below from RELAY_CHAINS (public RPC, Relay's explorer and gas coin). Swap, history, RPC and explorer links derive
 * from EVM_CHAIN_CONFIGS.
 */
const CURATED_EVM_CHAIN_CONFIGS: readonly EvmChainConfig[] = [
  {
    chain: mainnet,
    label: 'Ethereum',
    alchemyNetwork: 'eth-mainnet',
    fallbackRpcUrl: 'https://ethereum-rpc.publicnode.com',
    dexScreenerSlugs: ['ethereum'],
  },
  {
    chain: base,
    label: 'Base',
    alchemyNetwork: 'base-mainnet',
    fallbackRpcUrl: 'https://mainnet.base.org',
    dexScreenerSlugs: ['base'],
  },
  {
    chain: arbitrum,
    label: 'Arbitrum',
    alchemyNetwork: 'arb-mainnet',
    fallbackRpcUrl: 'https://arbitrum-one-rpc.publicnode.com',
    dexScreenerSlugs: ['arbitrum'],
  },
  {
    chain: optimism,
    label: 'Optimism',
    alchemyNetwork: 'opt-mainnet',
    fallbackRpcUrl: 'https://mainnet.optimism.io',
    dexScreenerSlugs: ['optimism'],
  },
  {
    chain: polygon,
    label: 'Polygon',
    alchemyNetwork: 'polygon-mainnet',
    fallbackRpcUrl: 'https://polygon-bor-rpc.publicnode.com',
    dexScreenerSlugs: ['polygon'],
  },
  {
    chain: robinhood,
    label: 'Robinhood Chain',
    alchemyNetwork: 'robinhood-mainnet',
    fallbackRpcUrl: 'https://rpc.mainnet.chain.robinhood.com',
    dexScreenerSlugs: ['robinhood', 'robinhoodchain'],
  },
  {
    chain: hyperEvm,
    label: 'Hyperliquid',
    alchemyNetwork: 'hyperliquid-mainnet',
    fallbackRpcUrl: 'https://rpc.hyperliquid.xyz/evm',
    // 'hyperevm' first: it lists HyperEVM contracts; 'hyperliquid' is HyperCore spot.
    dexScreenerSlugs: ['hyperevm', 'hyperliquid'],
  },
  {
    chain: monad,
    label: 'Monad',
    alchemyNetwork: 'monad-mainnet',
    fallbackRpcUrl: 'https://rpc.monad.xyz',
    dexScreenerSlugs: ['monad'],
  },
  {
    chain: bsc,
    label: 'BNB Chain',
    alchemyNetwork: 'bnb-mainnet',
    fallbackRpcUrl: bsc.rpcUrls.default.http[0],
    dexScreenerSlugs: ['bsc'],
  },
  {
    chain: avalanche,
    label: 'Avalanche',
    alchemyNetwork: 'avax-mainnet',
    fallbackRpcUrl: avalanche.rpcUrls.default.http[0],
    dexScreenerSlugs: ['avalanche'],
  },
  {
    chain: arc,
    label: 'Arc',
    alchemyNetwork: 'arc-mainnet',
    fallbackRpcUrl: arc.rpcUrls.default.http[0],
    dexScreenerSlugs: ['arc'],
  },
  {
    chain: celo,
    label: 'Celo',
    alchemyNetwork: 'celo-mainnet',
    fallbackRpcUrl: celo.rpcUrls.default.http[0],
    dexScreenerSlugs: ['celo'],
  },
  {
    chain: ink,
    label: 'Ink',
    alchemyNetwork: 'ink-mainnet',
    fallbackRpcUrl: ink.rpcUrls.default.http[0],
    dexScreenerSlugs: ['ink'],
  },
  {
    chain: worldchain,
    label: 'World Chain',
    alchemyNetwork: 'worldchain-mainnet',
    fallbackRpcUrl: worldchain.rpcUrls.default.http[0],
    dexScreenerSlugs: ['worldchain'],
  },
  {
    chain: linea,
    label: 'Linea',
    alchemyNetwork: 'linea-mainnet',
    fallbackRpcUrl: linea.rpcUrls.default.http[0],
    dexScreenerSlugs: ['linea'],
  },
  {
    chain: zksync,
    label: 'zkSync Era',
    alchemyNetwork: 'zksync-mainnet',
    fallbackRpcUrl: zksync.rpcUrls.default.http[0],
    dexScreenerSlugs: ['zksync'],
  },
  {
    chain: scroll,
    label: 'Scroll',
    alchemyNetwork: 'scroll-mainnet',
    fallbackRpcUrl: scroll.rpcUrls.default.http[0],
    dexScreenerSlugs: ['scroll'],
  },
  {
    chain: cronos,
    label: 'Cronos',
    alchemyNetwork: 'cronos-mainnet',
    fallbackRpcUrl: cronos.rpcUrls.default.http[0],
    dexScreenerSlugs: ['cronos'],
  },
  {
    chain: sonic,
    label: 'Sonic',
    alchemyNetwork: 'sonic-mainnet',
    fallbackRpcUrl: sonic.rpcUrls.default.http[0],
    dexScreenerSlugs: ['sonic'],
  },
  {
    chain: megaeth,
    label: 'MegaETH',
    alchemyNetwork: 'megaeth-mainnet',
    fallbackRpcUrl: megaeth.rpcUrls.default.http[0],
    dexScreenerSlugs: ['megaeth'],
  },
  {
    chain: mantle,
    label: 'Mantle',
    alchemyNetwork: 'mantle-mainnet',
    fallbackRpcUrl: mantle.rpcUrls.default.http[0],
    dexScreenerSlugs: ['mantle'],
  },
  {
    chain: plasma,
    label: 'Plasma',
    alchemyNetwork: 'plasma-mainnet',
    fallbackRpcUrl: plasma.rpcUrls.default.http[0],
    dexScreenerSlugs: ['plasma'],
  },
  {
    chain: unichain,
    label: 'Unichain',
    alchemyNetwork: 'unichain-mainnet',
    fallbackRpcUrl: unichain.rpcUrls.default.http[0],
    dexScreenerSlugs: ['unichain'],
  },
  {
    chain: abstract,
    label: 'Abstract',
    alchemyNetwork: 'abstract-mainnet',
    fallbackRpcUrl: abstract.rpcUrls.default.http[0],
    dexScreenerSlugs: ['abstract'],
  },
  {
    chain: berachain,
    label: 'Berachain',
    alchemyNetwork: 'berachain-mainnet',
    fallbackRpcUrl: berachain.rpcUrls.default.http[0],
    dexScreenerSlugs: ['berachain'],
  },
  {
    chain: soneium,
    label: 'Soneium',
    alchemyNetwork: 'soneium-mainnet',
    fallbackRpcUrl: soneium.rpcUrls.default.http[0],
    dexScreenerSlugs: ['soneium'],
  },
  {
    chain: defineChain({
      id: 99901,
      name: 'Elysium',
      nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
      rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } },
      blockExplorers: { default: { name: 'Elyscan', url: 'https://elyscan.live' } },
    }),
    label: 'Elysium',
    alchemyNetwork: 'elysium-mainnet',
    fallbackRpcUrl: 'https://rpc.elysium.kinetiq.xyz',
    dexScreenerSlugs: ['elysium'],
  },
];

const curatedIds = new Set(CURATED_EVM_CHAIN_CONFIGS.map(({ chain }) => chain.id));
const relayEvmConfigs: EvmChainConfig[] = RELAY_CHAINS
  .filter((data) => data.vmType === 'evm' && data.rpc && data.currency && !curatedIds.has(data.id))
  .map((data) => ({
    chain: defineChain({
      id: data.id,
      name: data.displayName,
      nativeCurrency: data.currency!,
      rpcUrls: { default: { http: [data.rpc!] } },
      ...(data.explorer ? { blockExplorers: { default: { name: data.explorerName || 'Explorer', url: data.explorer } } } : {}),
      ...(data.multicall3 ? { contracts: { multicall3: { address: data.multicall3 as `0x${string}` } } } : {}),
    }),
    label: data.displayName,
    alchemyNetwork: '',
    fallbackRpcUrl: data.rpc!,
    dexScreenerSlugs: data.dexScreenerSlug ? [data.dexScreenerSlug] : [],
  }));

export const EVM_CHAIN_CONFIGS: readonly EvmChainConfig[] = [...CURATED_EVM_CHAIN_CONFIGS, ...relayEvmConfigs];

export const APP_EVM_CHAINS = EVM_CHAIN_CONFIGS.map(({ chain }) => chain) as [Chain, ...Chain[]];
export const APP_MARKET_CHAIN_IDS = new Set([RELAY_SOLANA_CHAIN_ID, ...EVM_CHAIN_CONFIGS.map(({ chain }) => chain.id)]);
export const APP_CHAIN_IDS = new Set([...APP_MARKET_CHAIN_IDS, RELAY_BITCOIN_CHAIN_ID]);
export const EVM_CHAIN_CONFIG_BY_ID = new Map(EVM_CHAIN_CONFIGS.map((config) => [config.chain.id, config]));

export const DEXSCREENER_CHAIN_SLUG_TO_ID = new Map<string, number>([
  ['solana', RELAY_SOLANA_CHAIN_ID],
  ...EVM_CHAIN_CONFIGS.flatMap(({ chain, dexScreenerSlugs }) => dexScreenerSlugs.map((slug) => [slug, chain.id] as [string, number])),
]);

export function getAppChainLabel(chainId?: number) {
  if (chainId === RELAY_SOLANA_CHAIN_ID) return 'Solana';
  if (chainId === RELAY_BITCOIN_CHAIN_ID) return 'Bitcoin';
  // Destination-only chains (no EVM config of their own).
  if (chainId === RELAY_HYPERLIQUID_CHAIN_ID) return 'Hyperliquid';
  if (chainId === RELAY_TRON_CHAIN_ID) return 'Tron';
  if (chainId === RELAY_TON_CHAIN_ID) return 'TON';
  if (chainId === RELAY_XRP_CHAIN_ID) return 'XRP Ledger';
  return EVM_CHAIN_CONFIG_BY_ID.get(chainId || 0)?.label || RELAY_CHAIN_BY_ID.get(chainId || 0)?.displayName || 'EVM';
}

/** Format provider names and DEX slugs before they become visible UI labels/tooltips. */
export function formatChainDisplayName(value?: string) {
  const name = value?.trim();
  if (!name) return 'Chain';
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .split(/\s+/)
    .map((word) => `${word.charAt(0).toLocaleUpperCase()}${word.slice(1)}`)
    .join(' ');
}

export function getTransactionExplorerUrl(chainId: number | undefined, signature: string) {
  if (!chainId || chainId === RELAY_SOLANA_CHAIN_ID) {
    return `https://solscan.io/tx/${signature}`;
  }
  const base = EVM_CHAIN_CONFIG_BY_ID.get(chainId)?.chain.blockExplorers?.default.url || 'https://etherscan.io';
  return `${base.replace(/\/$/, '')}/tx/${signature}`;
}
