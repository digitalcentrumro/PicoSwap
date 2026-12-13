import { useEffect, useState } from 'react';
import AppSheet, { markSeen, seenOnce } from './AppSheet';
import { SWAP_SUCCESS_EVENT } from '../lib/app-events';
import { usePhone } from '../lib/use-phone';
import { track } from '../lib/analytics';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

/**
 * After the first swap on a phone, one bottom sheet: "Add to Home Screen" (audit I4, 26 Nov). Android and Chrome get
 * the browser's own install dialog; iPhone shows Safari's two steps as icons. Shown once, never when already installed.
 */
export default function InstallNudge() {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    // Arrived from the desktop's "Continue on your phone" QR (?install=1): offer Add to Home Screen straight away, even if
    // it was shown before, then drop the flag from the address so a reload doesn't ask again.
    const url = new URL(window.location.href);
    const fromQr = url.searchParams.get('install') === '1';
    if (fromQr) { url.searchParams.delete('install'); window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash); }
    if (standalone || (!fromQr && seenOnce('install-nudge'))) return;
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    let qrTimer = 0;
    if (fromQr && window.matchMedia('(max-width: 760px)').matches) { track('install_from_qr'); qrTimer = window.setTimeout(() => setOpen(true), 1500); }
    // The browser hands the install event to every listener; the chip under the swap box keeps its own copy too.
    const onPrompt = (event: Event) => setDeferred(event as InstallEvent);
    const onSwap = () => { if (window.matchMedia('(max-width: 760px)').matches) setOpen(true); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener(SWAP_SUCCESS_EVENT, onSwap);
    return () => { window.clearTimeout(qrTimer); window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener(SWAP_SUCCESS_EVENT, onSwap); };
  }, []);

  // Android without the install event (already installed, or a browser that can't): nothing useful to show.
  if (!open || !phone || (!ios && !deferred)) return null;
  const close = () => { markSeen('install-nudge'); setOpen(false); };
  const install = async () => {
    if (!deferred) return;
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === 'accepted') track('app_installed');
    } catch { /* the chip already used this install event */ }
    close();
  };

  return (
    <AppSheet title="Add to Home Screen" className="install-nudge" onClose={close}>
      <p className="install-nudge-lead">Open PicoSwap in one tap, like an app.</p>
      {ios ? (
        <ul className="install-nudge-steps" aria-label="In Safari: tap Share, then Add to Home Screen">
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M5 11v9h14v-9" /></svg>Share</li>
          <li className="arrow" aria-hidden="true">→</li>
          <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5z" /><path d="M12 8v8M8 12h8" /></svg>Add to Home Screen</li>
        </ul>
      ) : (
        <button type="button" className="primary-button install-nudge-go" onClick={() => void install()}>Install</button>
      )}
    </AppSheet>
  );
}
