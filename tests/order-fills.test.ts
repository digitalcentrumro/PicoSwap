import { beforeEach, describe, expect, it, vi } from 'vitest';

const OPS = '0x9999999999999999999999999999999999999999';
// The app data of a real PicoSwap CoW limit order (Base, 24 Nov 2026), as CoW returns it.
const REAL = JSON.stringify({ appCode: 'PicoSwap', metadata: { orderClass: { orderClass: 'limit' }, partnerFee: { recipient: OPS, volumeBps: 20 }, quote: { slippageBips: 0 } }, version: '1.4.0' });

// The first import of order-fills is slow when the whole suite runs in parallel.
describe('cowAppData', { timeout: 20_000 }, () => {
  beforeEach(() => { vi.resetModules(); process.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT = OPS; });

  it('accepts a PicoSwap order and reads the partner fee paid to Operations', async () => {
    const { cowAppData } = await import('../src/server/order-fills');
    expect(cowAppData(REAL)).toEqual({ feeBps: 20 });
  });
  it('accepts the older `bps` field and a list of partner fees', async () => {
    const { cowAppData } = await import('../src/server/order-fills');
    expect(cowAppData(JSON.stringify({ appCode: 'PicoSwap', metadata: { partnerFee: [{ bps: 5, recipient: '0x1111111111111111111111111111111111111111' }, { bps: 20, recipient: OPS.toLowerCase() }] } }))).toEqual({ feeBps: 20 });
  });
  it('records no fee when the partner fee goes to someone else', async () => {
    const { cowAppData } = await import('../src/server/order-fills');
    expect(cowAppData(JSON.stringify({ appCode: 'PicoSwap', metadata: { partnerFee: { volumeBps: 20, recipient: '0x1111111111111111111111111111111111111111' } } }))).toEqual({ feeBps: 0 });
  });
  it('rejects orders from other apps and broken app data', async () => {
    const { cowAppData } = await import('../src/server/order-fills');
    expect(cowAppData(JSON.stringify({ appCode: 'CoW Swap', metadata: {} }))).toBeNull();
    expect(cowAppData('not json')).toBeNull();
    expect(cowAppData(null)).toBeNull();
  });
});
