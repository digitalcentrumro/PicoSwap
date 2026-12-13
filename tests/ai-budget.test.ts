import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  aiComplete, aiJson, budgetOpen, costOf, firstSentences, fromMicroUsd, monthOf, plainText, recordUsage, resetAiCountersForTests,
  setAiTransport, soundsLikeAdvice, spentThisMonthUsd, toMicroUsd, worstCaseUsd, type AiTransport, type AiUsage,
} from '../src/server/ai';

const PRICES = { inPerM: 0.1, outPerM: 0.5 };
const NOW = Date.UTC(2026, 11, 4, 12);
const saved = { ...process.env };

beforeEach(() => {
  delete process.env.REDIS_URL;
  delete process.env.AI_MONTHLY_USD;
  resetAiCountersForTests();
});
afterEach(() => {
  setAiTransport(null);
  process.env = { ...saved };
});

describe('AI budget math', () => {
  it('prices tokens at $0.10 / $0.50 per million unless OpenRouter reports the cost', () => {
    expect(costOf({ promptTokens: 1_000_000, completionTokens: 0 }, PRICES)).toBeCloseTo(0.1, 10);
    expect(costOf({ promptTokens: 0, completionTokens: 1_000_000 }, PRICES)).toBeCloseTo(0.5, 10);
    expect(costOf({ promptTokens: 500, completionTokens: 120 }, PRICES)).toBeCloseTo(0.00011, 10);
    expect(costOf({ promptTokens: 500, completionTokens: 120, costUsd: 0.002 }, PRICES)).toBe(0.002);
    expect(costOf({ promptTokens: -5, completionTokens: -5, costUsd: Number.NaN }, PRICES)).toBe(0);
  });

  it('counts micro-dollars, rounding up so the ledger never under-counts', () => {
    expect(toMicroUsd(0.00011)).toBe(110);
    expect(toMicroUsd(0.0000001)).toBe(1);
    expect(toMicroUsd(0)).toBe(0);
    expect(toMicroUsd(-1)).toBe(0);
    expect(fromMicroUsd(10_000_000)).toBe(10);
  });

  it('opens the budget only below the cap, and a cap of 0 switches AI off', () => {
    expect(budgetOpen(9.99, 10)).toBe(true);
    expect(budgetOpen(10, 10)).toBe(false);
    expect(budgetOpen(0, 0)).toBe(false);
    // A $10 month at ~500 prompt + 150 output tokens a call is roughly 80,000 calls.
    expect(Math.floor(10 / worstCaseUsd(2_000, 150, PRICES))).toBeGreaterThan(70_000);
  });

  it('keys the ledger by UTC month', () => {
    expect(monthOf(Date.UTC(2026, 11, 31, 23, 59))).toBe('2026-12');
    expect(monthOf(Date.UTC(2027, 0, 1, 0, 0))).toBe('2027-01');
  });
});

describe('aiComplete / aiJson', () => {
  const fake = (content: string, usage: AiUsage = { promptTokens: 1_000, completionTokens: 100 }): AiTransport => async () => ({ content, usage });

  it('is off without a key (no transport call)', async () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(await aiComplete({ feature: 't-off', clientKey: 'ip', dailyCap: 5, system: 's', user: 'u', now: NOW })).toEqual({ ok: false, reason: 'off' });
  });

  it('records spend per call and stops at the monthly cap', async () => {
    process.env.AI_MONTHLY_USD = '0.001';
    setAiTransport(fake('hello', { promptTokens: 0, completionTokens: 0, costUsd: 0.0006 }));
    expect(await aiComplete({ feature: 't-budget', clientKey: 'a', dailyCap: 10, system: 's', user: 'u', maxTokens: 1, now: NOW })).toEqual({ ok: true, text: 'hello' });
    expect(await spentThisMonthUsd(NOW)).toBeCloseTo(0.0006, 10);
    await recordUsage('t-budget', { promptTokens: 0, completionTokens: 0, costUsd: 0.0005 }, NOW);
    expect(await aiComplete({ feature: 't-budget', clientKey: 'a', dailyCap: 10, system: 's', user: 'u', maxTokens: 1, now: NOW })).toEqual({ ok: false, reason: 'budget' });
    // A new month starts from zero.
    expect(await spentThisMonthUsd(Date.UTC(2027, 0, 2))).toBe(0);
  });

  it('caps each client per day, counting attempts', async () => {
    setAiTransport(fake('x'));
    const call = (clientKey: string) => aiComplete({ feature: 't-cap', clientKey, dailyCap: 2, system: 's', user: 'u', now: NOW });
    expect((await call('1.2.3.4')).ok).toBe(true);
    expect((await call('1.2.3.4')).ok).toBe(true);
    expect(await call('1.2.3.4')).toEqual({ ok: false, reason: 'cap' });
    expect((await call('5.6.7.8')).ok).toBe(true);
  });

  it('never throws: a failing transport is "failed"', async () => {
    setAiTransport(async () => { throw new Error('network'); });
    expect(await aiComplete({ feature: 't-fail', clientKey: 'a', dailyCap: 5, system: 's', user: 'u', now: NOW })).toEqual({ ok: false, reason: 'failed' });
  });

  it('parses and validates JSON answers (fenced JSON included)', async () => {
    const validate = (raw: unknown) => (raw && typeof raw === 'object' && typeof (raw as { n?: unknown }).n === 'number' ? (raw as { n: number }) : null);
    setAiTransport(fake('```json\n{"n": 3}\n```'));
    expect(await aiJson({ feature: 't-json', clientKey: 'a', dailyCap: 5, system: 's', user: 'u', validate, now: NOW })).toEqual({ ok: true, value: { n: 3 } });
    setAiTransport(fake('{"n": "3"}'));
    expect(await aiJson({ feature: 't-json', clientKey: 'a', dailyCap: 5, system: 's', user: 'u', validate, now: NOW })).toEqual({ ok: false, reason: 'failed' });
    setAiTransport(fake('not json'));
    expect(await aiJson({ feature: 't-json', clientKey: 'a', dailyCap: 5, system: 's', user: 'u', validate, now: NOW })).toEqual({ ok: false, reason: 'failed' });
  });
});

describe('answer clean-up', () => {
  it('flags advice and keeps plain explanations', () => {
    expect(soundsLikeAdvice('You should close this position now.')).toBe(true);
    expect(soundsLikeAdvice('I recommend adding margin.')).toBe(true);
    expect(soundsLikeAdvice('Your liquidation price is 12% below the mark price of 3,000.')).toBe(false);
  });

  it('strips markdown and links, and trims to whole sentences', () => {
    expect(plainText('**Pepe** is a meme coin. See https://x.com/pepe')).toBe('Pepe is a meme coin. See');
    expect(firstSentences('One. Two! Three? Four.', 3)).toBe('One. Two! Three?');
    expect(firstSentences('A very long sentence without a stop', 3, 12)).toBe('A very long…');
  });
});
