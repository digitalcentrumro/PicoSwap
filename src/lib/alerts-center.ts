import { useEffect, useState, useSyncExternalStore } from 'react';

/**
 * Opens the app-wide Notifications dialog (rendered once by AlertsCenter) from anywhere. Token alerts were removed on
 * 4 Dec 2026 (owner). Plain window events, so callers need no props or context.
 */
export type NotificationsTab = 'channels' | 'push';

const OPEN_NOTIFICATIONS = 'picoswap:open-notifications';
const BROWSER_ALERTS_CHANGED = 'picoswap:browser-alerts';
const BROWSER_ALERTS_KEY = 'picoswap:browser-alerts';

// AlertsCenter is lazy-loaded: a click that arrives before it mounts is kept and replayed when it does.
let mounted = 0;
let pending: (() => void) | null = null;

export function openNotifications(tab: NotificationsTab = 'channels') {
  const fire = () => window.dispatchEvent(new CustomEvent<NotificationsTab>(OPEN_NOTIFICATIONS, { detail: tab }));
  if (mounted) fire(); else pending = fire;
}

/** Called by AlertsCenter once its listener is attached. */
export function alertsCenterMounted() {
  mounted += 1;
  const replay = pending; pending = null;
  replay?.();
  return () => { mounted -= 1; };
}

export function onOpenNotifications(handler: (tab: NotificationsTab) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<NotificationsTab>).detail ?? 'channels');
  window.addEventListener(OPEN_NOTIFICATIONS, listener);
  return () => window.removeEventListener(OPEN_NOTIFICATIONS, listener);
}

/** "Browser" channel: pop-ups while PicoSwap is open (Tracker trades). On when permission is granted, unless turned off. */
export function browserAlertsOn() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try { return localStorage.getItem(BROWSER_ALERTS_KEY) !== '0'; } catch { return true; }
}

export function setBrowserAlerts(on: boolean) {
  try { localStorage.setItem(BROWSER_ALERTS_KEY, on ? '1' : '0'); } catch { /* per-visit only */ }
  window.dispatchEvent(new Event(BROWSER_ALERTS_CHANGED));
}

export function onBrowserAlertsChange(handler: () => void) {
  window.addEventListener(BROWSER_ALERTS_CHANGED, handler);
  return () => window.removeEventListener(BROWSER_ALERTS_CHANGED, handler);
}

// Signed-in state for the alert buttons: notifications belong to an account, so their buttons only show once someone is
// signed in. SwapWorkspace keeps this in sync.
let alertsSignedIn = false;
const signedInListeners = new Set<() => void>();
export function setAlertsSignedIn(value: boolean) {
  if (alertsSignedIn === value) return;
  alertsSignedIn = value;
  for (const listener of signedInListeners) listener();
}
export function useAlertsSignedIn() {
  return useSyncExternalStore(
    (listener) => { signedInListeners.add(listener); return () => { signedInListeners.delete(listener); }; },
    () => alertsSignedIn,
    () => false,
  );
}

/** Whether this device has a phone & desktop push subscription (for the "Sends to" chips). */
export function useBrowserAlertsState() {
  const [push, setPush] = useState(false);
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let live = true;
    void navigator.serviceWorker.getRegistration()
      .then((registration) => registration?.pushManager.getSubscription())
      .then((subscription) => { if (live) setPush(Boolean(subscription) && typeof Notification !== 'undefined' && Notification.permission === 'granted'); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return { push };
}

// Whether the Notifications window is open: the Account window waits for it and comes back when it closes (owner,
// 4 Dec 2026: closing a window opened from Account left the user with nothing open).
let notificationsOpen = false;
const notificationsListeners = new Set<() => void>();
export function setNotificationsOpen(value: boolean) {
  if (notificationsOpen === value) return;
  notificationsOpen = value;
  for (const listener of notificationsListeners) listener();
}
export function useNotificationsOpen() {
  return useSyncExternalStore(
    (listener) => { notificationsListeners.add(listener); return () => { notificationsListeners.delete(listener); }; },
    () => notificationsOpen,
    () => false,
  );
}
