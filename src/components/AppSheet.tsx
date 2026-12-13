import { useEffect, useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import MobileSheet from './MobileSheet';
import { usePhone } from '../lib/use-phone';

/**
 * One pop-up for both sizes, following the owner's rules: phones get the bottom sheet that slides up (MobileSheet);
 * desktop gets the centred Privy-style window (the wallet menu's `.wallet-pop` frame, styled in modals-privy.css).
 * Inside: no boxes, lines and text only, at most one solid mint action.
 */
export default function AppSheet({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const phone = usePhone();
  const titleId = useId();
  useEffect(() => {
    if (phone) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phone, onClose]);
  if (phone) return <MobileSheet title={title} onClose={onClose} className={className}>{children}</MobileSheet>;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="wallet-pop-layer">
      <button type="button" className="wallet-pop-scrim" aria-label="Close" onClick={onClose} />
      <div className={`wallet-pop app-sheet ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="wallet-pop-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="wallet-pop-close" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Remembers that a one-time pop-up was shown (localStorage; private windows simply show it again next visit). */
export function seenOnce(key: string) {
  try { return localStorage.getItem(`picoswap:seen:${key}`) === '1'; } catch { return false; }
}
export function markSeen(key: string) {
  try { localStorage.setItem(`picoswap:seen:${key}`, '1'); } catch { /* shown again next time */ }
}
