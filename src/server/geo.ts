import { timingSafeEqual } from 'node:crypto';

/**
 * Visitor location from Cloudflare's headers, plus the edge-secret check that proves a request came through
 * Cloudflare. Without the secret anyone could call the origin directly and send a fake CF-IPCountry.
 *
 *  - EDGE_SECRET: when set, every request must carry the same value in `x-pico-edge` (set by a Cloudflare
 *    Transform Rule). Requests without it are refused. Unset in local development.
 *  - GEO_BLOCK_ENABLED=true: visitors from comprehensively sanctioned countries and regions are refused.
 */

const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();

export const EDGE_HEADER = 'x-pico-edge';

/** True when the request passed through Cloudflare (or no edge secret is configured). */
export function fromTrustedEdge(request: Request) {
  const secret = env('EDGE_SECRET');
  if (!secret) return true;
  const provided = Buffer.from(request.headers.get(EDGE_HEADER) || '');
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export const edgeSecretConfigured = () => Boolean(env('EDGE_SECRET'));

/** Comprehensively sanctioned countries, and regions by ISO 3166-2 subdivision (Cloudflare sends the part after the dash). */
const SANCTIONED_COUNTRIES = new Set(['CU', 'IR', 'KP', 'SY']);
const SANCTIONED_REGIONS: Record<string, Set<string>> = { UA: new Set(['43', '40', '14', '09']) }; // Crimea, Sevastopol, Donetsk, Luhansk

/** True when the app must be unavailable to this visitor (GEO_BLOCK_ENABLED=true only). */
export function sanctionedVisitor(request: Request) {
  if (env('GEO_BLOCK_ENABLED') !== 'true') return false;
  const country = (request.headers.get('cf-ipcountry') || '').toUpperCase().slice(0, 2);
  const region = (request.headers.get('cf-region-code') || '').toUpperCase().slice(0, 8);
  return SANCTIONED_COUNTRIES.has(country) || Boolean(SANCTIONED_REGIONS[country]?.has(region));
}
