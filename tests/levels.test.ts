import { describe, expect, it } from 'vitest';
import { LIMITS, limitMessage } from '../src/lib/limits';

// Levels and XP are gone (owner, 4 Dec 2026): every per-feature limit is one fixed number, the old Gold values.
describe('fixed limits', () => {
  it('equals the old Gold values', () => {
    expect(LIMITS).toEqual({ trackerWallets: 8, watchlists: 5, watchlistTokens: 30, shadows: 4, safetyChecks: 50, copyTraders: 12 });
  });

  it('says the limit in one short line', () => {
    expect(limitMessage(LIMITS.trackerWallets, 'wallets')).toBe('Up to 8 wallets.');
    expect(limitMessage(1_000, 'checks a day')).toBe('Up to 1,000 checks a day.');
  });
});
