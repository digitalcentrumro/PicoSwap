/**
 * Per-feature limits (owner, 4 Dec 2026: levels and XP are gone). One fixed number for every account, the old Gold
 * values. Accounts already above a limit keep what they have; only adding more waits. Shared by the server and the browser.
 */
export const LIMITS = {
  /** Wallets followed in Tracker. */
  trackerWallets: 8,
  /** Watchlists per account. */
  watchlists: 5,
  /** Tokens per watchlist. */
  watchlistTokens: 30,
  /** Traders shadowed at once. */
  shadows: 4,
  /** PicoSafety checks a day (pressing Check), UTC day. */
  safetyChecks: 50,
  /** Traders followed for copy alerts (Feed / Top traders Follow). */
  copyTraders: 12,
} as const;

/** "Up to 8 wallets." */
export function limitMessage(value: number, noun: string) {
  return `Up to ${value.toLocaleString('en-US')} ${noun}.`;
}
