import { useState } from 'react';
import MobileSheet from './MobileSheet';

/**
 * Buy crypto inside PicoSwap: Meld's checkout (card, Apple Pay, Google Pay, bank transfer) embedded in our own
 * sheet, so the user never leaves the app. The crypto goes to the connected wallet; PicoSwap never sees card or
 * bank details (they're entered in Meld's frame).
 */
/** Meld's checkout always opens in its light theme (its dark one has rendering glitches); the sheet around it matches. */
function lightCheckout(url: string) {
  try {
    const next = new URL(url);
    next.searchParams.set('theme', 'lightMode');
    return next.toString();
  } catch { return url; }
}

export default function BuyCryptoSheet({ url, address, network, onClose }: { url: string; address: string; network: 'Solana' | 'EVM'; onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const short = address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
  return (
    <MobileSheet title="Buy crypto" onClose={onClose} className="buy-sheet">
      <p className="buy-sheet-lead">To <strong className="mono" title={address}>{short}</strong> on {network} · card, Apple Pay, Google Pay or bank</p>
      <div className="buy-sheet-frame" aria-busy={!loaded}>
        {!loaded && <span className="buy-sheet-loading" role="status">Loading checkout…</span>}
        <iframe title="Buy crypto with Meld" src={lightCheckout(url)} allow="payment; camera; microphone; clipboard-write" referrerPolicy="strict-origin-when-cross-origin" onLoad={() => setLoaded(true)} />
      </div>
      <p className="buy-sheet-note">Checkout by Meld. PicoSwap never sees your card or bank details.</p>
    </MobileSheet>
  );
}
