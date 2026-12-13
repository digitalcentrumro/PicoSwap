import { useEffect, useState } from 'react';
import { useToast } from './ToastProvider';

/**
 * Phone and desktop notifications (web push) for this device. On iPhone they work once PicoSwap is added to
 * the Home Screen (iOS 16.4+). Each device picks its own kinds; the server stores one subscription per device.
 */
const KIND_LABELS: Array<[string, string]> = [
  ['wallet', 'Followed wallets trade'],
];
const KINDS_KEY = 'picoswap:push-kinds';

function urlBase64ToBytes(value: string) {
  const padded = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export default function PushPanel({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const notify = useToast();
  const [supported, setSupported] = useState<boolean | null>(null);
  const [needsInstall, setNeedsInstall] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kinds, setKinds] = useState<string[]>(() => KIND_LABELS.map(([kind]) => kind));
  useEffect(() => {
    try { const saved = JSON.parse(localStorage.getItem(KINDS_KEY) || 'null'); if (Array.isArray(saved)) setKinds(saved); } catch { /* defaults */ }
    const hasApi = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setNeedsInstall(isIos() && !isStandalone());
    setSupported(hasApi);
    if (hasApi) void navigator.serviceWorker.getRegistration().then((reg) => reg?.pushManager.getSubscription()).then((sub) => setSubscribed(Boolean(sub))).catch(() => undefined);
  }, []);

  async function subscribe(nextKinds = kinds) {
    if (!signedIn) { onSignIn(); return; }
    setBusy(true);
    try {
      const config = await fetch('/api/push').then((response) => response.json());
      if (!config.enabled || !config.publicKey) throw new Error('Notifications aren’t available yet.');
      // Asked only after a tap, as browsers (and iOS) require.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser settings.');
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const subscription = (await registration.pushManager.getSubscription())
        ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(config.publicKey) });
      const response = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'subscribe', subscription: subscription.toJSON(), kinds: nextKinds.filter((kind) => KIND_LABELS.some(([known]) => known === kind)) }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Couldn’t turn on notifications. Try again.');
      setSubscribed(true);
      return true;
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Couldn’t turn on notifications. Try again.', 'error');
      return false;
    } finally { setBusy(false); }
  }

  async function unsubscribe() {
    setBusy(true);
    try {
      const subscription = await navigator.serviceWorker.getRegistration().then((reg) => reg?.pushManager.getSubscription());
      if (subscription) {
        await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'unsubscribe', endpoint: subscription.endpoint }) });
        await subscription.unsubscribe();
      }
      setSubscribed(false);
      notify('Notifications are off on this device.', 'success');
    } finally { setBusy(false); }
  }

  async function toggleKind(kind: string, on: boolean) {
    const next = on ? [...new Set([...kinds, kind])] : kinds.filter((item) => item !== kind);
    setKinds(next);
    try { localStorage.setItem(KINDS_KEY, JSON.stringify(next)); } catch { /* kept for this visit */ }
    if (subscribed) await subscribe(next);
  }

  async function test() {
    const response = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'test' }) });
    const result = await response.json().catch(() => ({}));
    notify(response.ok && result.ok ? 'Test notification sent.' : result.error || 'Couldn’t send the test. Try again.', response.ok && result.ok ? 'success' : 'error');
  }

  return (
    <section className="tk-panel tk-push" aria-labelledby="tk-push-title">
      <div className="tk-panel-head">
        <div>
          <h2 id="tk-push-title">Notifications on this device</h2>
          <span>{needsInstall ? 'On iPhone, add PicoSwap to your Home Screen first (Share → Add to Home Screen), then open it from there.' : 'Alerts on your phone or computer, even when PicoSwap is closed.'}</span>
        </div>
      </div>
      {supported === false && !needsInstall && <p className="tk-push-note">This browser doesn’t support notifications.</p>}
      {supported && !needsInstall && (
        <>
          <div className="tk-push-actions">
            {subscribed
              ? <><button type="button" className="tk-channel-btn" onClick={() => void test()}>Send a test</button><button type="button" className="tk-channel-btn is-quiet" disabled={busy} onClick={() => void unsubscribe()}>Turn off</button></>
              : <button type="button" className="tk-channel-btn" disabled={busy} onClick={() => void subscribe().then((ok) => { if (ok) notify('Notifications are on for this device.', 'success'); })}>{signedIn ? (busy ? 'Turning on…' : 'Turn on notifications') : 'Connect to turn on'}</button>}
          </div>
          <ul className="tk-push-kinds">
            {KIND_LABELS.map(([kind, label]) => (
              <li key={kind}>
                <label htmlFor={`push-kind-${kind}`}>{label}</label>
                <span className="trade-switch tk-switch"><input id={`push-kind-${kind}`} type="checkbox" role="switch" checked={kinds.includes(kind)} disabled={busy} onChange={(event) => void toggleKind(kind, event.target.checked)} /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
