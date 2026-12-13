import type { APIRoute } from 'astro';

export const prerender = false;

/** The installable app (PWA). The id stays "/swap" so apps already installed are updated, not duplicated. */
const ICONS = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];
const shortcut = (name: string, url: string) => ({ name, url, icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] });

export const GET: APIRoute = () => {
  const body = {
    name: 'PicoSwap',
    short_name: 'PicoSwap',
    description: 'Swap tokens on 50+ networks from your own wallet and check any token\'s risk.',
    id: '/swap',
    start_url: '/swap?src=pwa',
    shortcuts: [shortcut('Swap', '/swap?src=pwa'), shortcut('PicoSafety', '/picosafety?src=pwa'), shortcut('Watchlist', '/watchlist?src=pwa')],
    scope: '/',
    display: 'standalone',
    background_color: '#0c1010',
    theme_color: '#0c1010',
    categories: ['finance'],
    icons: ICONS,
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });
};
