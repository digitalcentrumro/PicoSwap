/** Zerion chain ids → Relay chain ids (for "Trade" buttons on portfolio and tracker rows). */
export const ZERION_TO_RELAY_CHAIN: Record<string, number> = {
  ethereum: 1, base: 8453, arbitrum: 42161, optimism: 10, polygon: 137, 'binance-smart-chain': 56, bsc: 56,
  avalanche: 43114, linea: 59144, 'zksync-era': 324, scroll: 534352, solana: 792703809, blast: 81457,
  'world-chain': 480, ink: 57073, sonic: 146, mantle: 5000, celo: 42220, unichain: 130, monad: 143,
  'hyperevm': 999, cronos: 25, abstract: 2741, berachain: 80094, soneium: 1868,
};

export const NATIVE_TOKEN_ADDRESS = '0x0000000000000000000000000000000000000000';
export const SOLANA_NATIVE_MINT = '11111111111111111111111111111111';

export function relayChainForZerion(chain: string) {
  return ZERION_TO_RELAY_CHAIN[chain] ?? null;
}

export function zerionChainLabel(chain: string) {
  return chain.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ').replace('Binance Smart Chain', 'BNB Chain');
}

/** A wallet holding as the token pickers and position boxes use it (Relay chain id, Relay-style native address). */
export type WalletToken = {
  chainId: number; address: string; symbol: string; name: string; icon: string | null; decimals: number;
  raw: string; quantity: number; priceUsd: number | null; valueUsd: number | null; change24hPercent: number | null;
};

/** Zerion lists native coins without an address; Relay uses the zero address (EVM) or 111…111 (Solana). */
export function walletTokenAddress(chainId: number, address: string | null) {
  if (!address || /^0x0{40}$/i.test(address) || /^0xe{40}$/i.test(address)) return chainId === 792703809 ? SOLANA_NATIVE_MINT : NATIVE_TOKEN_ADDRESS;
  return address;
}

/** Same token? EVM addresses compare case-insensitively, Solana mints exactly; wSOL counts as SOL. */
export function sameTokenAddress(a: string, b: string) {
  const norm = (value: string) => (value === 'So11111111111111111111111111111111111111112' ? SOLANA_NATIVE_MINT : value.startsWith('0x') ? value.toLowerCase() : value);
  return norm(a) === norm(b);
}

/** One entry per token: a wallet can be listed twice for the same coin (e.g. SOL and wrapped SOL); keep the larger. */
export function dedupeWalletTokens<T extends { chainId: number; address: string; valueUsd: number | null }>(rows: T[]): T[] {
  const keyOf = (row: T) => `${row.chainId}:${row.address === 'So11111111111111111111111111111111111111112' ? SOLANA_NATIVE_MINT : row.address.startsWith('0x') ? row.address.toLowerCase() : row.address}`;
  const best = new Map<string, T>();
  for (const row of rows) {
    const current = best.get(keyOf(row));
    if (!current || (row.valueUsd ?? 0) > (current.valueUsd ?? 0)) best.set(keyOf(row), row);
  }
  return [...best.values()];
}
