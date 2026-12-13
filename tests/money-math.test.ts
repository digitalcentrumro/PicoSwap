import { beforeAll, describe, expect, it } from 'vitest';
import { SWAP_FEES } from '../src/lib/fee-rules';

const OPS = '0x1111111111111111111111111111111111111111';
const RESERVE = '0x2222222222222222222222222222222222222222';
const REWARDS = '0x3333333333333333333333333333333333333333';

// Fees of 4 Dec 2026 (lib/fee-rules.ts): every fee to the treasury; no cashback, no inviter share, no payouts.
describe('rule constants', () => {
  it('swap fees: bridges/stables 0, majors 0.05%, others 0.15%, CoW limit orders 0.1%', () => {
    expect(SWAP_FEES).toEqual({ freeBps: 0, majorBps: 5, otherBps: 15, limitOrderBps: 10 });
    // The browser's Relay widget defaults (Web3Providers); the server sets the real fee.
  });
});

describe('fee routing (quote-policy serverAppFees)', () => {
  beforeAll(() => {
    process.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT = OPS;
    process.env.PUBLIC_RELAY_REFERRAL_RESERVE_RECIPIENT = RESERVE;
    process.env.PUBLIC_RELAY_REWARDS_FEE_RECIPIENT = REWARDS;
  });

  it('the whole app fee goes to the treasury (Operations), at every rate', async () => {
    const { serverAppFees, standardFeeBps, majorsFeeBps } = await import('../src/server/quote-policy');
    expect(standardFeeBps()).toBe(15);
    expect(majorsFeeBps()).toBe(5);
    for (const total of [15, 5, 1]) expect(serverAppFees(total)).toEqual([{ recipient: OPS, fee: String(total) }]);
    expect(serverAppFees(0)).toEqual([]);
  });
});
