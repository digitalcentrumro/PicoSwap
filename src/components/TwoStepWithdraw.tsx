import { useRef, useState } from 'react';
import { useMfa, usePrivy } from '@privy-io/react-auth';
import AppSheet from './AppSheet';

/**
 * Two-step confirmation for withdrawals (account model v2, S6): a second screen with the amount, destination and network,
 * then the user's two-step check (Privy MFA) when they have one. Always on (wallet model v3: no PicoSwap settings screen;
 * email / Google / X users manage two-step inside Privy).
 * Usage: const twoStep = useTwoStepWithdraw(); if (!(await twoStep.confirm({...}))) return; … render {twoStep.element}.
 */
type Details = { amount: string; to: string; network: string };

export function useTwoStepWithdraw() {
  const { user } = usePrivy();
  const { promptMfa } = useMfa();
  const [pending, setPending] = useState<Details | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const mfaOn = Boolean(((user as { mfaMethods?: string[] } | null)?.mfaMethods ?? []).length);

  async function confirm(details: Details): Promise<boolean> {
    const ok = await new Promise<boolean>((resolve) => { resolver.current = resolve; setPending(details); });
    setPending(null);
    if (!ok) return false;
    // A fresh two-step check, even inside Privy's 15-minute window.
    if (mfaOn) { try { await promptMfa(); } catch { return false; } }
    return true;
  }
  const answer = (ok: boolean) => { resolver.current?.(ok); resolver.current = null; };
  const element = pending ? (
    <AppSheet title="Confirm withdrawal" className="two-step-sheet" onClose={() => answer(false)}>
      <div className="wallet-menu sec-menu">
        <div className="sec-rows" role="group" aria-label="Withdrawal">
          <div className="sec-row"><span><small>Amount</small><b className="num">{pending.amount}</b></span></div>
          <div className="sec-row"><span><small>To</small><b className="mono two-step-to">{pending.to}</b></span></div>
          <div className="sec-row"><span><small>Network</small><b>{pending.network}</b></span></div>
        </div>
        {mfaOn && <p className="sec-keys">Next: your two-step check.</p>}
        <div className="two-step-actions">
          <button type="button" className="ghost-button" onClick={() => answer(false)}>Cancel</button>
          <button type="button" className="primary-button" onClick={() => answer(true)}>Confirm</button>
        </div>
      </div>
    </AppSheet>
  ) : null;
  return { confirm, element };
}
