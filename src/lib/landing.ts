import { currentSite } from './site';

/**
 * The landing page (design v2). On a desktop, "/" is the landing page with a working Swap / Limit / DCA ticket in the
 * hero; users swap from there (old /swap links redirect to "/" with their query). Phones keep Swap at "/".
 */
export const SWAP_TERMINAL_PATH = '/';

/** True where "/" is the landing page: the Swap site, on a desktop. */
export function landingSite(): boolean {
  if (typeof window === 'undefined') return false;
  // Phones too (owner, 4 Dec 2026: the mobile phase): one Swap page on every screen.
  return currentSite() === 'swap';
}

/** True when this URL path is the landing page. */
export function isLandingPath(pathname: string): boolean {
  return landingSite() && (pathname.replace(/\/+$/, '') || '/') === '/';
}
