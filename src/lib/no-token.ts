/**
 * PicoSwap has no token at the moment (owner, 5 Dec 2026: one may launch later, so never write that it never will).
 * Shared copy, shown when a token uses PicoSwap's name, and a matcher for such tokens.
 */
export const NO_TOKEN_SHORT = 'PicoSwap has no token at the moment. This one is not ours.';
export const NO_TOKEN_LONG = 'PicoSwap has no token at the moment. Any token using the PicoSwap or PICO name today is not ours.';
/** One line, for wide banners. */
export const NO_TOKEN_BANNER = 'PicoSwap has no token at the moment. Any token using our name today is not ours.';

/** True for search terms or token names/symbols that look like a "PicoSwap" token. */
export function looksLikePicoToken(...values: Array<string | null | undefined>) {
  return values.some((value) => {
    const text = (value || '').trim().toLowerCase().replace(/^\$/, '');
    return text.length >= 4 && (text.includes('picoswap') || text.includes('pico swap') || /^pico\b/.test(text) || text === 'pico');
  });
}
