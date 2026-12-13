/**
 * PicoSwap's swap fees. Every fee goes to the Operations wallet (PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT). Shared by the
 * server (quotes) and the browser (order tickets, texts). Whoever runs an instance can change these numbers.
 *
 *   bridges (the same asset on both sides) and stablecoin ↔ stablecoin   0
 *   major pairs (ETH, BTC, SOL, BNB, HYPE, POL and dollar stablecoins)    0.05%
 *   everything else                                                       0.15%
 *   EVM limit orders (CoW partner fee)                                    0.1%
 */

/** The swap fees, in bps. */
export const SWAP_FEES = {
  /** Bridges and stablecoin ↔ stablecoin. */
  freeBps: 0,
  /** Both sides among ETH, BTC, SOL, BNB, HYPE, POL and dollar stablecoins (Relay-verified). */
  majorBps: 5,
  /** Everything else. */
  otherBps: 15,
  /** CoW Protocol partner fee on EVM limit orders (CoW keeps 25% of it). */
  limitOrderBps: 10,
} as const;
