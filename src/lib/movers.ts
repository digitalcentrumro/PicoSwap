/**
 * The movers bar's shared pieces. The server keeps the list fresh in the background (server/movers.ts) and writes it
 * into every page (`#pico-movers`), so the bar is full on the first frame: no "Loading…" for anyone. After that it
 * updates from /api/movers.
 */
import type { SwapMovers } from '../server/movers';

export type EmbeddedMovers = { swap: SwapMovers | null };

/** The list the server wrote into the page (read once). */
let embedded: EmbeddedMovers | undefined;
export function embeddedMovers(): EmbeddedMovers {
  if (embedded) return embedded;
  embedded = { swap: null };
  if (typeof document === 'undefined') return embedded;
  try {
    const raw = document.getElementById('pico-movers')?.textContent;
    if (raw) embedded = { swap: null, ...(JSON.parse(raw) as Partial<EmbeddedMovers>) };
  } catch { /* none: the bar loads its list */ }
  return embedded;
}

/** JSON safe to put inside a <script> tag. */
export const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
