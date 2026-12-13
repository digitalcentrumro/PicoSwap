import type { APIRoute } from 'astro';
import { aiDailyCap, aiJson, swapIntentSystem } from '../../../server/ai';
import { clientIp } from '../../../server/client-ip';
import { takeRateLimitToken } from '../../../server/rate-limit';
import { readLimitedJson } from '../../../server/read-body';
import { RELAY_CHAINS } from '../../../lib/chain-registry';
import { intentFromAi, parseSwapIntent, type IntentChain, type SwapIntent } from '../../../lib/swap-intent';

export const prerender = false;

/**
 * Swap by sentence. POST { text, chains?: [{ id, name }] } →
 *   { ok: true, intent, source: 'rules' | 'ai' } | { ok: false, message }
 * The deterministic parser (src/lib/swap-intent.ts) goes first; the AI only reads what it can't, under AI_SWAP_DAILY
 * (default 30) model calls per IP per day and the monthly AI budget. Only the user's own sentence is read here, never
 * fetched third-party text. The intent fills the swap form; nothing is signed or sent, and no token is ever picked
 * for the user. Always answers 200 with ok:false on failure (except bad requests and bursts), so the UI never breaks.
 */
const NAME = /^[\p{L}\p{N} .()_-]{1,40}$/u;
const MESSAGES = { unread: "Couldn't read that.", advice: 'Swaps only, no picks.', cap: 'Daily limit reached.', busy: 'Too fast. Try again.' } as const;

/** Every Relay network by its display name, with its slug and DEX Screener name as aliases. */
const SERVER_CHAINS: IntentChain[] = RELAY_CHAINS.map((chain) => ({
  id: chain.id, name: chain.displayName || chain.name,
  aliases: [chain.name, chain.dexScreenerSlug].filter((alias): alias is string => Boolean(alias)),
}));

function clientChains(raw: unknown): IntentChain[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const out: IntentChain[] = [];
  for (const item of raw.slice(0, 150)) {
    const { id, name } = (item ?? {}) as { id?: unknown; name?: unknown };
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof name !== 'string' || !NAME.test(name.trim())) continue;
    // A known Relay chain keeps its everyday names too.
    const known = SERVER_CHAINS.find((chain) => chain.id === id);
    out.push({ id, name: name.trim(), aliases: known ? [known.name, ...(known.aliases ?? [])] : [] });
  }
  return out.length ? out : null;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const ip = clientIp(request, clientAddress);
  const { retryAfterSeconds } = takeRateLimitToken('ai-swap-intent', ip, { globalCapacity: 120, globalPerSecond: 4, clientCapacity: 10, clientPerSecond: 0.2 });
  if (retryAfterSeconds) return json({ ok: false, message: MESSAGES.busy }, 429);
  const body = await readLimitedJson<{ text?: unknown; chains?: unknown }>(request, 16_384);
  if (!body.ok) return json({ ok: false, message: MESSAGES.unread }, 400);
  const text = typeof body.value?.text === 'string' ? body.value.text.trim() : '';
  if (!text || text.length > 200) return json({ ok: false, message: MESSAGES.unread }, 400);
  const chains = clientChains(body.value?.chains) ?? SERVER_CHAINS;

  const parsed = parseSwapIntent(text, chains);
  if (parsed.ok) return json({ ok: true, intent: parsed.intent, source: 'rules' });
  if (parsed.reason === 'advice') return json({ ok: false, message: MESSAGES.advice });
  if (parsed.reason === 'unknown-chain') return json({ ok: false, message: `Unknown network: ${parsed.chain ?? ''}`.trim() });
  if (parsed.reason === 'empty') return json({ ok: false, message: MESSAGES.unread });

  const result = await aiJson<SwapIntent | 'unknown'>({
    feature: 'swap-intent',
    clientKey: ip,
    dailyCap: aiDailyCap('AI_SWAP_DAILY', 30),
    maxTokens: 150,
    system: swapIntentSystem(chains.map((chain) => chain.name)),
    user: text,
    validate: (raw) => intentFromAi(raw, chains) ?? 'unknown',
  });
  if (result.ok && result.value !== 'unknown') return json({ ok: true, intent: result.value, source: 'ai' });
  return json({ ok: false, message: !result.ok && result.reason === 'cap' ? MESSAGES.cap : MESSAGES.unread });
};
