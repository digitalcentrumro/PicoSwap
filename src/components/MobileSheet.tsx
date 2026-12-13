import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The phone pop-up: a sheet that slides up from the bottom over a dimmed page (`.pa-*` styles). Title and ✕ on top, content scrolls
 * inside, Escape or a tap on the dimmed page closes it. Rendered into <body> so page transforms can't trap it.
 */
export default function MobileSheet({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="pa-layer mobile-sheet-layer">
      <button type="button" className="pa-scrim" aria-label="Close" onClick={onClose} />
      <div className={`pa-dialog pam-sheet mobile-sheet ${className}`.trim()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="pa-head">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
