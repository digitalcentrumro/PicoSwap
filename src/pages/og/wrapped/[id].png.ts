import type { APIRoute } from 'astro';
import { publicUrl } from '../../../lib/site';
import { cached } from '../../../server/redis';
import { colors as C, frame, h, pngResponse, renderPng } from '../../../server/og-image';
import { WRAPPED_YEAR } from '../../../server/wrapped';

export const prerender = false;

/**
 * Link preview for PicoSwap Wrapped: the generic Wrapped card for any id (public profiles and usernames were removed,
 * wallet model v3, 4 Dec 2026).
 */
export const GET: APIRoute = async ({ redirect }) => {
  try {
    const base64 = await cached('og-wrapped:v3:year', 24 * 3600, async () => {
      const tree = frame(
        h('div', { flexDirection: 'column', gap: 22 },
          h('div', { fontSize: 30, color: C.mint, fontWeight: 700 }, `PicoSwap Wrapped ${WRAPPED_YEAR}`),
          h('div', { fontSize: 72, fontWeight: 700, letterSpacing: -3, lineHeight: 1.02, maxWidth: 1000 }, 'Your year on-chain, in one card'),
          h('div', { fontSize: 34, color: C.text2, maxWidth: 960 }, 'Volume, chains, best swap and fees saved.'),
        ),
        `${new URL(publicUrl('/')).host}/wrapped`,
      );
      return (await renderPng(tree)).toString('base64');
    });
    return pngResponse(Buffer.from(base64, 'base64'), 3600);
  } catch {
    return redirect('/og/default.png', 302);
  }
};
