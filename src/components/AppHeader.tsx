import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useTabbarSwap } from '../lib/tabbar-action';
import { createPortal } from 'react-dom';
import { isSoundMuted, setSoundMuted } from '../lib/sound';
import SoundMenu from './SoundMenu';
import { announceSidePanel, onOtherSidePanel } from '../lib/side-panel';
import { openNotifications } from '../lib/alerts-center';
import { BellIcon } from './AlertIcons';
import { motion } from 'motion/react';
import { currentSite, type Site } from '../lib/site';
import { REPOSITORY_URL } from '../lib/repository';
import { landingSite, SWAP_TERMINAL_PATH } from '../lib/landing';

const WORKSPACE_TABS = [
  { id: 'swap', label: 'Swap' },
  // Portfolio and Tracker are separate pages (owner, 26 Nov: no longer combined).
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'tracker', label: 'Tracker' },
  { id: 'activity', label: 'Activity' },
] as const;

/** Labels for the phone tab bar, where the long names do not fit. */
const SHORT_LABELS: Partial<Record<string, string>> = {};

export type WorkspaceTab = (typeof WORKSPACE_TABS)[number]['id'] | 'watchlist' | 'picosafety' | 'wrapped' | 'about';
export type Theme = 'dark' | 'light';

export const WORKSPACE_ROUTES: Record<WorkspaceTab, string> = {
  swap: '/',
  portfolio: '/portfolio',
  tracker: '/tracker',
  watchlist: '/watchlist',
  picosafety: '/picosafety',
  activity: '/activity',
  wrapped: '/wrapped',
  about: '/about',
};

export const WORKSPACE_PAGE_METADATA: Record<WorkspaceTab, { title: string; description: string }> = {
  swap: { title: 'Swap', description: 'Swap tokens on 50+ networks from your own wallet. Stablecoin swaps free, major pairs 0.05%, everything else 0.15%.' },
  portfolio: { title: 'Portfolio', description: 'What your connected wallets hold across EVM networks and Solana, with profit and loss.' },
  watchlist: { title: 'Watchlist', description: 'Keep tokens in lists with live prices, and trade any of them in one click.' },
  tracker: { title: 'Tracker', description: 'Follow any wallet, see its trades as they happen and get an alert on your phone.' },
  picosafety: { title: 'PicoSafety', description: 'A 0–100 safety score for tokens, higher is safer, with each risk in plain words.' },
  activity: { title: 'My Activity', description: 'Swaps and orders from your connected wallets. Export them as CSV.' },
  about: { title: 'About', description: 'PicoSwap: open-source swaps on 50+ networks, from wallets only you control.' },
  wrapped: { title: 'Wrapped 2026', description: 'Your year on PicoSwap: swaps, networks and fees saved.' },
};

// /swap opens Swap, which lives at "/".
const RENAMED_PATHS: Record<string, WorkspaceTab> = { '/swap': 'swap' };

export function workspaceTabFromPath(pathname: string, _site: Site = currentSite()): WorkspaceTab {
  const path = pathname.toLowerCase().replace(/\/$/, '') || '/';
  const match = (Object.entries(WORKSPACE_ROUTES) as [WorkspaceTab, string][]).find(([, route]) => route === path);
  return match?.[0] ?? RENAMED_PATHS[path] ?? 'swap';
}

/** The home tab: Swap. */
export const homeTab = (_site: Site = currentSite()): WorkspaceTab => 'swap';

/** The site a tab lives on (always the one app). */
export function tabSite(_tab: WorkspaceTab): Site | null {
  return 'swap';
}

/** A tab's link. */
export function tabHref(tab: WorkspaceTab, site: Site = currentSite()): string {
  // Desktop: "/" is the landing page and the Swap terminal lives at /swap (lib/landing.ts).
  if (tab === 'swap' && site === 'swap' && landingSite()) return SWAP_TERMINAL_PATH;
  return tab === homeTab(site) ? '/' : WORKSPACE_ROUTES[tab];
}

type SiteNavItem = { key: string; label: string; tab: WorkspaceTab };
/** The header nav: text only, the active one mint with a thin light line under it. */
const SITE_NAV: Record<Site, { items: SiteNavItem[] }> = {
  swap: {
    items: [
      { key: 'swap', label: 'Swap', tab: 'swap' },
      { key: 'watchlist', label: 'Watchlist', tab: 'watchlist' },
      { key: 'tracker', label: 'Tracker', tab: 'tracker' },
      { key: 'picosafety', label: 'PicoSafety', tab: 'picosafety' },
    ],
  },
};

function siteNavActive(item: SiteNavItem, tab: WorkspaceTab) {
  return tab === item.tab;
}

/**
 * Narrow desktops (portrait monitors; owner, 1 Dec): when the logo, the whole nav and the header actions don't fit on one
 * row, the nav gets its own row under them (<html data-nav-stack>, site-swap.css) instead of hiding behind the actions.
 * Every width measured here is the same in both layouts (the nav's from its first item to its last), so it never flips.
 */
function useNavStack(navRef: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const nav = navRef.current;
    const inner = nav?.closest<HTMLElement>('.header-inner');
    const ul = nav?.querySelector('ul');
    if (!nav || !inner || !ul) return undefined;
    const root = document.documentElement;
    const width = (el: Element | null) => (el ? el.getBoundingClientRect().width : 0);
    const check = () => {
      const items = ul.children;
      if (!items.length || getComputedStyle(nav).display === 'none') { delete root.dataset.navStack; return; }
      const first = items[0].getBoundingClientRect();
      const last = items[items.length - 1].getBoundingClientRect();
      const navGap = parseFloat(getComputedStyle(nav).columnGap) || 0;
      const cross = nav.querySelector(':scope > .site-nav-cross');
      const navNeed = last.right - first.left + (cross ? width(cross) + navGap : 0);
      const style = getComputedStyle(inner);
      const room = inner.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      // The actions from their parts (a group laid out as display: contents counts by its children).
      const actions = inner.querySelector<HTMLElement>(':scope > .header-actions');
      // A group laid out as display: contents (the icons on some layouts) measures 0: count its own parts instead.
      const flatten = (els: Element[]): Element[] => els.flatMap((el) => (getComputedStyle(el).display === 'contents' ? flatten([...el.children]) : [el]));
      const parts = actions ? flatten([...actions.children]).filter((el) => width(el) > 0) : [];
      const actionsStyle = actions ? getComputedStyle(actions) : null;
      const actionsNeed = parts.reduce((sum, el) => sum + width(el), 0)
        + (actionsStyle ? (parseFloat(actionsStyle.columnGap) || 0) * Math.max(0, parts.length - 1) + (parseFloat(actionsStyle.paddingLeft) || 0) : 0);
      const need = width(inner.querySelector(':scope > .brand')) + navNeed + actionsNeed + 24;
      if (need > room) root.dataset.navStack = ''; else delete root.dataset.navStack;
    };
    check();
    const observer = new ResizeObserver(check);
    const actions = inner.querySelector(':scope > .header-actions');
    [inner, ul, inner.querySelector(':scope > .brand'), ...(actions ? [...actions.children] : [])].forEach((el) => { if (el) observer.observe(el); });
    // The wallet button mounts after sign-in: watch it too.
    const added = new MutationObserver(() => { if (actions) [...actions.children].forEach((el) => observer.observe(el)); check(); });
    if (actions) added.observe(actions, { childList: true });
    document.fonts?.ready.then(check).catch(() => {});
    return () => { observer.disconnect(); added.disconnect(); delete root.dataset.navStack; };
  }, [navRef]);
}

/**
 * The header nav (desktop and tablet; phones keep their tab bar).
 */
export function SiteNav({ site, tab, onNavigate }: { site: Site; tab: WorkspaceTab; onNavigate: (tab: WorkspaceTab) => void }) {
  const nav = SITE_NAV[site];
  const go = (item: SiteNavItem) => (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (item.tab !== tab) onNavigate(item.tab);
  };
  const navRef = useRef<HTMLElement>(null);
  useNavStack(navRef);
  return (
    <nav className="site-nav" aria-label="Main navigation" ref={navRef}>
      <ul>
        {nav.items.map((item) => {
          const on = siteNavActive(item, tab);
          return (
            <li key={item.key}>
              <a href={tabHref(item.tab, site)} aria-current={on ? 'page' : undefined} onClick={go(item)}>
                {item.label}
                {on && <motion.i layoutId="site-nav-light" className="site-nav-light" transition={{ type: 'spring', stiffness: 420, damping: 34 }} aria-hidden="true" />}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const TAB_ICONS: Record<(typeof WORKSPACE_TABS)[number]['id'], ReactNode> = {
  swap: <path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4m4 4H7" />,
  portfolio: <><path d="M4 7h16v12H4zM8 7V5h8v2" /><path d="M4 12h16" /></>,
  tracker: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3m0 12v3M3 12h3m12 0h3" /><circle cx="12" cy="12" r="8" /></>,
  activity: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
};

type AppHeaderProps = {
  /** Replaces the top navigation (the desktop frame puts its live price tape here; products move to its spine). */
  center?: ReactNode;
  tab: WorkspaceTab;
  onNavigate: (tab: WorkspaceTab) => void;
  theme: Theme;
  onToggleTheme: () => void;
  walletLabel: string;
  walletConnected: boolean;
  onConnectWallet: () => void;
  isLoggedIn: boolean;
  /** The logo: the Swap site's desktop opens the landing page (lib/landing.ts) instead of its home tab. */
  onHome?: () => void;
};

function isActive(id: string, tab: WorkspaceTab) {
  return tab === id;
}

/** Pill nav whose highlight glides to the active (or hovered) item. */
function SlidingNav({ tab, onNavigate, items, className, label, showIcons = false }: {
  tab: WorkspaceTab;
  onNavigate: (tab: WorkspaceTab) => void;
  items: ReadonlyArray<(typeof WORKSPACE_TABS)[number]>;
  className: string;
  label: string;
  showIcons?: boolean;
}) {
  const navRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ x: number; w: number } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const target = hovered ?? items.find(({ id }) => isActive(id, tab))?.id ?? null;

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const button = target ? nav.querySelector<HTMLElement>(`[data-tab="${target}"]`) : null;
      setIndicator(button ? { x: button.offsetLeft, w: button.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [target, items]);

  return (
    <nav ref={navRef} className={className} aria-label={label} onPointerLeave={() => setHovered(null)}>
      <span className="nav-indicator" aria-hidden="true" data-visible={Boolean(indicator)}
        style={indicator ? { transform: `translateX(${indicator.x}px)`, width: indicator.w } : undefined} />
      {items.map(({ id, label: itemLabel }) => (
        <button key={id} type="button" data-tab={id} aria-current={isActive(id, tab) ? 'page' : undefined}
          onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(id); }}
          onClick={() => onNavigate(id)}>
          {showIcons && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TAB_ICONS[id]}</svg>}
          {showIcons ? <span>{SHORT_LABELS[id] ?? itemLabel}</span>
            : SHORT_LABELS[id] ? <><span className="nav-full">{itemLabel}</span><span className="nav-short">{SHORT_LABELS[id]}</span></> : <span>{itemLabel}</span>}
        </button>
      ))}
    </nav>
  );
}

/**
 * Phones (owner, 4 Dec 2026: "super smooth, super easy to navigate"): the same places as the desktop's top menu, one
 * tap each: Swap · PicoSafety · Watchlist · Tracker · More. More opens a sheet from the bottom with the rest (Portfolio,
 * alerts, Docs, source code) and Sound / Theme. On a page reached through More, the fifth slot shows it.
 */
const PICOSAFETY_ICON = <><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><circle cx="11.5" cy="11" r="2.6" /><path d="m13.4 12.9 2.1 2.1" /></>;
const WATCHLIST_ICON = <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z" />;
const PHONE_TABS: Array<{ id: WorkspaceTab; label: string; icon: ReactNode }> = [
  { id: 'swap', label: 'Swap', icon: TAB_ICONS.swap },
  { id: 'picosafety', label: 'Safety', icon: PICOSAFETY_ICON },
  { id: 'watchlist', label: 'Watchlist', icon: WATCHLIST_ICON },
  { id: 'tracker', label: 'Tracker', icon: TAB_ICONS.tracker },
];

/** Phones: Sound and Theme live at the bottom of the More sheet. */
type SheetSettings = { muted: boolean; onToggleSound: () => void; theme: Theme; onToggleTheme: () => void };
type MoreRow = { key: string; label: string; note: string; icon: ReactNode; page?: WorkspaceTab; run?: () => void };

function MobileTabBar({ tab, onNavigate, settings }: { tab: WorkspaceTab; onNavigate: (tab: WorkspaceTab) => void; settings: SheetSettings }) {
  const [open, setOpen] = useState(false);
  // A page can make the Swap slot an action (e.g. "Swap KURO" for the open token).
  const swapAction = useTabbarSwap();
  const icon = (paths: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
  const go = (id: WorkspaceTab) => { setOpen(false); onNavigate(id); };
  const rows: MoreRow[] = [
    { key: 'portfolio', label: 'Portfolio', note: 'What your wallets hold, with PnL', icon: TAB_ICONS.portfolio, run: () => window.dispatchEvent(new Event('picoswap:open-portfolio')) },
    { key: 'notifications', label: 'Notifications', note: 'Push alerts on this phone', icon: <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4a2 2 0 0 0 4 0" />, run: () => openNotifications() },
    { key: 'docs', label: 'Docs', note: 'How PicoSwap works', icon: <><path d="M6 3h9l3 3v15H6z" /><path d="M9 11h6M9 15h6" /></>, run: () => { window.location.href = '/docs'; } },
    { key: 'source', label: 'Source code', note: 'PicoSwap on GitHub', icon: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" /></>, run: () => { window.open(REPOSITORY_URL, '_blank', 'noopener'); } },
  ];
  const onPrimary = PHONE_TABS.some(({ id }) => isActive(id, tab));
  const current = onPrimary ? undefined : rows.find((row) => row.page && isActive(row.page, tab));
  const chevron = <svg className="more-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;

  useEffect(() => { setOpen(false); }, [tab]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <nav className={`tab-bar${open ? ' is-more-open' : ''}`} aria-label="Main navigation">
        {PHONE_TABS.map(({ id, label, icon: paths }) => {
          const on = isActive(id, tab);
          if (id === 'swap' && swapAction && !open) return <button key={id} type="button" data-tab={id} className="is-action" aria-label={swapAction.label} onClick={swapAction.run}>
            {icon(paths)}<span>{swapAction.label}</span>
          </button>;
          return <button key={id} type="button" data-tab={id} aria-current={on ? 'page' : undefined} aria-label={label} onClick={() => go(id)}>
            {icon(paths)}<span>{label}</span>
          </button>;
        })}
        <button type="button" data-tab="more" aria-current={current && !open ? 'page' : undefined} aria-expanded={open} aria-haspopup="dialog"
          aria-label={current ? `${current.label} (more pages)` : 'More pages'} className={open ? 'is-open' : undefined} onClick={() => setOpen((value) => !value)}>
          {current && !open ? icon(current.icon) : icon(<><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>)}
          <span>{current && !open ? current.label : 'More'}</span>
        </button>
      </nav>
      {open && typeof document !== 'undefined' && createPortal(
        <div className="more-layer" onClick={() => setOpen(false)}>
          <div className="more-sheet" role="dialog" aria-label="More pages" onClick={(event) => event.stopPropagation()}>
            <div className="more-group" role="group" aria-label="More">
              {rows.map((row) => (
                <button key={row.key} type="button" aria-current={row.page && tab === row.page ? 'page' : undefined}
                  onClick={() => { if (row.page) go(row.page); else { setOpen(false); row.run?.(); } }}>
                  {icon(row.icon)}
                  <span><strong>{row.label}</strong><small>{row.note}</small></span>
                  {chevron}
                </button>
              ))}
            </div>
            <div className="more-settings" role="group" aria-label="Settings">
              <button type="button" aria-pressed={!settings.muted} onClick={settings.onToggleSound}>
                {icon(<><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" />{settings.muted ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a8 8 0 0 1 0 11" />}</>)}
                <span><strong>Sound</strong><small>{settings.muted ? 'Off' : 'On'}</small></span>
              </button>
              <button type="button" onClick={settings.onToggleTheme}>
                {icon(settings.theme === 'dark' ? <path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z" /> : <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>)}
                <span><strong>Theme</strong><small>{settings.theme === 'dark' ? 'Dark' : 'Light'}</small></span>
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * Phones: Portfolio and Tracker are separate pages (owner, 26 Nov: no longer one "Portfolio & Tracker"
 * with tabs). Their phone layout hides the page heading and puts its own controls (wallet lookup, Following,
 * Notifications) on this top row, so the row stays, showing just the page's name. Hidden from tablet width up.
 */
export function SubNav({ tab }: { tab: WorkspaceTab; onNavigate?: (tab: WorkspaceTab) => void }) {
  const titles: Partial<Record<WorkspaceTab, string>> = { portfolio: 'Portfolio', tracker: 'Tracker' };
  const title = titles[tab];
  if (!title) return null;
  return <div className="sub-nav page-title-row"><h1>{title}</h1></div>;
}

export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>;
}

export function AppHeader({ tab, onNavigate, theme, onToggleTheme, walletLabel, walletConnected, onConnectWallet, center, onHome }: AppHeaderProps) {
  const themeLabel = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  const [scrolled, setScrolled] = useState(false);
  const [muted, setMuted] = useState(false);
  useEffect(() => { setMuted(isSoundMuted()); }, []);
  // Desktop: the sound icon opens the sound menu (all sounds, volume, each sound on or off).
  const [soundMenuOpen, setSoundMenuOpen] = useState(false);
  const soundAnchor = useRef<HTMLDivElement>(null);
  const closeSoundMenu = useCallback(() => setSoundMenuOpen(false), []);
  // One side panel at a time (lib/side-panel): opening Sounds closes Notifications or the wallet menu,
  // and opening one of those closes Sounds.
  useLayoutEffect(() => { if (soundMenuOpen) announceSidePanel('sounds'); }, [soundMenuOpen]);
  useEffect(() => onOtherSidePanel('sounds', () => setSoundMenuOpen(false)), []);
  const soundLabel = muted ? 'Sounds are off · sound settings' : 'Sound settings';
  const items = WORKSPACE_TABS.filter(({ id }) => id !== 'activity'); // Activity opens from the wallet menu (owner, 26 Nov)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <>
      <header className="site-header" data-scrolled={scrolled}>
        <div className="header-inner">
          <button type="button" className="brand" onClick={() => (onHome ? onHome() : onNavigate(homeTab()))} aria-label="PicoSwap home">
            <BrandMark />
            <span>picoswap<span className="brand-dot">.xyz</span></span>
          </button>
          {center ?? <SlidingNav tab={tab} onNavigate={onNavigate} items={items} className="top-nav" label="Main navigation" />}
          <div className="header-actions">
            {/* The icons and wallet. On the desktop this group is exactly as wide as the trading panel under it. */}
            <div className="header-tools">
            {/* Shown to everyone; signed-out visitors get a sign-in prompt in the dialog. */}
            <button className="icon-button header-alerts" type="button" aria-label="Notifications" title="Notifications: phone & desktop" onClick={() => openNotifications()}><BellIcon /></button>
            <div className="sound-menu-anchor" ref={soundAnchor}>
            <button className="icon-button sound-toggle" type="button" aria-haspopup="dialog" aria-expanded={soundMenuOpen} aria-label={soundLabel} title={soundLabel} onClick={() => setSoundMenuOpen((open) => !open)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" />
                {muted ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a8 8 0 0 1 0 11" />}
              </svg>
            </button>
            {soundMenuOpen && <SoundMenu muted={muted} onClose={closeSoundMenu} onMutedChange={(next) => { setSoundMuted(next); setMuted(next); }} />}
            </div>
            {/* Desktop: open PicoSwap on your phone (the QR card, components/PhoneHandoff.tsx). */}
            <button className="icon-button phone-handoff-toggle" type="button" aria-haspopup="dialog" aria-label="Open PicoSwap on your phone" title="Open on your phone"
              onClick={() => window.dispatchEvent(new Event('picoswap:phone-qr'))}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 2.5h8a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5Z" /><path d="M11 18.5h2" />
              </svg>
            </button>
            <button className="icon-button theme-toggle" type="button" onClick={onToggleTheme} aria-label={themeLabel} title={themeLabel}>
              <svg key={theme} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {theme === 'dark'
                  ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>
                  : <path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z" />}
              </svg>
            </button>
            <button className={`wallet-button${walletConnected ? ' is-connected' : ''}`} type="button" onClick={onConnectWallet}>
              {walletConnected && <span className="wallet-avatar" aria-hidden="true" />}
              {/* The proven wallet's short address, else the connected one's, else Connect (wallet model v3). */}
              <span title={walletLabel}>{walletLabel}</span>
            </button>
            </div>
          </div>
        </div>
      </header>
      <MobileTabBar tab={tab} onNavigate={onNavigate}
        settings={{ muted, onToggleSound: () => { setSoundMuted(!muted); setMuted(!muted); }, theme, onToggleTheme }} />
    </>
  );
}
