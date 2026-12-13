import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { track } from '../lib/analytics';
import { publicUrl } from '../lib/site';

/**
 * Desktop: "Continue on your phone" (owner, 26 Nov). A small card under the header, top right, with a QR code that
 * opens the app on the phone. The link carries ?install=1, so the phone shows "Add to Home Screen" as soon as it
 * opens (Android: the browser's own Install; iPhone: Safari's two steps). A QR can't install an app by itself on either.
 * - The phone icon in the header (before the theme switch) opens and closes it at any time.
 * - It also offers itself once, after a little while and only when the cookie notice has been answered; ✕ stops that
 *   for 30 days (the header icon keeps working).
 */
const PHONE_URL = publicUrl('/?install=1');
const HIDE_KEY = 'picoswap:phone-qr-hidden-until';
const HIDE_MS = 30 * 24 * 60 * 60 * 1000;
const FIRST_DELAY_MS = 20_000;
export const PHONE_QR_EVENT = 'picoswap:phone-qr';

function hidden() {
  try { return Date.now() < Number(localStorage.getItem(HIDE_KEY) || 0); } catch { return true; }
}
const desktop = () => window.matchMedia('(min-width: 861px)').matches;

export default function PhoneHandoff() {
  const [show, setShow] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [qr, setQr] = useState('');

  // Offered once by itself, after a short while.
  useEffect(() => {
    if (!desktop() || hidden()) return;
    let timer = 0;
    const check = () => {
      if (hidden()) return;
      setLeaving(false);
      setShow(true);
      track('phone_qr_shown');
    };
    timer = window.setTimeout(check, FIRST_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // The header's phone icon: open or close it any time.
  useEffect(() => {
    const toggle = () => setShow((open) => { setLeaving(false); return !open; });
    window.addEventListener(PHONE_QR_EVENT, toggle);
    return () => window.removeEventListener(PHONE_QR_EVENT, toggle);
  }, []);

  useEffect(() => {
    if (!show) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  useEffect(() => {
    if (!show || qr) return;
    void QRCode.toDataURL(PHONE_URL, { margin: 1, width: 320, errorCorrectionLevel: 'M', color: { dark: '#04130eff', light: '#ffffffff' } }).then(setQr).catch(() => setQr(''));
  }, [show, qr]);

  function close() {
    try { localStorage.setItem(HIDE_KEY, String(Date.now() + HIDE_MS)); } catch { /* offered again next visit */ }
    setLeaving(true);
    window.setTimeout(() => { setShow(false); setLeaving(false); }, 240);
  }

  if (!show || !qr) return null;
  return (
    <aside className={`phone-qr${leaving ? ' is-leaving' : ''}`} role="dialog" aria-label="Open PicoSwap on your phone">
      <button type="button" className="phone-qr-close" aria-label="Close" title="Close (the phone icon at the top opens it again)" onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <img className="phone-qr-code" src={qr} alt="QR code that opens PicoSwap on your phone" width="132" height="132" />
      <div className="phone-qr-text">
        <strong>Continue on your phone</strong>
        <span>Scan with your camera. Connect the same wallet.</span>
        <small>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" /><path d="M11 18h2" /></svg>
          Then add it to your Home Screen
        </small>
      </div>
    </aside>
  );
}
