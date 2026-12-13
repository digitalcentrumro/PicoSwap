import { playSound, type SoundName } from '../lib/sound';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

export type ToastKind = 'success' | 'error' | 'info';
type ToastItem = { id: number; message: string; kind: ToastKind };
/** sound: the cue to play (default: success/error by kind, none for info); false = silent. */
type ToastContextValue = (message: string, kind?: ToastKind, sound?: SoundName | false) => void;

const TOAST_EVENT = 'picoswap:toast';
/** A toast from anywhere (plain functions, libraries): the provider picks it up. */
export function toast(message: string, kind: ToastKind = 'info', sound?: SoundName | false) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { message, kind, sound } }));
}

const ToastContext = createContext<ToastContextValue | null>(null);
/** How long a message stays; the time-left line under it runs for the same time. */
const TOAST_MS = 6000;

/** Small animated marks: the check draws itself, the error mark pops, info shows an "i". */
const ICONS: Record<ToastKind, ReactNode> = {
  success: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path className="toast-draw" d="m7.5 12.4 3 3 6-6.4" /></svg>,
  error: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 7.5v5.5M12 16.4v.1" /></svg>,
  info: <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><path d="M12 11v5.5M12 7.6v.1" /></svg>,
};

export function useToast() {
  const notify = useContext(ToastContext);
  if (!notify) throw new Error('useToast must be used within ToastProvider.');
  return notify;
}

export default function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, number>());
  const stack = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  // No repeats (owner, 26 Nov): the same text is shown once while it could still be on screen (its 6 s plus a second),
  // whatever its kind, and at most 3 new toasts appear in any 5-second window. Two stay visible at a time: a newer
  // one pushes the oldest out, so the corner never fills up.
  const recent = useRef(new Map<string, number>());
  const burst = useRef<number[]>([]);
  const notify = useCallback<ToastContextValue>((message, kind = 'info', sound) => {
    const cleanMessage = message.trim();
    if (!cleanMessage) return;
    const now = Date.now();
    const key = cleanMessage.toLowerCase();
    if (now - (recent.current.get(key) ?? 0) < TOAST_MS + 1_000) return;
    burst.current = burst.current.filter((at) => now - at < 5_000);
    if (burst.current.length >= 3) return;
    burst.current.push(now);
    recent.current.set(key, now);
    if (recent.current.size > 50) for (const [stored, at] of recent.current) if (now - at >= TOAST_MS + 1_000) recent.current.delete(stored);
    // Copy confirmations ("Link copied.", "Address copied.") get the soft Copy cue rather than the general one.
    if (sound) playSound(sound);
    else if (sound !== false && kind === 'success' && /copied/i.test(cleanMessage)) playSound('copy');
    else if (sound !== false && kind !== 'info') playSound(kind);
    const id = Date.now() * 1000 + sequence.current++;
    setToasts((current) => [...current.slice(-1), { id, message: cleanMessage, kind }]);
    timers.current.set(id, window.setTimeout(() => dismiss(id), TOAST_MS));
  }, [dismiss]);

  // Modal dialogs (<dialog>.showModal()) sit in the browser's top layer, above any z-index. Showing the stack as a
  // popover puts it in the top layer too, and re-showing it on each new toast keeps it above a dialog opened later.
  useEffect(() => {
    const element = stack.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!element?.showPopover) return;
    try {
      if (element.matches(':popover-open')) element.hidePopover?.();
      if (toasts.length) element.showPopover();
    } catch { /* popover unsupported: falls back to z-index */ }
  }, [toasts.length, toasts[toasts.length - 1]?.id]);

  useEffect(() => () => {
    for (const timer of timers.current.values()) window.clearTimeout(timer);
    timers.current.clear();
  }, []);

  // Toasts sent with toast() from outside React, and the connection going away or coming back.
  useEffect(() => {
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message: string; kind?: ToastKind; sound?: SoundName | false }>).detail;
      if (detail?.message) notify(detail.message, detail.kind, detail.sound);
    };
    const onOffline = () => notify('You’re offline. Prices pause until you’re back.', 'error', 'offline');
    const onOnline = () => notify('Back online.', 'success', 'online');
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => { window.removeEventListener(TOAST_EVENT, onToast); window.removeEventListener('offline', onOffline); window.removeEventListener('online', onOnline); };
  }, [notify]);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      {/* Messages drop from under the header (newest first): full width on phones, a column on the right elsewhere.
          Tap a message to dismiss it. */}
      <div ref={stack} className="toast-stack" popover="manual" aria-live="polite" aria-relevant="additions removals">
        {[...toasts].reverse().map((toast) => (
          <div key={toast.id} className={`app-toast toast-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}
            style={{ '--toast-ms': `${TOAST_MS}ms` } as CSSProperties} onClick={() => dismiss(toast.id)}>
            <span className="toast-icon" aria-hidden="true">{ICONS[toast.kind]}</span>
            <span className="toast-text">{toast.message}</span>
            <button type="button" aria-label="Dismiss notification" onClick={(event) => { event.stopPropagation(); dismiss(toast.id); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
