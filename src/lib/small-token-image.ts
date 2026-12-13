/**
 * Dexscreener's image links ask for 800×800 pictures that the app shows at 38 px (up to ~450 KB each, 2+ MB on Launches).
 * Their image server also makes 128×128 copies (6 KB), which stay sharp up to 64 px on high-density screens. It only
 * accepts some sizes (64, 128 and 800 work; 96, 200 and 400 return an error), so keep 128.
 */
export function smallTokenImage<T extends string | null | undefined>(url: T): T {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'cdn.dexscreener.com' || !parsed.pathname.startsWith('/cms/images/')) return url;
    parsed.searchParams.set('width', '128');
    parsed.searchParams.set('height', '128');
    parsed.searchParams.set('quality', '80');
    parsed.searchParams.set('format', 'auto');
    return parsed.toString() as T;
  } catch {
    return url;
  }
}
