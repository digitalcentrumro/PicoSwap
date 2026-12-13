import type { APIRoute } from 'astro';
import { siteOrigins } from '../lib/site';

export const prerender = false;

export const GET: APIRoute = ({ url }) => {
  const body = ['User-agent: *', 'Disallow: /api/', 'Disallow: /activity', '', `Sitemap: ${siteOrigins(url).swap}/sitemap.xml`, ''].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
};
