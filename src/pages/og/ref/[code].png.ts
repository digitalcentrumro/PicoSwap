import type { APIRoute } from 'astro';
import { publicUrl } from '../../../lib/site';
import { database, ensureDatabaseSchema } from '../../../server/db';
import { cached } from '../../../server/redis';
import { colors as C, frame, h, pngResponse, renderPng } from '../../../server/og-image';


export const prerender = false;

/** Personal invite preview for /…?ref=PICO-XXXXXXXXXX links. Unknown codes fall back to the generic invite card. */
export const GET: APIRoute = async ({ params, redirect }) => {
  const code = String(params.code || '').toUpperCase();
  if (!/^PICO-[A-F0-9]{10}$/.test(code)) return redirect('/og/referral.png', 302);
  const db = database();
  if (!db) return redirect('/og/referral.png', 302);
  try {
    await ensureDatabaseSchema();
    const known = await cached(`og-ref-known:${code}`, 3600, async () => (await db.query('SELECT 1 FROM pico_referral_profiles WHERE referral_id=$1', [code])).rowCount! > 0);
    if (!known) return redirect('/og/referral.png', 302);
    const base64 = await cached(`og-ref:v9:${code}`, 24 * 3600, async () => {
      const tree = frame(
        h('div', { flexDirection: 'column', gap: 18 },
          h('div', { fontSize: 30, color: C.mint, fontWeight: 700 }, 'You’re invited'),
          h('div', { fontSize: 74, fontWeight: 700, letterSpacing: -3, lineHeight: 1.02, maxWidth: 980 }, 'Swap with me on PicoSwap'),
          h('div', { fontSize: 34, color: C.text2, maxWidth: 960 }, 'Swaps on 50+ networks, from your own wallet.'),
          h('div', { marginTop: 8, alignSelf: 'flex-start', padding: '10px 22px', borderRadius: 999, border: `1px solid ${C.mint}`, color: C.mint, fontFamily: 'Geist Mono', fontSize: 28 }, code),
        ),
        `${new URL(publicUrl('/')).host} · non-custodial`,
      );
      return (await renderPng(tree)).toString('base64');
    });
    return pngResponse(Buffer.from(base64, 'base64'), 3600);
  } catch {
    return redirect('/og/referral.png', 302);
  }
};
