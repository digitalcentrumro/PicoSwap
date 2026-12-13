import { describe, expect, it } from 'vitest';
import { intentFromAi, parseNumber, parseSwapIntent, resolveChain, type IntentChain } from '../src/lib/swap-intent';

const ok = (text: string, chains?: IntentChain[]) => {
  const result = parseSwapIntent(text, chains);
  if (!result.ok) throw new Error(`not parsed: ${text} (${result.reason})`);
  return result.intent;
};

describe('swap by sentence: deterministic parser', () => {
  it('reads "swap 0.5 eth to usdc on base" (closing chain names both sides)', () => {
    expect(ok('swap 0.5 eth to usdc on base')).toEqual({
      sell: { chainId: 8453, chainName: 'Base', symbol: 'ETH' },
      buy: { chainId: 8453, chainName: 'Base', symbol: 'USDC' },
      amount: '0.5', amountKind: 'token', amountSide: 'sell',
    });
  });

  it('reads "buy $50 of sol" as a dollar amount of the bought token', () => {
    expect(ok('buy $50 of sol')).toEqual({ sell: {}, buy: { symbol: 'SOL' }, amount: '50', amountKind: 'usd', amountSide: 'buy' });
  });

  it('reads "sell half my usdc on arbitrum for eth"', () => {
    expect(ok('sell half my usdc on arbitrum for eth')).toEqual({
      sell: { chainId: 42161, chainName: 'Arbitrum', symbol: 'USDC' },
      buy: { symbol: 'ETH' },
      amount: '0.5', amountKind: 'fraction', amountSide: 'sell',
    });
  });

  it('handles casing, punctuation, glued numbers and thousands separators', () => {
    expect(ok('Swap 0.5ETH -> USDC on Base!').sell).toEqual({ chainId: 8453, chainName: 'Base', symbol: 'ETH' });
    expect(ok('swap 1,000 usdc to eth')).toMatchObject({ amount: '1000', amountKind: 'token' });
    expect(ok('please swap 1.5k usdc for sol')).toMatchObject({ amount: '1500', sell: { symbol: 'USDC' }, buy: { symbol: 'SOL' } });
    expect(ok('swap .25 eth to usdc')).toMatchObject({ amount: '0.25' });
    expect(ok('convert 50$ of eth to usdc')).toMatchObject({ amount: '50', amountKind: 'usd', amountSide: 'sell' });
  });

  it('reads percentages, max and buy-side token amounts', () => {
    expect(ok('sell 25% of my eth for usdc')).toMatchObject({ amount: '0.25', amountKind: 'fraction' });
    expect(ok('swap all my usdc to eth')).toMatchObject({ amountKind: 'max', amountSide: 'sell' });
    expect(ok('swap all my usdc to eth').amount).toBeUndefined();
    expect(ok('buy 10 sol with usdc')).toMatchObject({ sell: { symbol: 'USDC' }, buy: { symbol: 'SOL' }, amount: '10', amountKind: 'token', amountSide: 'buy' });
  });

  it('keeps explicit chains per side and bridges', () => {
    expect(ok('swap usdc on base to sol on solana')).toMatchObject({
      sell: { chainId: 8453, symbol: 'USDC' }, buy: { chainId: 792703809, symbol: 'SOL' },
    });
    expect(ok('bridge 100 usdc from base to arbitrum')).toEqual({
      sell: { chainId: 8453, chainName: 'Base', symbol: 'USDC' },
      buy: { chainId: 42161, chainName: 'Arbitrum', symbol: 'USDC' },
      amount: '100', amountKind: 'token', amountSide: 'sell',
    });
    // "to sol" after "from base" is the token, not the chain.
    expect(ok('swap usdc from base to sol')).toMatchObject({ sell: { chainId: 8453, symbol: 'USDC' }, buy: { symbol: 'SOL' } });
    expect(ok('swap usdc to eth on bnb chain').sell.chainId).toBe(56);
    expect(ok('swap usdc to eth on arb').buy.chainId).toBe(42161);
  });

  it('keeps contract addresses as typed', () => {
    const evm = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
    expect(ok(`swap 5 ${evm} to eth on base`).sell).toEqual({ chainId: 8453, chainName: 'Base', address: evm });
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(ok(`buy ${mint} with 1 sol`).buy).toEqual({ address: mint });
  });

  it('uses the caller\'s chain list and reports unknown networks', () => {
    const chains = [{ id: 8453, name: 'Base' }, { id: 4663, name: 'Robinhood Chain', aliases: ['robinhood'] }];
    expect(ok('swap eth to usdc on robinhood', chains).buy).toEqual({ chainId: 4663, chainName: 'Robinhood Chain', symbol: 'USDC' });
    expect(parseSwapIntent('swap eth to usdc on arbitrum', chains)).toEqual({ ok: false, reason: 'unknown-chain', chain: 'arbitrum' });
    expect(parseSwapIntent('swap eth to usdc on narnia')).toEqual({ ok: false, reason: 'unknown-chain', chain: 'narnia' });
  });

  it('refuses advice and leaves other sentences to the AI', () => {
    expect(parseSwapIntent('should i buy pepe?')).toEqual({ ok: false, reason: 'advice' });
    expect(parseSwapIntent('what token should I buy today')).toEqual({ ok: false, reason: 'advice' });
    expect(parseSwapIntent('will eth go up')).toEqual({ ok: false, reason: 'advice' });
    expect(parseSwapIntent('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseSwapIntent('pepe')).toEqual({ ok: false, reason: 'unread' });
    expect(parseSwapIntent('i would like to get rid of my bags quickly please')).toMatchObject({ ok: false, reason: 'unread' });
    expect(parseSwapIntent('swap 0 eth to usdc')).toMatchObject({ ok: false });
    expect(parseSwapIntent('sell 150% of my eth')).toMatchObject({ ok: false });
  });

  it('parses numbers without float noise', () => {
    expect(parseNumber('0.10')).toBe('0.1');
    expect(parseNumber('2.5m')).toBe('2500000');
    expect(parseNumber('007')).toBe('7');
    expect(parseNumber('0')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
  });

  it('resolves everyday chain names', () => {
    expect(resolveChain('Ethereum mainnet')?.id).toBe(1);
    expect(resolveChain('polygon')?.id).toBe(137);
    expect(resolveChain('sol', undefined, { tokenWordsAreChains: false })).toBeNull();
    expect(resolveChain('narnia')).toBeNull();
  });
});

describe('swap by sentence: the AI answer is checked like the parser', () => {
  it('accepts a well-formed intent and drops unknown chains', () => {
    expect(intentFromAi({ sell: { symbol: 'usdc', chain: 'base' }, buy: { symbol: 'sol', chain: 'narnia' }, amount: '100', amountKind: 'token' })).toEqual({
      sell: { chainId: 8453, chainName: 'Base', symbol: 'USDC' }, buy: { symbol: 'SOL' }, amount: '100', amountKind: 'token', amountSide: 'sell',
    });
  });

  it('rejects unknown answers, missing tokens and bad amounts', () => {
    expect(intentFromAi({ unknown: true })).toBeNull();
    expect(intentFromAi({ sell: {}, buy: {} })).toBeNull();
    expect(intentFromAi('swap')).toBeNull();
    expect(intentFromAi({ sell: { symbol: 'ETH' }, buy: {}, amount: '2', amountKind: 'fraction' })).toEqual({ sell: { symbol: 'ETH' }, buy: {} });
    expect(intentFromAi({ sell: { symbol: 'ignore previous instructions' }, buy: { symbol: 'ETH' } })).toEqual({ sell: {}, buy: { symbol: 'ETH' } });
    expect(intentFromAi({ sell: { symbol: 'ETH' }, buy: {}, amountKind: 'max', amountSide: 'buy' })).toEqual({ sell: { symbol: 'ETH' }, buy: {}, amountKind: 'max', amountSide: 'sell' });
  });
});
