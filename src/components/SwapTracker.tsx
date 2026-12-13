import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getTransactionExplorerUrl } from '../lib/chain-registry';
import { useWalletSession } from './Web3Providers';

export type SwapTrackerStatus = 'waiting' | 'depositing' | 'pending' | 'submitted' | 'success' | 'failure' | 'refund' | 'unknown';
export type SwapTrackerItem = {
  requestId: string;
  inputLabel?: string;
  outputLabel?: string;
  status: SwapTrackerStatus;
  note?: string;
  txHashes: Array<{ txHash: string; chainId: number }>;
};

export function isTerminalSwapStatus(item: Pick<SwapTrackerItem, 'status' | 'note'>) {
  return item.status === 'success' || item.status === 'refund' || (item.status === 'failure' && Boolean(item.note));
}

const COPY: Record<SwapTrackerStatus, string> = {
  waiting: 'Confirm in your wallet',
  depositing: 'Deposit confirmed',
  pending: 'Swapping…',
  submitted: 'Finalizing…',
  success: 'Swap complete',
  refund: 'Refunded',
  failure: 'Retrying',
  unknown: 'Checking status…',
};

/** How many of the three stages (sign, process, settle) are complete. */
function stagesDone(status: SwapTrackerStatus) {
  if (status === 'success') return 3;
  if (status === 'submitted') return 2;
  if (status === 'waiting') return 0;
  return 1;
}

// Success: the stages finish, then the card steps aside quickly for the one "Swapped …" toast (owner, 26 Nov: no repeats).
const SUCCESS_LINGER_MS = 900;
const PROBLEM_LINGER_MS = 8_000;
const LEAVE_MS = 380;

/**
 * Live swap progress as floating cards (bottom-left; top on phones). Cards rise in when a swap
 * starts, update in place, and fade out a few seconds after the swap finishes.
 */
export default function SwapTracker({ items, onDismiss }: { items: SwapTrackerItem[]; onDismiss: (requestId: string) => void }) {
  // PicoSwap wallets (Privy) sign without a window (owner, 26 Nov: "the Confirm part is not really needed anymore"), so their
  // first step reads as what is happening. A wallet the user brought still asks them to confirm.
  const { embedded } = useWalletSession();
  const signsItself = embedded.solana && embedded.eip155;
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const timers = useRef(new Map<string, number>());

  const dismiss = (requestId: string) => {
    setLeaving((current) => new Set(current).add(requestId));
    window.setTimeout(() => {
      onDismiss(requestId);
      setLeaving((current) => { const next = new Set(current); next.delete(requestId); return next; });
    }, LEAVE_MS);
  };

  useEffect(() => {
    for (const item of items) {
      if (!isTerminalSwapStatus(item) || timers.current.has(item.requestId)) continue;
      const delay = item.status === 'success' ? SUCCESS_LINGER_MS : PROBLEM_LINGER_MS;
      timers.current.set(item.requestId, window.setTimeout(() => {
        timers.current.delete(item.requestId);
        dismiss(item.requestId);
      }, delay));
    }
  }, [items]);

  useEffect(() => () => { for (const timer of timers.current.values()) window.clearTimeout(timer); }, []);

  if (typeof document === 'undefined' || !items.length) return null;
  return createPortal(
    <div className="swap-tracker" aria-live="polite" role="status" aria-label="Swap progress">
      {items.slice(0, 3).map((item) => {
        const done = stagesDone(item.status);
        const terminal = isTerminalSwapStatus(item);
        const problem = item.status === 'refund' || item.status === 'failure';
        const links = item.txHashes.filter((hash) => /^[A-Za-z0-9_-]{32,150}$/.test(hash.txHash));
        return (
          <article key={item.requestId} className={`swap-tracker-card is-${item.status}${leaving.has(item.requestId) ? ' is-leaving' : ''}`}>
            <span className="swap-tracker-icon" aria-hidden="true">
              {item.status === 'success' ? <svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                : problem ? <svg viewBox="0 0 24 24"><path d="M12 7v6m0 4h.01" /></svg>
                : <span className="swap-tracker-spinner" />}
            </span>
            <div className="swap-tracker-body">
              <strong>{item.status === 'failure' && terminal ? 'Failed' : item.status === 'waiting' && signsItself ? 'Sending your swap…' : COPY[item.status]}</strong>
              {(item.inputLabel || item.outputLabel) && <span className="swap-tracker-pair">{item.inputLabel || 'Swap'} <span aria-hidden="true">→</span> {item.outputLabel || 'destination'}</span>}
              {item.note && <span className="swap-tracker-note">{item.note}</span>}
              <div className="swap-tracker-steps" role="progressbar" aria-valuemin={0} aria-valuemax={3} aria-valuenow={done} aria-label="Swap stages">
                {[0, 1, 2].map((stage) => <i key={stage} className={stage < done ? 'is-done' : stage === done && !terminal ? 'is-active' : undefined} />)}
              </div>
              {links.length > 0 && <div className="swap-tracker-links">
                {links.map((hash, index) => <a key={`${hash.chainId}:${hash.txHash}`} href={getTransactionExplorerUrl(hash.chainId, hash.txHash)} target="_blank" rel="noreferrer">{index === 0 ? 'Transaction' : 'Next step'} ↗</a>)}
              </div>}
            </div>
            <button type="button" className="swap-tracker-close" aria-label="Dismiss" onClick={() => dismiss(item.requestId)}>×</button>
          </article>
        );
      })}
    </div>,
    document.body,
  );
}
