import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/use-live-core-holdings', () => ({ useLiveCoreHoldings: () => [] }));
vi.mock('../src/lib/sound', () => ({ playSound: () => undefined }));
vi.mock('../src/components/ToastProvider', () => ({ useToast: () => () => undefined }));
vi.mock('../src/components/MoveMoneySheet', () => ({ BALANCES_CHANGED_EVENT: 'moved' }));

const coin = (symbol: 'SOL' | 'USDC' | 'ETH', quantity: number | null, chain: 'Solana' | 'Base' = 'Solana') => ({ chain, symbol, name: symbol, address: null, quantity, priceUsd: 1 });

describe('receivedSince (the "Received 0.05 SOL" toast)', () => {
  it('says nothing on the first reading, then names a coin that went up', async () => {
    const { receivedSince } = await import('../src/components/IncomingWatcher');
    const last = new Map<string, number>();
    expect(receivedSince(last, [coin('SOL', 1), coin('USDC', 10)], false)).toEqual([]);
    expect(receivedSince(last, [coin('SOL', 1.05), coin('USDC', 10)], false)).toEqual(['Received 0.05 SOL on Solana.']);
  });
  it('stays quiet after the user’s own swap or transfer, and for dust or a drop', async () => {
    const { receivedSince } = await import('../src/components/IncomingWatcher');
    const last = new Map<string, number>([['Solana:USDC', 10], ['Base:ETH', 1]]);
    expect(receivedSince(last, [coin('USDC', 15)], true)).toEqual([]);
    expect(receivedSince(last, [coin('USDC', 15.001)], false)).toEqual([]);
    expect(receivedSince(last, [coin('USDC', 12)], false)).toEqual([]);
    expect(receivedSince(last, [coin('ETH', 1.002, 'Base')], false)).toEqual(['Received 0.002 ETH on Base.']);
  });
});
