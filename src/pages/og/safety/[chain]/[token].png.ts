import type { APIRoute } from 'astro';
import { publicUrl } from '../../../../lib/site';
import { cached, sharedRateLimit } from '../../../../server/redis';
import { clientIp } from '../../../../server/client-ip';
import { BAND_COLORS, colors as C, frame, h, pngResponse, renderPng } from '../../../../server/og-image';
import { formatCompactUsd, formatPrice, safetySummary } from '../../../../server/safety-summary';

export const prerender = false;

/** PicoSafety score card for one token, used as the link preview. */
export const GET: APIRoute = async ({ params, redirect, request, clientAddress }) => {
  const chainId = Number(params.chain);
  const token = String(params.token || '');
  if (!Number.isSafeInteger(chainId) || !token || token.length > 64) return redirect('/og/picosafety.png', 302);
  try {
    // Only 0x addresses are case-insensitive: Solana mints keep their case, so a case variant can't overwrite a real
    // token's card (review X3). A miss costs GoPlus and RPC calls shared with PicoSafety, so it is rate-limited (X2).
    const key = token.startsWith('0x') ? token.toLowerCase() : token;
    const base64 = await cached(`og-safety:v6:${chainId}:${key}`, 10 * 60, async () => {
      if (await sharedRateLimit('og-safety', clientIp(request, clientAddress), 20, 60) || await sharedRateLimit('og-safety-all', 'all', 30, 60)) throw new Error('busy');
      const s = await safetySummary(chainId, token);
      if (!s) throw new Error('unsupported token');
      const bandColor = BAND_COLORS[s.band];
      const stat = (label: string, value: string) => h('div', { flexDirection: 'column', gap: 4 },
        h('div', { fontSize: 20, color: C.text3, textTransform: 'uppercase', letterSpacing: 1.5 }, label),
        h('div', { fontSize: 32, fontFamily: 'Geist Mono' }, value));
      const tree = frame(
        h('div', { width: '100%', justifyContent: 'space-between', alignItems: 'center', gap: 40 },
          h('div', { flexDirection: 'column', gap: 16, flexGrow: 1, flexShrink: 1, minWidth: 0 },
            h('div', { fontSize: 26, color: C.text2 }, `PicoSafety · ${s.chainLabel}`),
            h('div', { fontSize: 68, fontWeight: 700, letterSpacing: -2.5, lineHeight: 1.05 }, (s.symbol ? `$${s.symbol}` : s.name).slice(0, 18)),
            h('div', { flexDirection: 'column', gap: 8 },
              // Red flags only; otherwise how many token checks passed (softer findings stay in the full report).
              ...(s.alarms.length
                ? s.alarms.slice(0, 2).map((alarm) => h('div', { fontSize: 26, color: BAND_COLORS.risky }, `• ${alarm.label.slice(0, 60)}`))
                : [h('div', { fontSize: 26, color: s.band === 'good' ? BAND_COLORS.good : C.text2 }, s.checks ? `• ${s.checks.passed}/${s.checks.run} checks passed` : s.band === 'unknown' ? 'Not enough data to score this token' : 'No red flags reported')]),
            ),
            h('div', { gap: 40, marginTop: 8 }, stat('Price', formatPrice(s.priceUsd)), stat('Liquidity', formatCompactUsd(s.liquidityUsd)), stat('24h volume', formatCompactUsd(s.volume24hUsd))),
          ),
          h('div', { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: 270, height: 270, flexShrink: 0, borderRadius: 999, border: `10px solid ${bandColor}`, gap: 4 },
            h('div', { fontSize: 112, fontWeight: 700, fontFamily: 'Geist Mono', color: bandColor, lineHeight: 1 }, s.score == null ? '—' : String(s.score)),
            h('div', { fontSize: 28, color: bandColor, fontWeight: 700 }, s.bandLabel),
          ),
        ),
        `Check any token at ${new URL(publicUrl('/')).host}/picosafety · not financial advice`,
        `${bandColor}33`,
      );
      return (await renderPng(tree)).toString('base64');
    });
    return pngResponse(Buffer.from(base64, 'base64'), 600);
  } catch {
    return redirect('/og/picosafety.png', 302);
  }
};
