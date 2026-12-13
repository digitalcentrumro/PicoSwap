import { describe, expect, it, vi } from 'vitest';

// Network test: reads a real filled CoW order (public), its block time and DefiLlama prices, with the database stubbed.
// Run with LIVE_TESTS=1 npm test.
const saved: unknown[][] = [];
const updates: string[] = [];
vi.mock('../src/server/db', () => ({
  database: () => ({ query: async (sql: string, params: unknown[] = []) => {
    if (/INSERT INTO pico_order_fills/.test(sql)) saved.push(params);
    if (/UPDATE pico_order_watch/.test(sql)) updates.push(`${sql.replace(/\s+/g, ' ').slice(0, 60)} ${JSON.stringify(params)}`);
    return { rows: [], rowCount: 1 };
  } }),
  ensureDatabaseSchema: async () => undefined,
}));

describe.runIf(process.env.LIVE_TESTS === '1')('order fills (live)', () => {
  it('turns a filled CoW order into a priced fill', async () => {
    const { syncCowOrder } = await import('../src/server/order-fills');
    const finished = await syncCowOrder({
      order_id: '0x739b4f60f6afd87bb9c640cd20e763a5fe85cbade8e47c130fb9f07fd7896648d8da6bf26964af9d7eed9e03e53415d37aa9604568b08c38',
      venue: 'cow', kind: 'limit', chain_id: '1', wallet_address: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045', fee_bps: 20, open_tx: null, created_at: new Date(),
    });
    expect(finished).toBe(true);
    expect(saved.length).toBeGreaterThan(0);
    const [fillId, , venue, kind, chainId, , txHash, sellToken, buyToken, sellAmount, buyAmount, amountUsd, feeUsd, filledAt] = saved[0] as [string, string, string, string, number, string, string, string, string, number, number, number | null, number, Date];
    console.log({ fillId, venue, kind, chainId, txHash, sellToken, buyToken, sellAmount, buyAmount, amountUsd, feeUsd, filledAt });
    expect(fillId).toBe('0xb8d7749b9b9c47c01d805bdac135b87364ff18a49d7b483e3797c4187f5c743f:340');
    expect(buyToken).toBe('0x0000000000000000000000000000000000000000');
    expect(buyAmount).toBeGreaterThan(0.5);
    expect(amountUsd).toBeGreaterThan(100);
    expect(feeUsd).toBeCloseTo((amountUsd as number) * 0.002, 6);
    expect(filledAt.getUTCFullYear()).toBeGreaterThanOrEqual(2025);
  }, 60_000);

  it('finds a Jupiter DCA by its opening transaction and prices its fills', async () => {
    saved.length = 0;
    const SOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const wallet = '3nD85X2vj73MeEqyi5CXtHLM9SKQRbK4u8mCG7hEUqqB', openTx = '5'.repeat(88);
    const order = { orderKey: 'DcaKey1111111111111111111111111111111111111', inputMint: USDC, outputMint: SOL, openTx, trades: [
      { txId: 'Fill1'.padEnd(88, '1'), confirmedAt: '2026-11-20T10:00:00Z', action: 'Fill', inputMint: USDC, outputMint: SOL, inputAmount: '50', outputAmount: '0.36', rawInputAmount: '50000000' },
      { txId: 'Wd'.padEnd(88, '2'), confirmedAt: '2026-11-21T10:00:00Z', action: 'Withdraw', inputMint: USDC, outputMint: SOL, inputAmount: '0', outputAmount: '0.36', rawInputAmount: '0' },
    ] };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('getRecurringOrders')) return new Response(JSON.stringify({ time: url.includes('orderStatus=history') ? [order] : [], totalPages: 1 }));
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const { syncJupiterWallet } = await import('../src/server/order-fills');
      await syncJupiterWallet(wallet, [{ order_id: `pending:${openTx}`, venue: 'jupiter', kind: 'dca', chain_id: '792703809', wallet_address: wallet, fee_bps: 0, open_tx: openTx, created_at: new Date() }]);
    } finally { globalThis.fetch = realFetch; }
    console.log(saved, updates);
    expect(saved).toHaveLength(1); // the withdrawal is not a fill
    const row = saved[0] as unknown[];
    expect(row[1]).toBe(order.orderKey);
    expect(row[3]).toBe('dca');
    expect(row[11]).toBeCloseTo(50, 0); // 50 USDC ≈ $50
    expect(row[12]).toBe(0);
    expect(updates.some((line) => line.includes('closed'))).toBe(true); // in history, not active → closed
  }, 60_000);
});
