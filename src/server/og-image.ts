import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

/**
 * Server-made 1200x630 share images (link previews on X, Telegram, Discord) in the same look as the in-app
 * canvas cards (src/lib/share-card.ts): dark canvas, mint glow, PicoSwap mark. Rendered with satori → SVG →
 * resvg → PNG. Fonts are bundled TTFs in assets/og-fonts (Instrument Sans, Geist Mono; SIL OFL).
 */
export const OG_W = 1200;
export const OG_H = 630;
const C = { bg: '#070b0a', text: '#eef6f2', text2: '#a2b3ab', text3: '#66776f', mint: '#a4f2ca', line: 'rgba(164, 242, 202, 0.18)' };
export const BAND_COLORS = { good: '#7ff0b4', caution: '#f6c76b', risky: '#ff8b84', unknown: '#66776f' } as const;

type Node = { type: string; props: Record<string, unknown> & { style?: Record<string, unknown>; children?: unknown } };
export const h = (type: string, style: Record<string, unknown>, ...children: unknown[]): Node =>
  ({ type, props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children } });

let fonts: Promise<Array<{ name: string; data: Buffer; weight: 500 | 700; style: 'normal' }>> | null = null;
function loadFonts() {
  const dir = join(process.cwd(), 'assets', 'og-fonts');
  fonts ??= Promise.all([
    readFile(join(dir, 'InstrumentSans-500.ttf')).then((data) => ({ name: 'Instrument Sans', data, weight: 500 as const, style: 'normal' as const })),
    readFile(join(dir, 'InstrumentSans-700.ttf')).then((data) => ({ name: 'Instrument Sans', data, weight: 700 as const, style: 'normal' as const })),
    readFile(join(dir, 'GeistMono-500.ttf')).then((data) => ({ name: 'Geist Mono', data, weight: 500 as const, style: 'normal' as const })),
  ]).catch((error) => { fonts = null; throw error; });
  return fonts;
}

const LOGO_SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30" viewBox="0 0 40 30"><g fill="#a4f2ca" transform="skewX(-22)"><rect x="18" y="9" width="7" height="20" rx="3.5"/><rect x="28" y="1" width="7" height="28" rx="3.5"/><rect x="38" y="14" width="7" height="15" rx="3.5"/></g></svg>').toString('base64')}`;

/** Card frame: background glow, grid feel, logo top-left, optional footer line bottom-left. */
export function frame(content: Node, footer: string, accent = 'rgba(164, 242, 202, 0.18)'): Node {
  return h('div', {
    width: OG_W, height: OG_H, boxSizing: 'border-box', flexDirection: 'column', justifyContent: 'space-between', padding: '52px 64px',
    backgroundColor: C.bg, color: C.text, fontFamily: 'Instrument Sans',
    backgroundImage: `radial-gradient(circle at 15% -10%, ${accent}, rgba(7,11,10,0) 55%), radial-gradient(circle at 100% 110%, rgba(63,214,192,0.12), rgba(7,11,10,0) 50%)`,
    // Square, fully opaque edges: rounded transparent corners show up white in Telegram, X and Discord previews,
    // which add their own rounding anyway.
    overflow: 'hidden',
  },
    h('div', { alignItems: 'center', gap: 12 },
      { type: 'img', props: { src: LOGO_SVG, width: 40, height: 30 } },
      h('div', { fontSize: 28, fontWeight: 700, letterSpacing: -1.5 }, h('span', {}, 'picoswap'), h('span', { color: C.mint }, '.xyz')),
    ),
    h('div', { width: '100%', flexGrow: 1, alignItems: 'center' }, content),
    h('div', { fontSize: 22, color: C.text3, fontFamily: 'Geist Mono' }, footer),
  );
}

export const colors = C;

export async function renderPng(tree: Node): Promise<Buffer> {
  const svg = await satori(tree as never, { width: OG_W, height: OG_H, fonts: await loadFonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: OG_W } }).render().asPng();
}

export function pngResponse(png: Buffer, maxAgeSeconds: number) {
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${maxAgeSeconds}, s-maxage=${maxAgeSeconds}` } });
}
