import type { APIRoute } from 'astro';
import { aiDailyCap, aiComplete, firstSentences, NO_DESCRIPTION, plainText, tokenInfoSystem } from '../../../server/ai';
import { clientIp } from '../../../server/client-ip';
import { geckoUpstream } from '../../../server/gecko';
import { takeRateLimitToken } from '../../../server/rate-limit';
import { cached, cacheGet, cacheSet } from '../../../server/redis';
import { RELAY_CHAIN_BY_ID, RELAY_SOLANA_CHAIN_ID } from '../../../lib/chain-registry';
import { geckoNetwork } from '../../../lib/gecko-networks';

export const prerender = false;

/**
 * "What is this token": GET ?chain=<Relay chain id or DEX Screener slug>&address= → { text, ai }.
 *  - Two or three plain sentences restating the token's own listed description (GeckoTerminal token info, the same
 *    source and cache as /api/token-about), plus its name, symbol and chain. Generated ONCE per token and kept for
 *    30 days for everyone (Redis); the model never sees anything a visitor typed.
 *  - No listed description: "No description available." (never a guess, never a model call).
 *  - AI off, capped or failed: the listing's own first sentences (ai: false), not stored, so a later visit can still
 *    get the AI text. Listing unreadable right now: { text: null } and the UI shows nothing.
 * Model calls for these texts share one daily cap, AI_TOKEN_DAILY (default 300).
 */
type TokenText = { text: string; ai: boolean };
type Listing = { description: string; name: string; symbol: string } | null;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SLUG = /^[a-z0-9_-]{2,40}$/;
const TEXT_TTL = 30 * 86_400;
const EMPTY_TTL = 6 * 3_600;

/** The GeckoTerminal network and a readable chain name for ?chain=. */
function networkFor(chain: string): { network: string; chainName: string; solana: boolean } | null {
  if (/^\d{1,12}$/.test(chain)) {
    const id = Number(chain);
    if (id === RELAY_SOLANA_CHAIN_ID) return { network: 'solana', chainName: 'Solana', solana: true };
    const relay = RELAY_CHAIN_BY_ID.get(id);
    const network = relay ? geckoNetwork(relay.dexScreenerSlug ?? '') ?? geckoNetwork(relay.name) : null;
    return relay && network ? { network, chainName: relay.displayName || relay.name, solana: false } : null;
  }
  const slug = chain.toLowerCase();
  if (!SLUG.test(slug)) return null;
  const network = geckoNetwork(slug);
  return network ? { network, chainName: slug.charAt(0).toUpperCase() + slug.slice(1), solana: network === 'solana' } : null;
}

const clean = (value: unknown) => (typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');

/** The listing (description, name, symbol), sharing /api/token-about's cache key for the description. undefined = unreadable now. */
async function readListing(network: string, address: string): Promise<Listing | undefined> {
  const aboutKey = `token-about:v1:${network}:${address}`;
  const result = await geckoUpstream(`/networks/${network}/tokens/${encodeURIComponent(address)}/info`, { low: false, soft: true });
  if (result.status === 404) return null;
  if (result.status !== 200) {
    // Busy upstream: the description /api/token-about already cached is enough to write the text.
    const known = await cacheGet<{ description: string | null }>(aboutKey).catch(() => null);
    if (known) return known.description ? { description: clean(known.description), name: '', symbol: '' } : null;
    return undefined;
  }
  const a = (result.body as { data?: { attributes?: Record<string, unknown> } } | null)?.data?.attributes ?? {};
  const description = clean(a.description).slice(0, 2_500);
  await cacheSet(aboutKey, { description: description ? description.slice(0, 600) : null }, description ? 86_400 : 21_600).catch(() => undefined);
  return description ? { description, name: clean(a.name).slice(0, 80), symbol: clean(a.symbol).slice(0, 20) } : null;
}

const json = (body: TokenText | { text: null; ai: false }, maxAge = 0) =>
  Response.json(body, { headers: { 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store' } });

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const { retryAfterSeconds } = takeRateLimitToken('ai-token-info', clientIp(request, clientAddress), { globalCapacity: 120, globalPerSecond: 4, clientCapacity: 20, clientPerSecond: 0.5 });
  if (retryAfterSeconds) return Response.json({ text: null, ai: false }, { status: 429 });
  const url = new URL(request.url);
  const target = networkFor((url.searchParams.get('chain') || '').trim());
  const rawAddress = (url.searchParams.get('address') || '').trim();
  if (!target || !(target.solana ? SOLANA_ADDRESS : EVM_ADDRESS).test(rawAddress)) return json({ text: null, ai: false });
  const address = target.solana ? rawAddress : rawAddress.toLowerCase();
  const key = `ai:token-info:v1:${target.network}:${address}`;

  const stored = await cacheGet<TokenText>(key).catch(() => null);
  if (stored?.text) return json(stored, 3_600);

  const listing = await readListing(target.network, address).catch(() => undefined);
  if (listing === undefined) return json({ text: null, ai: false });
  if (!listing || listing.description.length < 20) {
    const none = { text: NO_DESCRIPTION, ai: false };
    await cacheSet(key, none, EMPTY_TTL).catch(() => undefined);
    return json(none, 3_600);
  }

  try {
    // Concurrent first visits share one model call; a failed call throws, so nothing is stored.
    const made = await cached<TokenText>(key, TEXT_TTL, async () => {
      const facts = [listing.name && `Name: ${listing.name}`, listing.symbol && `Symbol: ${listing.symbol}`, `Chain: ${target.chainName}`].filter(Boolean).join('\n');
      const result = await aiComplete({
        feature: 'token-info', clientKey: 'shared', dailyCap: aiDailyCap('AI_TOKEN_DAILY', 300),
        maxTokens: 160, temperature: 0.2, system: tokenInfoSystem,
        user: `${facts}\nListed description: ${listing.description}`,
      });
      if (!result.ok) throw new Error(result.reason);
      const text = firstSentences(plainText(result.text), 3, 420);
      if (!text) throw new Error('empty');
      return { text: text.toLowerCase().startsWith('no description available') ? NO_DESCRIPTION : text, ai: true };
    });
    return json(made, 3_600);
  } catch {
    // Off, capped or failed: the project's own words, trimmed.
    return json({ text: firstSentences(listing.description, 3, 320), ai: false });
  }
};
