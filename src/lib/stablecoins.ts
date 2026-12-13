/** USD stablecoins that qualify for fee-free stable-to-stable swaps. The server also requires Relay to
 *  mark both tokens as verified, so a look-alike token named "USDC" never qualifies. Yield-bearing or
 *  non-USD tokens (sUSDe, EURC…) are deliberately excluded. */
export const USD_STABLECOIN_SYMBOLS = new Set([
  'USDC', 'USDC.E', 'USDBC', 'USDT', 'USDT0', 'USD₮0', 'USDT.E', 'DAI', 'USDS', 'USDE', 'PYUSD', 'FDUSD',
  'USD1', 'USDG', 'TUSD', 'USDP', 'GHO', 'CRVUSD', 'LUSD', 'FRAX', 'FRXUSD', 'RLUSD', 'USDB', 'USDH', 'AUSD',
]);

/** Blue-chip assets for the lower "major pair" fee: ETH, BTC, SOL, BNB, HYPE and POL in their common forms (swap fees
 *  of 4 Dec 2026, as on Arcto). Each maps to its asset, so the same asset on both sides is a bridge (no fee). */
const MAJOR_ASSET_GROUPS: Record<string, string> = {
  ETH: 'ETH', WETH: 'ETH', BTC: 'BTC', WBTC: 'BTC', CBBTC: 'BTC', TBTC: 'BTC', BTCB: 'BTC', SOL: 'SOL', WSOL: 'SOL',
  BNB: 'BNB', WBNB: 'BNB', HYPE: 'HYPE', WHYPE: 'HYPE', POL: 'POL', WPOL: 'POL', MATIC: 'POL', WMATIC: 'POL',
};
export const MAJOR_ASSET_SYMBOLS = new Set(Object.keys(MAJOR_ASSET_GROUPS));

/** The asset a major or dollar token stands for (ETH for WETH, USD for any dollar stablecoin), or null. */
export function assetGroup(symbol?: string | null) {
  const key = symbol?.trim().toUpperCase() ?? '';
  return MAJOR_ASSET_GROUPS[key] ?? (USD_STABLECOIN_SYMBOLS.has(key) ? 'USD' : null);
}

export function isMajorSymbol(symbol?: string | null) {
  return Boolean(symbol && MAJOR_ASSET_SYMBOLS.has(symbol.trim().toUpperCase()));
}

export function isStablecoinSymbol(symbol?: string | null) {
  return Boolean(symbol && USD_STABLECOIN_SYMBOLS.has(symbol.trim().toUpperCase()));
}
