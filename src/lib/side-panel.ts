/**
 * The header's side panels (Notifications, Sounds, the wallet menu) as one family (owner, 25 Nov): only one
 * is open at a time, so opening one closes the other; on the framed desktop the header stays usable while a panel is
 * open (its icons switch panels), and a click outside the panel closes it. Plain window events: the panels live in
 * different components (AlertsCenter, AppHeader, SwapWorkspace).
 */
export type SidePanelId = 'notifications' | 'sounds' | 'wallet';

const OPENED = 'picoswap:side-panel-opened';

let switchTimer = 0;

/**
 * Tell the other panels this one just opened (they close). Call it before the new panel is painted (in the click
 * handler, or a layout effect). Switching from one panel to another marks the page for a moment (data-side-switch on
 * <html>), so the new panel appears in place and the dim stays put, instead of the panel sliding in again and the
 * page brightening and dimming, which looked like the app reloading (owner, 25 Nov). Only the animations' length is
 * set to zero, never their name: renaming an animation would restart it once the mark is gone.
 */
const PANEL_SELECTOR: Record<SidePanelId, string> = {
  notifications: 'dialog.tk-notify-dialog[open]',
  sounds: '.wallet-pop.sound-menu',
  wallet: '.wallet-pop:not(.sound-menu)',
};

export function announceSidePanel(id: SidePanelId) {
  // Another panel still open (the new one may not be in the page yet): this is a switch.
  const switching = (Object.keys(PANEL_SELECTOR) as SidePanelId[]).some((other) => other !== id && document.querySelector(PANEL_SELECTOR[other]));
  if (switching) {
    const root = document.documentElement;
    root.dataset.sideSwitch = '';
    window.clearTimeout(switchTimer);
    switchTimer = window.setTimeout(() => { delete root.dataset.sideSwitch; }, 600);
  }
  window.dispatchEvent(new CustomEvent<SidePanelId>(OPENED, { detail: id }));
}

/** Runs `close` whenever a different panel opens. */
export function onOtherSidePanel(id: SidePanelId, close: () => void) {
  const listener = (event: Event) => { if ((event as CustomEvent<SidePanelId>).detail !== id) close(); };
  window.addEventListener(OPENED, listener);
  return () => window.removeEventListener(OPENED, listener);
}

/** The framed desktop (Deck at 861px and wider): panels sit beside the header instead of covering the whole screen. */
export function framedDesk() {
  return typeof window !== 'undefined' && document.documentElement.dataset.desk === 'deck' && window.matchMedia('(min-width: 861px)').matches;
}
