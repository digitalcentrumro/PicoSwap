import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * Farcaster mini app manifest. The account association (header, payload, signature) proves the domain belongs to
 * the owner's Farcaster account; create it once with Farcaster's manifest tool for picoswap.xyz (app.picoswap.xyz was
 * removed on 4 Dec 2026, so an association signed for it no longer matches) and paste the
 * three values into FARCASTER_ASSOCIATION_HEADER / _PAYLOAD / _SIGNATURE. Until they're set the manifest is served
 * without the association: Farcaster's signing flow fetches the manifest first, so a 404 here made signing fail
 * ("Error fetching manifest").
 */
export const GET: APIRoute = () => {
  const header = (process.env.FARCASTER_ASSOCIATION_HEADER || '').trim();
  const payload = (process.env.FARCASTER_ASSOCIATION_PAYLOAD || '').trim();
  const signature = (process.env.FARCASTER_ASSOCIATION_SIGNATURE || '').trim();
  const origin = 'https://picoswap.xyz';
  return Response.json({
    ...(header && payload && signature ? { accountAssociation: { header, payload, signature } } : {}),
    miniapp: {
      version: '1',
      name: 'PicoSwap',
      iconUrl: `${origin}/icons/icon-1024.png`,
      homeUrl: `${origin}/`,
      imageUrl: `${origin}/og/miniapp.png`,
      buttonTitle: 'Open PicoSwap',
      splashImageUrl: `${origin}/icons/splash-200.png`,
      splashBackgroundColor: '#070b0a',
      subtitle: 'Swaps on 50+ networks',
      description: 'Swap and bridge across 50+ networks, trade perps, set limit orders and DCA. Non-custodial.',
      primaryCategory: 'finance',
      tags: ['swap', 'bridge', 'perps', 'defi', 'solana'],
      heroImageUrl: `${origin}/og/default.png`,
      tagline: 'Swap any token, low fees',
      ogTitle: 'PicoSwap',
      ogDescription: 'Swap tokens on 50+ networks. Stablecoin swaps free, major pairs 0.05%.',
      ogImageUrl: `${origin}/og/default.png`,
      requiredChains: ['eip155:8453'],
    },
  }, { headers: { 'Cache-Control': header && payload && signature ? 'public, max-age=3600' : 'no-store', 'Access-Control-Allow-Origin': '*' } });
};
