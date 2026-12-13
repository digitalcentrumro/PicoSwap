import type { MouseEvent as ReactMouseEvent } from 'react';
import type { WorkspaceTab } from './AppHeader';

/**
 * The header nav of the one app (owner, 4 Dec 2026: one domain, one look; every desktop page uses the landing layout).
 * Text links; the page you're on is mint with a thin line under it (no pills). Pages open in the app without a reload;
 * Docs is its own page in the same look.
 */
const ITEMS: Array<{ label: string; tab?: WorkspaceTab; href: string }> = [
  { label: 'Swap', tab: 'swap', href: '/' },
  { label: 'PicoSafety', tab: 'picosafety', href: '/picosafety' },
  { label: 'Watchlist', tab: 'watchlist', href: '/watchlist' },
  { label: 'Tracker', tab: 'tracker', href: '/tracker' },
  { label: 'Docs', href: '/docs' },
];

export default function LandingNav({ onNavigate, tab }: { onNavigate: (tab: WorkspaceTab) => void; tab?: WorkspaceTab | 'docs' }) {
  const go = (next: WorkspaceTab) => (event: ReactMouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(next);
  };
  return (
    <nav className="lp-nav" aria-label="Main navigation">
      {ITEMS.map((item) => {
        const active = item.tab ? item.tab === tab : tab === 'docs' && item.label === 'Docs';
        return (
          <a key={item.label} href={item.href} aria-current={active ? 'page' : undefined} className={active ? 'is-active' : undefined}
            onClick={item.tab ? go(item.tab) : undefined}>{item.label}</a>
        );
      })}
    </nav>
  );
}
