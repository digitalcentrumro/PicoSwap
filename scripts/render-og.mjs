// Renders the static social preview images in public/og/ (1200x630 PNG).
// Run after changing copy or design: `node scripts/render-og.mjs`. Not part of the build.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = process.cwd();
const fontFiles = ['InstrumentSans-500.ttf', 'InstrumentSans-700.ttf'].map((file) => resolve(root, 'scripts/og-assets', file));

const escape = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function card({ eyebrow, title, accent, body, chips }) {
  const chipRow = chips.map((chip, index) => {
    const x = 72 + chips.slice(0, index).reduce((sum, c) => sum + c.length * 11.5 + 56, 0);
    const w = chip.length * 11.5 + 40;
    return `<rect x="${x}" y="500" width="${w}" height="46" rx="23" fill="rgba(164,242,202,0.10)" stroke="rgba(164,242,202,0.28)"/>
      <text x="${x + w / 2}" y="530" text-anchor="middle" font-size="19" font-weight="500" fill="#c9f7e0">${escape(chip)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Instrument Sans">
  <defs>
    <radialGradient id="a" cx="15%" cy="-10%" r="75%"><stop offset="0" stop-color="#a4f2ca" stop-opacity=".22"/><stop offset="1" stop-color="#070b0a" stop-opacity="0"/></radialGradient>
    <radialGradient id="b" cx="100%" cy="110%" r="65%"><stop offset="0" stop-color="#3fd6c0" stop-opacity=".16"/><stop offset="1" stop-color="#070b0a" stop-opacity="0"/></radialGradient>
    <pattern id="g" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#a4f2ca" stroke-opacity=".05"/></pattern>
  </defs>
  <rect width="1200" height="630" fill="#070b0a"/>
  <rect width="1200" height="630" fill="url(#g)"/>
  <rect width="1200" height="630" fill="url(#a)"/>
  <rect width="1200" height="630" fill="url(#b)"/>
  <g transform="translate(72 58) skewX(-22)" fill="#a4f2ca">
    <rect x="12" y="8" width="7" height="22" rx="3.5"/><rect x="22" y="0" width="7" height="30" rx="3.5"/><rect x="32" y="14" width="7" height="16" rx="3.5"/>
  </g>
  <text x="122" y="86" font-size="32" font-weight="700" letter-spacing="-1.6" fill="#eef6f2">picoswap<tspan fill="#a4f2ca">.xyz</tspan></text>
  <text x="72" y="196" font-size="20" font-weight="700" letter-spacing="3" fill="#a4f2ca">${escape(eyebrow.toUpperCase())}</text>
  <text x="72" y="290" font-size="76" font-weight="700" letter-spacing="-3" fill="#eef6f2">${escape(title)}</text>
  <text x="72" y="378" font-size="76" font-weight="700" letter-spacing="-3" fill="#a4f2ca">${escape(accent)}</text>
  <text x="72" y="444" font-size="26" font-weight="500" fill="#a2b3ab">${escape(body)}</text>
  ${chipRow}
</svg>`;
}

const cards = {
  default: { eyebrow: 'Swap any token, any chain', title: 'Swap anything,', accent: 'anywhere.', body: 'Best-price routing across Bitcoin, Solana and 25+ EVM chains.', chips: ['0.2% fee', 'Half paid back in USDC', 'Safety check on every token'] },
  referral: { eyebrow: "You're invited", title: 'Swap with me on', accent: 'PicoSwap.', body: 'Join through this link and your swap volume counts 1.5× toward Rewards.', chips: ['1.5× Rewards boost', 'USDC paid monthly', 'Any chain'] },
  picosafety: { eyebrow: 'PicoSafety', title: 'Check a token', accent: 'before you buy.', body: 'Holder concentration, LP locks, honeypot and tax checks on every chain.', chips: ['Free', 'Solana + EVM', 'Shareable reports'] },
  earn: { eyebrow: 'PicoSwap Earn', title: 'Earn when you swap.', accent: 'Earn when you refer.', body: 'Half of every fee goes back to traders. Referrers earn 40% of PicoSwap’s cut.', chips: ['USDC on Base', 'For life', 'Public payouts'] },
  launches: { eyebrow: 'Launches', title: 'Fresh tokens,', accent: 'screened.', body: 'New pairs, takeovers and boosts across chains, with a safety badge on each.', chips: ['Live from DEX Screener', 'Hide risky tokens'] },
};

await mkdir(resolve(root, 'public/og'), { recursive: true });
for (const [name, content] of Object.entries(cards)) {
  const png = new Resvg(card(content), { font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'Instrument Sans' } }).render().asPng();
  await writeFile(resolve(root, `public/og/${name}.png`), png);
  console.log(`public/og/${name}.png ${png.length} bytes`);
}
