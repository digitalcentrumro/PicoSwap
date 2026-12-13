/** DEX Screener chain slug → GeckoTerminal network id (only where they differ or are known to exist). Shared by the
 *  charts (client) and the GeckoTerminal fallbacks (server). */
export const CHART_NETWORKS: Record<string, string> = {
  solana: 'solana', ethereum: 'eth', base: 'base', arbitrum: 'arbitrum', optimism: 'optimism', polygon: 'polygon_pos',
  bsc: 'bsc', avalanche: 'avax', celo: 'celo', linea: 'linea', zksync: 'zksync', scroll: 'scroll', cronos: 'cro',
  sonic: 'sonic', mantle: 'mantle', hyperevm: 'hyperevm', hyperliquid: 'hyperevm', monad: 'monad', ink: 'ink',
  worldchain: 'world-chain', plasma: 'plasma', megaeth: 'megaeth',
  // Robinhood Chain (DEX Screener uses both slugs).
  robinhood: 'robinhood', robinhoodchain: 'robinhood', arc: 'arc', elysium: 'elysium', unichain: 'unichain', abstract: 'abstract',
  berachain: 'berachain', soneium: 'soneium',
};

/** GeckoTerminal network id → the DEX Screener slug used across the app (first slug wins for shared networks). */
export const DEX_SLUG_FOR_NETWORK: Record<string, string> = Object.entries(CHART_NETWORKS)
  .reduce<Record<string, string>>((out, [slug, network]) => { out[network] ??= slug; return out; }, {});

/** GeckoTerminal network for a DEX Screener slug, or null when it has none. */
export const geckoNetwork = (slug: string) => CHART_NETWORKS[slug] ?? null;
