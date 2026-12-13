import { normalizeInvite } from '../lib/invite-code';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from './ToastProvider';
import { usePhone } from '../lib/use-phone';
import { turnstileToken } from '../lib/turnstile';

/**
 * The welcome card never opens by itself; "Were you invited?" opens only from the "Invite code" link under the swap form,
 * until the first swap. Invites belong to the proven wallet (wallet model v3, 4 Dec 2026).
 */
export type WelcomeStatus = {
  referral: { appliedCode: string | null; canApply: boolean };
};
type Account = { address: string; namespace: string } | null;

const seenKey = (account: NonNullable<Account>) => `picoswap:welcome:${account.namespace}:${account.address.toLowerCase()}`;

async function post(body: Record<string, unknown>) {
  const response = await fetch('/api/referrals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Try again.');
  return result;
}

/** When to show the welcome, and the invite entry point that outlives it. */
export function useWelcome({ account }: { account: Account }) {
  const [status, setStatus] = useState<WelcomeStatus | null>(null);
  const [open, setOpen] = useState<null | 'invite'>(null);
  const key = account ? seenKey(account) : null;
  const refresh = useCallback(async () => {
    if (!account) { setStatus(null); return null; }
    // Dev only: `?devWelcome=1` (with ?devAccount=…) previews the welcome without a signed-in session.
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('devWelcome') === '1') {
      const preview: WelcomeStatus = { referral: { appliedCode: null, canApply: true } };
      setStatus(preview); return preview;
    }
    try { const next = await post({ action: 'welcome-status' }) as WelcomeStatus; setStatus(next); return next; } catch { return null; }
  }, [account?.address, account?.namespace]);
  useEffect(() => { setOpen(null); void refresh(); }, [refresh]);
  // The welcome never opens by itself: only the "Invite code" link under the swap form opens the invite field here.
  const close = useCallback(() => {
    setOpen(null);
    if (key) { try { window.localStorage.setItem(key, 'done'); } catch { /* not remembered */ } }
  }, [key]);
  return { status, open, close, refresh, openInvite: () => setOpen('invite'), canAddInvite: Boolean(status?.referral.canApply) };
}

/** "Were you invited?" from the "Invite code" link under the swap form (before the first swap). */
export default function WelcomePop({ status, onClose, onChanged }: {
  status: WelcomeStatus; onClose: () => void; onChanged: () => Promise<unknown>;
}) {
  const isPhone = usePhone();
  const notify = useToast();
  const [code, setCode] = useState('');
  const [applied, setApplied] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'invite'>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  // Slides down and away before it unmounts (closing is remembered for this wallet by onClose).
  const dismiss = useCallback(() => {
    if (busy) return;
    setLeaving(true);
    window.setTimeout(onClose, 260);
  }, [busy, onClose]);

  async function applyCode() {
    const value = normalizeInvite(code);
    if (!value) { setError('Enter an invite code, like PICO-1A2B3C4D5E.'); return; }
    setBusy('invite'); setError(null);
    try {
      await post({ action: 'attribute', referralId: value, turnstileToken: await turnstileToken('referral') });
      setApplied(value);
      notify('Invite applied.', 'success');
      try { window.localStorage.removeItem('picoswap:pending-referral'); } catch { /* nothing stored */ }
      await onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Couldn’t apply the invite. Try again.'); }
    finally { setBusy(null); }
  }

  /** One small card, no dim and no focus grab: the app stays usable behind it. */
  const card = (
    <section className={`welcome-card${leaving ? ' is-leaving' : ''}${isPhone ? ' is-phone' : ''}`} role="dialog" aria-modal="false" aria-labelledby="welcome-title"
      onKeyDown={(event) => { if (event.key === 'Escape') dismiss(); }}>
      <header className="welcome-card-top">
        <span className="welcome-card-eyebrow"><i aria-hidden="true" />Welcome to PicoSwap</span>
        <button type="button" className="welcome-card-close" aria-label="Close" onClick={dismiss}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>

      {applied ? (
        <div className="welcome-card-block">
          <h2 id="welcome-title">Invite applied</h2>
          <p>You joined with <code className="mono">{applied}</code>.</p>
        </div>
      ) : (
        <form className="welcome-card-block" onSubmit={(event) => { event.preventDefault(); void applyCode(); }}>
          <h2 id="welcome-title">Were you invited?</h2>
          <p>Paste a friend’s invite code. Works before your first trade.</p>
          <div className="welcome-card-field">
            <input className="mono" value={code} onChange={(event) => { setCode(event.currentTarget.value.toUpperCase()); setError(null); }} aria-label="Invite code"
              placeholder="PICO-…" spellCheck={false} autoComplete="off" autoCapitalize="none" maxLength={21} disabled={busy !== null} />
            <button type="submit" className="primary-button" disabled={busy !== null || !code.trim()}>{busy === 'invite' ? 'Applying…' : 'Apply'}</button>
          </div>
        </form>
      )}

      {error && <small className="welcome-card-error" role="alert">{error}</small>}

      <footer className="welcome-card-actions">
        <a className="text-link" href="/docs/trading/fees" onClick={() => onClose()}>Learn more</a>
        {!applied
          ? <button type="button" className="text-link" disabled={busy !== null} onClick={dismiss}>Not invited</button>
          : <button type="button" className="text-link is-strong" onClick={dismiss}>Done</button>}
      </footer>
    </section>
  );
  if (typeof document === 'undefined') return null;
  return createPortal(card, document.body);
}
