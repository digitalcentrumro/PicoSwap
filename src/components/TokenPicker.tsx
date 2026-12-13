import { useEffect, useId, useRef, useState } from 'react';
import NoTokenNotice from './NoTokenNotice';
import { looksLikePicoToken } from '../lib/no-token';
import { sameTokenAddress, type WalletToken } from '../lib/zerion-chains';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const amount = (value: number) => value.toLocaleString('en-US', { maximumSignificantDigits: value >= 1 ? 6 : 4 });

export type PickedToken = { chainId: number; address: string; symbol: string; name: string; decimals: number; logo?: string };

type RelayCurrency = { chainId: number; address: string; symbol: string; name: string; decimals: number; metadata?: { logoURI?: string; verified?: boolean } };

export async function searchTokens(chainId: number, term: string): Promise<PickedToken[]> {
  const isAddress = /^0x[a-fA-F0-9]{40}$/.test(term) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(term);
  const response = await fetch('/api/relay/currencies/v2', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chainIds: [chainId], limit: 12, ...(term ? (isAddress ? { address: term } : { term }) : { defaultList: true }) }),
  });
  if (!response.ok) return [];
  const rows = await response.json() as RelayCurrency[];
  return rows.filter((row) => row.chainId === chainId).map((row) => ({ chainId, address: row.address, symbol: row.symbol, name: row.name, decimals: row.decimals, logo: row.metadata?.logoURI }));
}

/** Compact token search backed by Relay's token list for one chain. */
export default function TokenPicker({ chainId, value, onChange, label, exclude, holdings = [] }: {
  chainId: number; value: PickedToken | null; onChange: (token: PickedToken) => void; label: string; exclude?: (token: PickedToken) => boolean;
  /** The connected wallets' balances: shown next to each token, and held tokens are listed first. */
  holdings?: WalletToken[];
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<PickedToken[]>([]);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // A new chain starts from a clean list, so tokens from the previous chain can never be picked.
  useEffect(() => { setResults([]); setTerm(''); }, [chainId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBusy(true);
    const timer = window.setTimeout(() => {
      void searchTokens(chainId, term.trim()).then((rows) => { if (!cancelled) setResults(exclude ? rows.filter((row) => !exclude(row)) : rows); }).finally(() => { if (!cancelled) setBusy(false); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [open, term, chainId, exclude]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!boxRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const held = holdings.filter((token) => token.chainId === chainId);
  const heldFor = (token: PickedToken) => held.find((row) => sameTokenAddress(row.address, token.address)) ?? null;
  const q = term.trim().toLowerCase();
  // Held tokens first: all of them with an empty search, the matching ones while searching.
  const yours: PickedToken[] = held
    .filter((row) => !q || row.symbol.toLowerCase().includes(q) || row.name.toLowerCase().includes(q) || sameTokenAddress(row.address, term.trim()))
    .map((row) => ({ chainId, address: row.address, symbol: row.symbol, name: row.name, decimals: row.decimals, logo: row.icon ? `/api/token-image?url=${encodeURIComponent(row.icon)}` : results.find((token) => sameTokenAddress(token.address, row.address))?.logo }))
    .filter((token) => !exclude || !exclude(token));
  // Relay's list can repeat a token (e.g. SOL), so keep the first of each address.
  const others = results.filter((token, index) => token.chainId === chainId && !yours.some((mine) => sameTokenAddress(mine.address, token.address))
    && results.findIndex((other) => sameTokenAddress(other.address, token.address)) === index);
  const row = (token: PickedToken) => {
    const balance = heldFor(token);
    return (
      <li key={`${token.chainId}:${token.address}`}>
        <button type="button" role="option" aria-selected={value?.address === token.address} onClick={() => { onChange(token); setOpen(false); setTerm(''); }}>
          {token.logo ? <img src={token.logo} alt="" loading="lazy" /> : <span className="token-picker-dot" aria-hidden="true">{token.symbol.slice(0, 1)}</span>}
          <strong>{token.symbol}</strong><small>{token.name}</small>
          {balance && <span className="token-picker-balance num"><b>{amount(balance.quantity)}</b>{balance.valueUsd != null && <small>{usd.format(balance.valueUsd)}</small>}</span>}
        </button>
      </li>
    );
  };

  return (
    <div className="token-picker" ref={boxRef}>
      <button type="button" className={`token-picker-button${value ? '' : ' is-empty'}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${value?.symbol ?? 'choose a token'}`} onClick={() => setOpen((v) => !v)}>
        {value ? (value.logo ? <img src={value.logo} alt="" /> : <span className="token-picker-dot" aria-hidden="true">{value.symbol.slice(0, 1)}</span>) : null}
        <span>{value?.symbol ?? 'Select token'}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="token-picker-menu">
          <input id={`${id}-search`} autoFocus placeholder="Search name or paste address" value={term} onChange={(event) => setTerm(event.target.value)} spellCheck={false} />
          {looksLikePicoToken(term) && <NoTokenNotice compact className="token-picker-warning" />}
          <ul role="listbox" aria-label={label}>
            {yours.length > 0 && <li className="token-picker-group" role="presentation">Your tokens</li>}
            {yours.map(row)}
            {yours.length > 0 && others.length > 0 && <li className="token-picker-group" role="presentation">{q ? 'More results' : 'Popular'}</li>}
            {others.map(row)}
            {!busy && !others.length && !yours.length && <li className="token-picker-empty">No tokens found.</li>}
            {busy && !others.length && <li className="token-picker-empty">Searching…</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
