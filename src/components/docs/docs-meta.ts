/**
 * Docs presentation data: icons, the icon per section, and the popular links on the docs home.
 * Content itself lives in src/content/docs; ids below are entry ids (folder/file).
 */
import type { DocSection } from '../../content.config';

/** Inner SVG markup for a 24×24, stroke-based icon. */
export const ICONS = {
  home: '<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
  start: '<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8z"/>',
  trading: '<path d="M5 8h13l-3.5-3.5"/><path d="M19 16H6l3.5 3.5"/>',
  safety: '<path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  alerts: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5L19 18H5z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  trust: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/><path d="M12 14.5v2"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><path d="M12 16.8v.2"/>',
  external: '<path d="M14 5h5v5"/><path d="M19 5 11 13"/><path d="M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  status: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7 7.5 6 7.5-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
} as const;
export type IconName = keyof typeof ICONS;

export const SECTION_META: Record<DocSection, { icon: IconName }> = {
  'Getting started': { icon: 'start' },
  Trading: { icon: 'trading' },
  'Safety & discovery': { icon: 'safety' },
  'Alerts & community': { icon: 'alerts' },
  'Trust & security': { icon: 'trust' },
  Help: { icon: 'help' },
};

/** Shown as quick links under the search on the docs home. */
export const POPULAR = ['trading/swaps', 'safety-and-discovery/picosafety', 'trading/fees', 'getting-started/connect-and-sign-in', 'help/troubleshooting'];

/**
 * The ## and ### headings of a Markdown page, with the same ids Astro gives them (github-slugger rules: lower case, spaces
 * to hyphens, punctuation dropped). Feeds the docs search window, so a search can land on a section, not just a page.
 */
export function docHeadings(markdown: string): Array<{ text: string; slug: string }> {
  const seen = new Map<string, number>();
  const out: Array<{ text: string; slug: string }> = [];
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const match = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const text = match[2].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim();
    const base = text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    out.push({ text, slug: count ? `${base}-${count}` : base });
  }
  return out;
}
