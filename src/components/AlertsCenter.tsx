import { useEffect, useRef, useState, type MouseEvent } from 'react';
import PushPanel from './PushPanel';
import { useToast } from './ToastProvider';
import { BellIcon } from './AlertIcons';
import {
  alertsCenterMounted, browserAlertsOn, onBrowserAlertsChange, onOpenNotifications, setBrowserAlerts, setNotificationsOpen,
  type NotificationsTab,
} from '../lib/alerts-center';
import { announceSidePanel, framedDesk, onOtherSidePanel } from '../lib/side-panel';

/** Browser pop-up alerts on/off, kept in sync across the app. */
export function useBrowserAlerts() {
  const [on, setOn] = useState(browserAlertsOn);
  useEffect(() => onBrowserAlertsChange(() => setOn(browserAlertsOn())), []);
  return on;
}

// A click on the dialog element itself is a click on its backdrop only while it blocks the page (phones); on the framed
// desktop it's empty space inside the panel, and the dim layer handles outside clicks.
const closeOnBackdrop = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget && event.currentTarget.matches(':modal')) event.currentTarget.close(); };

/** Before a wallet is proven: alerts belong to a wallet (wallet model v3), so connect and verify one first. */
function SignInPrompt({ onSignIn, label, close }: { onSignIn: () => void; label: string; close: () => void }) {
  return (
    <div className="tk-notify-body alerts-signin">
      <strong>Connect to use alerts</strong>
      <p className="tk-notify-hint">Get an alert when a wallet you follow trades.</p>
      <button type="button" className="primary-button" onClick={() => { close(); onSignIn(); }}>{label}</button>
    </div>
  );
}

/**
 * The app-wide Notifications dialog, mounted once: where alerts reach you, instantly (browser, phone & desktop push).
 * Opened with openNotifications() from any page. (Token alerts were removed on 4 Dec 2026, owner.)
 */
export default function AlertsCenter({ signedIn, onSignIn, signInLabel = 'Connect' }: { signedIn: boolean; onSignIn: () => void; signInLabel?: string }) {
  const notify = useToast();
  const notifyDialog = useRef<HTMLDialogElement>(null);
  const [notifyTab, setNotifyTab] = useState<NotificationsTab>('channels');
  const [notifyOpen, setNotifyOpen] = useState(false);

  /** Opens a dialog with the focus on the dialog itself, not on its first button: showModal() would focus the Close ✕,
   *  which phones then show as highlighted. Tab still moves through the buttons from there. On the framed desktop it
   *  opens without blocking the page (show(), not showModal()), so the header's icons keep working while it's open
   *  (owner, 25 Nov); a dim layer under the header (below) closes it when clicked. */
  function openDialog(dialog: HTMLDialogElement | null) {
    if (!dialog || dialog.open) return;
    if (framedDesk()) dialog.show(); else dialog.showModal();
    dialog.tabIndex = -1;
    dialog.focus({ preventScroll: true });
  }
  function showNotifications(tab: NotificationsTab) {
    // Announce first: it notes a switch (no slide-in replay) and closes the open panel (Sounds, wallet).
    announceSidePanel('notifications');
    setNotifyTab(tab); setNotifyOpen(true);
    openDialog(notifyDialog.current);
  }
  const closeAll = () => { notifyDialog.current?.close(); };
  useEffect(() => {
    // Asked to open while already open (its header icon pressed again, without a token to prefill): close it instead.
    const offNotifications = onOpenNotifications((tab) => { if (notifyDialog.current?.open) notifyDialog.current.close(); else showNotifications(tab); });
    const unmount = alertsCenterMounted();
    // Another side panel (Sounds, the wallet menu) opened: make room for it.
    const offNotifyPanel = onOtherSidePanel('notifications', () => notifyDialog.current?.close());
    return () => { offNotifications(); unmount(); offNotifyPanel(); };
  }, []);
  // Tell the Account window (it comes back when this closes, if it opened this).
  useEffect(() => { setNotificationsOpen(notifyOpen); }, [notifyOpen]);
  // A dialog opened without blocking the page doesn't close on Esc by itself.
  const sideOpen = notifyOpen;
  useEffect(() => {
    if (!sideOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeAll(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sideOpen]);

  const desktopAlerts = useBrowserAlerts();

  async function toggleBrowserAlerts(on: boolean) {
    if (!on) { setBrowserAlerts(false); return; }
    if (typeof Notification === 'undefined') { notify('This browser can’t show notifications.', 'error'); return; }
    if (Notification.permission === 'denied') { notify('Notifications are blocked. Allow them in your browser settings.', 'error'); return; }
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') { notify('Allow notifications to turn on browser alerts.', 'info'); return; }
    setBrowserAlerts(true);
    try { new Notification('PicoSwap alerts are on', { body: 'You’ll see a pop-up here while PicoSwap is open.', icon: '/favicon.svg' }); } catch { /* ignore */ }
  }

  return (
    <>
      {/* Framed desktop: the dim layer under the header; a click on it (outside the panel) closes the panel. */}
      {sideOpen && framedDesk() && <button type="button" className="side-panel-scrim" aria-label="Close" tabIndex={-1} onClick={closeAll} />}
      <dialog className="bug-dialog tk-notify-dialog" ref={notifyDialog} aria-labelledby="notify-dialog-title" onClick={closeOnBackdrop} onClose={() => setNotifyOpen(false)}>
        <div className="bug-dialog-body">
          <div className="bug-dialog-heading">
            <span className="bug-dialog-icon" aria-hidden="true"><BellIcon /></span>
            <div><h2 id="notify-dialog-title">Notifications</h2><p>Alerts when a wallet you follow trades.</p></div>
            <button className="icon-button bug-dialog-close" type="button" aria-label="Close notifications" onClick={() => notifyDialog.current?.close()}>✕</button>
          </div>
          {notifyOpen && !signedIn && <SignInPrompt onSignIn={onSignIn} label={signInLabel} close={() => notifyDialog.current?.close()} />}
          {notifyOpen && signedIn && <div className="tk-notify-body">
            {/* Channels, and phone & desktop (web push). */}
            <div className="segmented tk-notify-tabs" role="tablist" aria-label="Notification settings">
              <button type="button" role="tab" aria-selected={notifyTab === 'channels'} onClick={() => setNotifyTab('channels')}>Channels</button>
              <button type="button" role="tab" aria-selected={notifyTab === 'push'} onClick={() => setNotifyTab('push')}>Phone &amp; desktop</button>
            </div>
            {notifyTab === 'channels' && <>
              <ul className="tk-channels">
                <li className={`tk-channel${desktopAlerts ? ' is-on' : ''}`}>
                  <span className="tk-channel-icon is-browser" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg></span>
                  <label className="tk-channel-text" htmlFor="alerts-browser">
                    <strong>Browser</strong>
                    <small>Pop-ups while PicoSwap is open</small>
                  </label>
                  <span className="trade-switch tk-switch">
                    <input id="alerts-browser" type="checkbox" role="switch" checked={desktopAlerts} onChange={(event) => void toggleBrowserAlerts(event.target.checked)} />
                  </span>
                </li>
              </ul>
            </>}
            {notifyTab === 'push' && <PushPanel signedIn={signedIn} onSignIn={onSignIn} />}
          </div>}
        </div>
      </dialog>
    </>
  );
}
