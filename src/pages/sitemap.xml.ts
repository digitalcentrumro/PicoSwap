import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { siteOrigins } from '../lib/site';

export const prerender = false;

/** Every public page, for search engines. Wallet-only views (Activity) are left out. */
const PAGES = ['swap', 'picosafety', 'portfolio', 'tracker', 'watchlist', 'wrapped', 'about'];
const DAILY = new Set(['swap']);
const xmlEscape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const GET: APIRoute = async ({ url }) => {
  const origin = siteOrigins(url).swap;
  const docs = ['docs', ...(await getCollection('docs')).map((entry) => `docs/${entry.id}`)];
  const pages = [...PAGES, ...docs];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((page) => `  <url><loc>${xmlEscape(`${origin}/${page === 'swap' ? '' : page}`)}</loc><changefreq>${DAILY.has(page) ? 'daily' : 'weekly'}</changefreq></url>`).join('\n')}
</urlset>
`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
};
