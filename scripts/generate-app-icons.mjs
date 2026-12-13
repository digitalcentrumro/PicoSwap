// Generates the installable-app icons in public/icons from the PicoSwap mark (run: node scripts/generate-app-icons.mjs).
// "any" icons have rounded corners; "maskable" icons fill the square and keep the mark inside the 80% safe zone.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const mark = (scale, x, y = x) => `
  <g transform="translate(${x} ${y}) scale(${scale})">
    <path d="M19 43 29 20" stroke="#7CEBB0" stroke-width="7" stroke-linecap="round" />
    <path d="M31 43 41 20" stroke="#9AF3C2" stroke-width="7" stroke-linecap="round" />
    <path d="M43 43 49 29" stroke="#53C98A" stroke-width="7" stroke-linecap="round" />
  </g>`;
const any = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="14" fill="#0C1010" />${mark(1, 0)}</svg>`;
// Mark scaled to ~70% and centered, background to the edges.
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" fill="#0C1010" />${mark(0.7, 8.2, 9.95)}</svg>`;

mkdirSync('public/icons', { recursive: true });
const render = (svg, size, file) => writeFileSync(`public/icons/${file}`, new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());
render(any, 192, 'icon-192.png');
render(any, 512, 'icon-512.png');
render(maskable, 512, 'icon-maskable-512.png');
render(maskable, 180, 'apple-touch-icon.png');
// Farcaster mini app: 1024x1024 PNG with no transparency (full-bleed square), and a 200x200 splash image.
render(maskable, 1024, 'icon-1024.png');
render(maskable, 200, 'splash-200.png');
console.log('Icons written to public/icons');
