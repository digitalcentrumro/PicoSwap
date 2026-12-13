import { useRef, useState, type FormEvent } from 'react';
import { parseSwapIntent, type IntentChain, type SwapIntent } from '../lib/swap-intent';
import '../styles/ai.css';

/**
 * Swap by sentence: one input row. The sentence is read in the browser first (src/lib/swap-intent.ts, instant, no
 * network); only what that can't read goes to /api/ai/swap-intent (rules again, then the AI under its caps). The
 * parsed intent goes to `onIntent`, which fills the swap form; nothing is signed or sent from here.
 */
type Props = {
  onIntent: (intent: SwapIntent) => void;
  /** The swap panel's networks, so "on <name>" matches what the panel can pick. Optional. */
  chains?: readonly IntentChain[];
  className?: string;
};

const PLACEHOLDER = 'Type a swap, e.g. swap 0.5 ETH to USDC on Base';

export default function SwapBySentence({ onIntent, chains, className }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef<AbortController | null>(null);

  const done = (intent: SwapIntent) => {
    setMessage('');
    onIntent(intent);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const sentence = text.trim();
    if (!sentence || busy) return;
    const local = parseSwapIntent(sentence, chains?.length ? chains : undefined);
    if (local.ok) return done(local.intent);
    if (local.reason === 'advice') return setMessage('Swaps only, no picks.');
    if (local.reason === 'unknown-chain' && chains?.length) return setMessage(`Unknown network: ${local.chain ?? ''}`.trim());
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/ai/swap-intent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: sentence, ...(chains?.length ? { chains: chains.map(({ id, name }) => ({ id, name })) } : {}) }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => null) as { ok?: boolean; intent?: SwapIntent; message?: string } | null;
      if (body?.ok && body.intent) done(body.intent);
      else setMessage(body?.message || "Couldn't read that.");
    } catch (error) {
      if ((error as Error)?.name !== 'AbortError') setMessage("Couldn't read that.");
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };

  return (
    <form className={`ai-sentence${className ? ` ${className}` : ''}`} onSubmit={submit} role="search" aria-label="Swap by sentence">
      <div className="ai-sentence-row" aria-busy={busy}>
        <input
          className="ai-sentence-input"
          type="text"
          value={text}
          maxLength={200}
          placeholder={PLACEHOLDER}
          aria-label="Type a swap"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          onChange={(event) => { setText(event.target.value); if (message) setMessage(''); }}
        />
        <button className="ai-sentence-go" type="submit" disabled={busy || !text.trim()} aria-label="Fill in the swap">
          {busy ? <span className="ai-sentence-spinner" aria-hidden="true" /> : (
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
      </div>
      {message ? <p className="ai-sentence-note" role="status">{message}</p> : null}
    </form>
  );
}
