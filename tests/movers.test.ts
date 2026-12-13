import { describe, expect, it } from 'vitest';
import { candidatesFromMarkets, rankMovers } from '../src/server/movers';

const coin = (id: string, symbol: string, change: number | null, volume = 1e8) =>
  ({ id, symbol, name: symbol, image: `https://img/${id}.png`, total_volume: volume, price_change_percentage_24h: change });

describe('candidatesFromMarkets', () => {
  const platforms = new Map<string, Record<string, string | null>>([
    ['pepe', { ethereum: '0x6982', 'arbitrum-one': '0x25d8' }],
    ['bonk', { solana: 'DezX', ethereum: '0x1151' }],
    ['tron-only', {}],
    ['apecoin', { 'binance-smart-chain': '0xbsc', ethereum: '0x4d22' }],
    ['o1', { base: '0xbase', ethereum: '0xeth' }],
  ]);
  it('home chain: Solana or Base when listed first, else Ethereum when there', () => {
    const out = candidatesFromMarkets([coin('apecoin', 'ape', -22), coin('o1', 'o', 9)], platforms);
    expect(out.map((c) => `${c.symbol}:${c.chainId}`)).toEqual(['APE:1', 'O:8453']);
  });
  it('maps coins to their home chain among ours, natives to the native token, BTC to cbBTC', () => {
    const out = candidatesFromMarkets([
      coin('pepe', 'pepe', 12), coin('bonk', 'bonk', -7), coin('ethereum', 'eth', -4.5), coin('bitcoin', 'btc', -6.9),
      coin('tron-only', 'trx', 3), coin('ripple', 'xrp', -9),
    ], platforms);
    expect(out.map((c) => `${c.symbol}:${c.chainId}:${c.address}:${c.decimals}`)).toEqual([
      'PEPE:1:0x6982:null', 'BONK:792703809:DezX:null',
      'ETH:1:0x0000000000000000000000000000000000000000:18', 'BTC:8453:0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf:8',
    ]);
  });
  it('drops stablecoins, flat or missing changes and absurd moves', () => {
    expect(candidatesFromMarkets([coin('tether', 'usdt', 0.01), coin('pepe', 'pepe', 0), coin('pepe', 'pepe', null), coin('pepe', 'pepe', 4000)], platforms)).toEqual([]);
    expect(candidatesFromMarkets(null, platforms)).toEqual([]);
  });
});

describe('rankMovers', () => {
  const m = (symbol: string, change: number, volumeUsd = 1e6) => ({ symbol, change, volumeUsd });
  it('one entry per asset (the busiest), best high to low, worst low to high', () => {
    const ranked = rankMovers([m('WETH', -5, 2e8), m('stETH', -5.1, 1e8), m('ETH', -4.9, 7e8), m('cbBTC', -8.3, 1.4e8), m('WBTC', -8.4, 7e7), m('PEPE', 15), m('BONK', 3)]);
    expect(ranked.best.map((x) => x.symbol)).toEqual(['PEPE', 'BONK']);
    expect(ranked.worst.map((x) => x.symbol)).toEqual(['cbBTC', 'ETH']);
  });
  it('at most `perSide` a side', () => {
    const many = Array.from({ length: 30 }, (_, i) => m(`T${i}`, i - 15));
    expect(rankMovers(many).best).toHaveLength(12);
    expect(rankMovers(many, 5).worst).toHaveLength(5);
  });
});
