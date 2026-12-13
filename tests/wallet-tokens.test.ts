import { describe, expect, it } from 'vitest';
import { dedupeWalletTokens, sameTokenAddress, walletTokenAddress } from '../src/lib/zerion-chains';

const SOL = '11111111111111111111111111111111';
const WSOL = 'So11111111111111111111111111111111111111112';

describe('wallet token helpers', () => {
  it('keeps one entry per token, the most valuable', () => {
    const rows = [
      { chainId: 792703809, address: SOL, valueUsd: 2.58 },
      { chainId: 792703809, address: SOL, valueUsd: 2.58 },
      { chainId: 792703809, address: WSOL, valueUsd: 1 },
      { chainId: 8453, address: '0xABC0000000000000000000000000000000000001', valueUsd: 5 },
      { chainId: 8453, address: '0xabc0000000000000000000000000000000000001', valueUsd: 7 },
      { chainId: 1, address: '0xabc0000000000000000000000000000000000001', valueUsd: 3 },
    ];
    const out = dedupeWalletTokens(rows);
    expect(out).toHaveLength(3);
    expect(out.find((row) => row.chainId === 8453)?.valueUsd).toBe(7);
    expect(out.find((row) => row.chainId === 792703809)?.valueUsd).toBe(2.58);
  });

  it('maps native coins to Relay addresses and matches wSOL to SOL', () => {
    expect(walletTokenAddress(792703809, null)).toBe(SOL);
    expect(walletTokenAddress(8453, null)).toBe('0x0000000000000000000000000000000000000000');
    expect(walletTokenAddress(8453, '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')).toBe('0x0000000000000000000000000000000000000000');
    expect(sameTokenAddress(WSOL, SOL)).toBe(true);
    expect(sameTokenAddress('0xAbC', '0xabc')).toBe(true);
  });
});
