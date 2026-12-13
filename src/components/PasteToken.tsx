import { useEffect, useRef, useState } from 'react';
import type { Token as RelayToken } from '@relayprotocol/relay-kit-ui';
import ChainLogo, { chainLogoById } from './ChainLogo';
import { playSound } from '../lib/sound';
import '../styles/paste-token.css';

/**
 * "Paste a token address" above the swap ticket (owner, 4 Dec 2026). Paste or type a contract address or a Solana mint:
 * /api/token-by-address finds every network PicoSwap can swap it on. One network: it becomes the Buy token at once.
 * Several (the same address on many chains): a list to pick from, verified and most-traded first. The Sell side stays
 * as it is; a different network simply makes it a cross-chain swap.
 */
type Match = {
  chainId: number; chainName: string; address: string; symbol: string; name: string; decimals: number; logoURI: string;
  verified: boolean; liquidityUsd: number; volume24hUsd: number; priceUsd: number | null;
};

const EVM = /^0x[a-fA-F0-9]{40}$/;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const looksLikeAddress = (value: string) => EVM.test(value) || MINT.test(value);
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export default function PasteToken({ onPick, placeholder = 'Paste a token address to buy', supports, clearAfterPick = false }: {
  onPick: (token: RelayToken) => boolean;
  placeholder?: string;
  /** Only these networks count as a match (Watchlist tracks fewer networks than Swap trades). */
  supports?: (chainId: number) => boolean;
  /** Watchlist: the field empties after each pick, ready for the next address. */
  clearAfterPick?: boolean;
}) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'list' | 'done' | 'none' | 'error'>('idle');
  const [matches, setMatches] = useState<Match[]>([]);
  const [picked, setPicked] = useState<Match | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);

  const choose = (match: Match) => {
    const ok = onPick({ chainId: match.chainId, address: match.address, name: match.name, symbol: match.symbol, decimals: match.decimals, logoURI: match.logoURI, verified: match.verified });
    if (!ok) { setState('error'); return; }
    playSound('tick');
    if (clearAfterPick) { setText(''); setPicked(null); setMatches([]); setState('idle'); return; }
    setPicked(match);
    setState('done');
  };

  useEffect(() => {
    const address = text.trim();
    if (!looksLikeAddress(address)) { setState(address ? 'error' : 'idle'); setMatches([]); return undefined; }
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setState('loading');
    const timer = window.setTimeout(() => {
      fetch(`/api/token-by-address?address=${encodeURIComponent(address)}`, { signal: controller.signal })
        .then((response) => response.json() as Promise<{ tokens?: Match[] }>)
        .then((body) => {
          const tokens = (body.tokens ?? []).filter((token) => !supports || supports(token.chainId));
          setMatches(tokens);
          if (!tokens.length) setState('none');
          else if (tokens.length === 1) choose(tokens[0]);
          else setState('list');
        })
        .catch((error) => { if ((error as Error)?.name !== 'AbortError') setState('error'); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // The list closes on a click outside it or Esc.
  useEffect(() => {
    if (state !== 'list') return undefined;
    const down = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setState('idle'); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setState('idle'); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [state]);

  const paste = async () => {
    try { const value = (await navigator.clipboard.readText()).trim(); if (value) setText(value.slice(0, 64)); } catch { /* the browser said no: typing still works */ }
  };
  const clear = () => { setText(''); setPicked(null); setMatches([]); setState('idle'); };

  const note = state === 'loading' ? 'Finding its network…'
    : state === 'none' ? 'Not found on any network PicoSwap supports.'
    : state === 'error' ? (text.trim() && !looksLikeAddress(text.trim()) ? 'That isn’t a token address.' : 'Couldn’t set that token. Try again.')
    : state === 'list' ? `On ${matches.length} networks · pick one`
    : null;

  return (
    <div className={`ptk${state === 'list' ? ' is-open' : ''}`} ref={box}>
      <label className="ptk-bar">
        <svg className="ptk-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
        {state === 'done' && picked ? (
          <span className="ptk-picked">
            {picked.logoURI ? <img src={picked.logoURI} alt="" width={18} height={18} /> : null}
            <b>{picked.symbol}</b>
            <span>on {picked.chainName}</span>
            <small>{short(picked.address)} · in your ticket</small>
          </span>
        ) : (
          <input value={text} spellCheck={false} autoComplete="off" aria-label={placeholder} placeholder={placeholder}
            onChange={(event) => setText(event.target.value.trim().slice(0, 64))}
            onFocus={() => { if (matches.length > 1 && state === 'idle') setState('list'); }} />
        )}
        {state === 'loading' && <span className="ptk-spin" aria-hidden="true" />}
        {text || picked
          ? <button type="button" className="ptk-action" onClick={clear}>Clear</button>
          : <button type="button" className="ptk-action" onClick={() => void paste()}>Paste</button>}
      </label>
      {note && <p className="ptk-note" role="status">{note}</p>}
      {state === 'list' && (
        <ul className="ptk-list" role="listbox" aria-label="Pick the network">
          {matches.map((match) => (
            <li key={`${match.chainId}:${match.address}`}>
              <button type="button" role="option" aria-selected={false} onClick={() => choose(match)}>
                <span className="ptk-token">
                  {match.logoURI ? <img src={match.logoURI} alt="" width={22} height={22} /> : <span className="ptk-token-fallback">{match.symbol.slice(0, 1)}</span>}
                  <span><b>{match.symbol}</b>{match.verified && <svg className="ptk-check" viewBox="0 0 24 24" aria-label="Verified"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}<small>{match.name}</small></span>
                </span>
                <span className="ptk-chain"><ChainLogo src={chainLogoById(match.chainId)} name={match.chainName} /><span>{match.chainName}</span></span>
                <span className="ptk-liq num">{match.liquidityUsd > 0 ? `${compact.format(match.liquidityUsd)} liquidity` : 'New'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
