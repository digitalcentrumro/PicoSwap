import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { APP_MARKET_CHAIN_IDS, getAppChainLabel, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';
import { COW_CHAIN_IDS } from '../lib/cow-orders';
import { usePhone } from '../lib/use-phone';
import {
  addToWatchlist, createList, deleteList, loadSharedList, removeFromWatchlist, renameList, setActiveList, shareList, useWatchlists, type WatchItem,
} from '../lib/watchlist';
import { useToast } from './ToastProvider';
import { useRelayNetworks } from './Web3Providers';
import ChainLogo from './ChainLogo';
import PasteToken from './PasteToken';
import { DcaIcon, LimitIcon, TradeIcon } from './TradeIcons';
import type { OrderRequest } from './OrdersPage';

/**
 * Watchlist: named lists of tokens to come back to. Each token shows its live price, 24h change, market cap, liquidity,
 * 24h volume, last-hour buys and sells and pair age, with Trade, Limit, DCA and remove. Add one by pasting its address here (matched on every network, as on Swap),
 * or with the star on a Launches token. A list can be shared by link; a shared list opens read-only with "Save".
 * Like Portfolio, without its dock.
 */
type Quote = {
  price: number | null; change24h: number | null; marketCap: number | null; liquidity: number | null; volume24h: number | null;
  buys1h: number | null; sells1h: number | null; pairCreatedAt: number | null; symbol: string | null; name: string | null; logo: string | null;
};

const LIMIT_CHAINS = new Set<number>([RELAY_SOLANA_CHAIN_ID, ...COW_CHAIN_IDS]);
const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;
const keyOf = (item: { chainId: number; token: string }) => `${item.chainId}:${item.token.toLowerCase()}`;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
function price(value: number | null | undefined) {
  if (value == null || !(value > 0)) return '—';
  if (value >= 1) return usd.format(value);
  return `$${value.toPrecision(3).replace(/0+$/, '').replace(/\.$/, '')}`;
}
const money = (value: number | null | undefined) => (value == null || !(value > 0) ? '—' : compactUsd.format(value));
const change = (value: number | null | undefined) => (value == null ? '—' : `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`);
function age(createdAt: number | null | undefined) {
  if (!createdAt) return '—';
  const minutes = Math.max(0, (Date.now() - createdAt) / 60_000);
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`;
  if (minutes < 60 * 24 * 60) return `${Math.round(minutes / 1440)}d`;
  if (minutes < 60 * 24 * 730) return `${Math.round(minutes / 43_200)}mo`;
  return `${Math.round(minutes / 525_600)}y`;
}
const imageSrc = (logo: string) => (logo.startsWith('/') ? logo : `/api/token-image?url=${encodeURIComponent(logo)}`);

function TokenMark({ symbol, logo }: { symbol: string; logo: string }) {
  const [broken, setBroken] = useState(false);
  return logo && !broken
    ? <img className="wl-logo" src={imageSrc(logo)} alt="" loading="lazy" onError={() => setBroken(true)} />
    : <span className="wl-logo wl-logo-fallback" aria-hidden="true">{(symbol || '?').slice(0, 1).toUpperCase()}</span>;
}

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
const StarIcon = () => <svg {...svg}><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z" /></svg>;
const RemoveIcon = () => <svg {...svg}><path d="M6 6l12 12M18 6 6 18" /></svg>;
const PlusIcon = () => <svg {...svg}><path d="M12 5v14M5 12h14" /></svg>;
const ShareIcon = () => <svg {...svg}><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13" /></svg>;
const PencilIcon = () => <svg {...svg}><path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" /></svg>;
const TrashIcon = () => <svg {...svg}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
const SaveIcon = () => <svg {...svg}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>;

type Row = { item: WatchItem; quote: Quote | undefined; symbol: string; name: string; logo: string };

/** Phones: how far a row slides left to show Remove behind it, in px. */
const SWIPE_W = 96;
type Drag = { key: string; el: HTMLElement; x: number; y: number; from: number; at: number; axis: 'x' | 'y' | null };
/** Moves a phone row to `x` (0 = closed, -SWIPE_W = Remove showing); `follow` turns the slide animation off while a finger drags it. */
function slideRow(el: HTMLElement, x: number, follow = false) {
  el.style.setProperty('--swipe', `${x}px`);
  el.style.setProperty('--swipe-p', String(Math.min(1, Math.max(0, -x / SWIPE_W))));
  el.classList.toggle('is-dragging', follow);
}

export default function WatchlistPage({ onTrade, onOrder, onSignIn, signInLabel }: {
  onTrade: (chainId: number, address: string, info: { symbol: string; name: string; imageUrl?: string }) => void;
  onOrder: (mode: 'limit' | 'dca', chainId: number, token: OrderRequest['token']) => void;
  /** Making, changing and sharing lists needs a signed-in account; viewing a shared list doesn't. */
  onSignIn: () => void;
  signInLabel: string;
}) {
  const notify = useToast();
  const isPhone = usePhone();
  const { chains } = useRelayNetworks();
  const chainIcon = (id: number) => chains.find((chain) => chain.id === id)?.iconUrl;
  const { lists, active, loaded, signedIn, maxLists } = useWatchlists();
  const atLimit = signedIn && lists.length >= maxLists;
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Phones: swipe a token left to show Remove (owner, 26 Nov). One row open at a time; a tap anywhere else closes it.
  const [swiped, setSwiped] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const renameRef = useRef<HTMLInputElement>(null);

  // A shared list (/watchlist?list=<code>) opens read-only, with "Save" to keep a copy.
  const [sharedCode, setSharedCode] = useState<string | null>(() => {
    const code = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('list');
    return code && /^[A-Za-z0-9]{10}$/.test(code) ? code : null;
  });
  const shared = useQuery({ queryKey: ['picoswap', 'watchlist-shared', sharedCode], queryFn: () => loadSharedList(sharedCode!), enabled: Boolean(sharedCode), retry: false });
  function closeShared() {
    setSharedCode(null);
    try { const url = new URL(window.location.href); url.searchParams.delete('list'); window.history.replaceState(window.history.state, '', url.pathname + url.search); } catch { /* the address bar keeps it */ }
  }

  useEffect(() => { setConfirmDelete(false); setRenaming(null); setOpenRow(null); setSwiped(null); }, [active?.id, sharedCode]);
  useEffect(() => {
    if (!swiped) return;
    const close = (event: Event) => {
      if (!(event.target instanceof Element) || !event.target.closest(`[data-swipe-key="${CSS.escape(swiped)}"]`)) setSwiped(null);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [swiped]);

  // The finger drags the row sideways; a mostly vertical move is left to the page's scroll (touch-action: pan-y).
  function dragStart(event: React.TouchEvent<HTMLElement>, key: string) {
    const touch = event.touches[0];
    dragged.current = false;
    const from = swiped === key ? -SWIPE_W : 0;
    drag.current = { key, el: event.currentTarget, x: touch.clientX, y: touch.clientY, from, at: from, axis: null };
  }
  function dragMove(event: React.TouchEvent<HTMLElement>) {
    const state = drag.current;
    if (!state) return;
    const touch = event.touches[0];
    const dx = touch.clientX - state.x;
    const dy = touch.clientY - state.y;
    if (!state.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      state.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (state.axis !== 'x') return;
    dragged.current = true;
    let x = Math.min(0, state.from + dx);
    if (x < -SWIPE_W) x = -SWIPE_W + (x + SWIPE_W) * 0.3; // past Remove it only gives a little
    state.at = x;
    slideRow(state.el, x, true);
  }
  function dragEnd() {
    const state = drag.current;
    drag.current = null;
    if (!state || state.axis !== 'x') return;
    const open = state.at < -SWIPE_W / 2;
    slideRow(state.el, open ? -SWIPE_W : 0);
    setSwiped(open ? state.key : null);
  }
  useEffect(() => { if (renaming) renameRef.current?.select(); }, [renaming]);

  const items = sharedCode ? shared.data?.items ?? [] : active?.items ?? [];
  const tokensParam = useMemo(() => items.map((item) => `${item.chainId}:${item.token}`).join(','), [items]);
  const quotes = useQuery({
    queryKey: ['picoswap', 'watchlist-quotes', tokensParam],
    queryFn: async () => {
      const response = await fetch(`/api/watchlist?tokens=${encodeURIComponent(tokensParam)}`);
      const body = await response.json().catch(() => ({}));
      return (body.quotes ?? {}) as Record<string, Quote>;
    },
    enabled: tokensParam.length > 0,
    refetchInterval: 30_000,
    staleTime: 20_000,
    placeholderData: (previous) => previous,
  });

  const run = async (work: () => Promise<unknown>, done?: string) => {
    try { await work(); if (done) notify(done, 'success'); }
    catch (error) { notify(error instanceof Error ? error.message : 'Couldn’t save. Try again.', 'error'); }
  };

  // Paste a token address: matched on every network the Watchlist tracks, the same way as on Swap (owner, 4 Dec 2026).
  // One network adds it at once; several open a list to pick from.
  function addPicked(picked: { chainId: number; address: string; symbol?: string; name?: string; logoURI?: string }) {
    if (items.some((item) => keyOf(item) === keyOf({ chainId: picked.chainId, token: picked.address }))) { notify('Already on this list.', 'info'); return true; }
    void run(() => addToWatchlist({ chainId: picked.chainId, token: picked.address, symbol: picked.symbol ?? '', name: picked.name ?? '', logo: picked.logoURI ?? '' }), `${picked.symbol || 'Token'} added.`);
    return true;
  }

  async function share() {
    if (!active) return;
    await run(async () => {
      const url = await shareList(active.id);
      if (isPhone && navigator.share) { await navigator.share({ title: active.name, url }).catch(() => undefined); return; }
      await navigator.clipboard.writeText(url);
      notify('Link copied.', 'success');
    });
  }

  function saveRename(id: string, value: string) {
    setRenaming(null);
    const current = lists.find((list) => list.id === id);
    if (current && value.trim() && value.trim() !== current.name) void run(() => renameList(id, value));
  }

  const rows: Row[] = items.map((item) => {
    const quote = quotes.data?.[keyOf(item)];
    return { item, quote, symbol: item.symbol || quote?.symbol || short(item.token), name: item.name || quote?.name || '', logo: item.logo || quote?.logo || '' };
  });

  function actions({ item, symbol, name, logo }: Row) {
    const limitWhy = LIMIT_CHAINS.has(item.chainId) ? null : 'Limit isn’t available on this network yet.';
    const dcaWhy = item.chainId === RELAY_SOLANA_CHAIN_ID ? null : 'DCA works for Solana tokens only.';
    const orderToken = { chainId: item.chainId, address: item.token, symbol, name: name || symbol, decimals: null, logo: logo ? imageSrc(logo) : undefined };
    return <div className="wl-actions">
      <button type="button" className="wl-act" title={`Trade ${symbol}`} onClick={() => onTrade(item.chainId, item.token, { symbol, name: name || symbol, imageUrl: logo || undefined })}><TradeIcon />Trade</button>
      <button type="button" className="wl-act" disabled={Boolean(limitWhy)} title={limitWhy ?? `Limit order for ${symbol}`} onClick={() => onOrder('limit', item.chainId, orderToken)}><LimitIcon />Limit</button>
      <button type="button" className="wl-act" disabled={Boolean(dcaWhy)} title={dcaWhy ?? `DCA into ${symbol}`} onClick={() => onOrder('dca', item.chainId, orderToken)}><DcaIcon />DCA</button>
      {!sharedCode && <button type="button" className="wl-act wl-remove" aria-label={`Remove ${symbol}`} title="Remove"
        onClick={() => void run(() => removeFromWatchlist(item), `${symbol} removed.`)}><RemoveIcon /></button>}
    </div>;
  }

  const flow = (quote: Quote | undefined) => (quote?.buys1h == null || quote.sells1h == null ? '—'
    : <><span className="positive">{quote.buys1h.toLocaleString('en-US')}</span><span className="wl-slash">/</span><span className="negative">{quote.sells1h.toLocaleString('en-US')}</span></>);

  // ---------- The list bar: one word per list, the open one in mint; actions for the open list on the right ----------
  const sharedList = shared.data;
  const listBar = sharedCode ? (
    <div className="wl-bar">
      <div className="wl-tabs"><span className="wl-shared-name"><ShareIcon />{shared.data?.name ?? (shared.isError ? 'Not found' : '…')}</span></div>
      <div className="wl-bar-actions">
        {sharedList && <button type="button" className="wl-act" title={signedIn ? 'Save a copy to your lists' : 'Connect to save a copy'}
          onClick={() => { if (!signedIn) { notify('Connect first.', 'info'); onSignIn(); return; } void run(async () => { await createList(sharedList.name, sharedList.items); closeShared(); }, 'Saved.'); }}><SaveIcon />Save</button>}
        {signedIn && <button type="button" className="wl-act wl-quiet" onClick={closeShared}>My lists</button>}
      </div>
    </div>
  ) : (
    <div className="wl-bar">
      <div className="wl-tabs" role="tablist" aria-label="Your lists">
        {lists.map((list) => renaming === list.id ? (
          <input key={list.id} ref={renameRef} className="wl-rename" aria-label="List name" defaultValue={list.name} maxLength={32}
            onBlur={(event) => saveRename(list.id, event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setRenaming(null); }} />
        ) : (
          <button key={list.id} type="button" role="tab" aria-selected={list.id === active?.id} onClick={() => setActiveList(list.id)}
            onDoubleClick={() => setRenaming(list.id)}>{list.name}<span className="num">{list.items.length}</span></button>
        ))}
        {/* At the list limit the + says so. */}
        <button type="button" className={`wl-new${atLimit ? ' is-limit' : ''}`} aria-label="New list" title={atLimit ? `All ${maxLists} lists in use. Delete one to start another.` : `New list (${lists.length} of ${maxLists})`}
          onClick={() => void run(() => createList())}><PlusIcon />{lists.length ? '' : 'New list'}</button>
      </div>
      {active && (confirmDelete ? (
        <div className="wl-bar-actions" role="group" aria-label="Delete this list?">
          <span className="wl-confirm">Delete “{active.name}”?</span>
          <button type="button" className="wl-act wl-danger" onClick={() => { setConfirmDelete(false); void run(() => deleteList(active.id), 'Deleted.'); }}>Delete</button>
          <button type="button" className="wl-act wl-quiet" onClick={() => setConfirmDelete(false)}>Keep</button>
        </div>
      ) : (
        <div className="wl-bar-actions">
          <button type="button" className="wl-act" title="Copy a link to this list" onClick={() => void share()}><ShareIcon />Share</button>
          <button type="button" className="wl-act wl-quiet" aria-label="Rename list" title="Rename" onClick={() => setRenaming(active.id)}><PencilIcon /></button>
          <button type="button" className="wl-act wl-quiet" aria-label="Delete list" title="Delete list" onClick={() => setConfirmDelete(true)}><TrashIcon /></button>
        </div>
      ))}
    </div>
  );

  const addForm = (
    <div className="wl-add wl-paste">
      <PasteToken placeholder="Paste a token address to add" supports={(id) => APP_MARKET_CHAIN_IDS.has(id)} clearAfterPick onPick={addPicked} />
    </div>
  );

  const loading = sharedCode ? shared.isPending : !loaded;
  const empty = sharedCode
    ? <div className="wl-empty"><StarIcon /><strong>{shared.isError ? 'This list doesn’t exist' : 'Nothing on this list'}</strong>{shared.isError && <span>Check the link and try again.</span>}</div>
    : <div className="wl-empty"><StarIcon /><strong>No tokens yet</strong><span>Paste a token address above to add it here.</span></div>;

  // No proven wallet: lists belong to a wallet (a shared link still opens for anyone).
  if (!sharedCode && loaded && !signedIn) {
    return (
      <section className="wl-page">
        <header className="wl-head"><h1>Watchlist</h1><p>Live prices for the tokens you follow. Trade any of them in a tap.</p></header>
        <div className="wl-empty wl-locked">
          <StarIcon />
          <strong>Connect to start a list</strong>
          <span>Lists belong to your wallet. Share any list by link.</span>
          <button type="button" className="primary-button" onClick={onSignIn}>{signInLabel}</button>
        </div>
      </section>
    );
  }

  return (
    <section className="wl-page">
      {/* One row (owner, 4 Dec 2026): the title on the left, the paste field in the middle, the line on the right. */}
      <header className="wl-head has-paste"><h1>Watchlist</h1>{!sharedCode && addForm}<p>Live prices for the tokens you follow. Trade any of them in a tap.</p></header>
      {listBar}

      {loading ? (
        <ul className="wl-list" aria-busy="true">{Array.from({ length: 3 }, (_, index) => <li key={index} className="wl-item"><span className="skeleton payouts-skeleton-row" /></li>)}</ul>
      ) : !rows.length ? empty : isPhone ? (
        <ul className="wl-list">
          {rows.map((row) => {
            const key = keyOf(row.item);
            const open = openRow === key;
            const move = row.quote?.change24h;
            const isSwiped = swiped === key;
            const face = <>
                <button type="button" className="wl-item-main" aria-expanded={open} onClick={() => {
                  // The tap that ends a swipe, or a tap on a row showing Remove, only slides it back.
                  if (dragged.current) { dragged.current = false; return; }
                  if (isSwiped) { setSwiped(null); return; }
                  setOpenRow(open ? null : key);
                }}>
                  <span className="wl-mark"><TokenMark symbol={row.symbol} logo={row.logo} /><ChainLogo className="wl-mark-chain" src={chainIcon(row.item.chainId)} name={getAppChainLabel(row.item.chainId)} /></span>
                  <span className="wl-name"><strong>{row.symbol}</strong><small>{getAppChainLabel(row.item.chainId)}</small></span>
                  <span className="wl-nums num"><strong>{price(row.quote?.price)}</strong><small className={move == null ? '' : move >= 0 ? 'positive' : 'negative'}>{change(move)}</small></span>
                </button>
                <dl className="wl-meta num">
                  <div><dt>MCap</dt><dd>{money(row.quote?.marketCap)}</dd></div>
                  <div><dt>Liq</dt><dd>{money(row.quote?.liquidity)}</dd></div>
                  <div><dt>Vol</dt><dd>{money(row.quote?.volume24h)}</dd></div>
                  <div title="Buys / sells in the last hour"><dt>1h</dt><dd>{flow(row.quote)}</dd></div>
                  <div title="Pair age"><dt>Age</dt><dd>{age(row.quote?.pairCreatedAt)}</dd></div>
                </dl>
                {open && <div className="wl-item-actions">{actions(row)}</div>}
            </>;
            // A shared list is read-only: no swipe.
            if (sharedCode) return <li key={key} className={`wl-item${open ? ' is-open' : ''}`}>{face}</li>;
            return (
              <li key={key} data-swipe-key={key} className={`wl-item wl-swipe${open ? ' is-open' : ''}${isSwiped ? ' is-swiped' : ''}`}
                style={{ '--swipe': `${isSwiped ? -SWIPE_W : 0}px`, '--swipe-p': isSwiped ? 1 : 0 } as React.CSSProperties}
                onTouchStart={(event) => dragStart(event, key)} onTouchMove={dragMove} onTouchEnd={dragEnd} onTouchCancel={dragEnd}>
                <div className="wl-swipe-face">{face}</div>
                <button type="button" className="wl-swipe-remove" aria-label={`Remove ${row.symbol}`} tabIndex={isSwiped ? 0 : -1} aria-hidden={!isSwiped}
                  onClick={() => { setSwiped(null); void run(() => removeFromWatchlist(row.item), `${row.symbol} removed.`); }}>
                  <TrashIcon />Remove
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="wl-scroll">
          <table className="wl-table">
            <thead><tr>
              <th scope="col">Token</th><th scope="col" className="num">Price</th><th scope="col" className="num">24h</th>
              <th scope="col" className="num">Market cap</th><th scope="col" className="num">Liquidity</th><th scope="col" className="num">24h volume</th>
              <th scope="col" className="num" title="Buys / sells in the last hour">1h buys / sells</th><th scope="col" className="num">Pair age</th>
              <th scope="col"><span className="visually-hidden">Actions</span></th>
            </tr></thead>
            <tbody>
              {rows.map((row) => {
                const move = row.quote?.change24h;
                const pending = quotes.isPending && !row.quote;
                const cell = (value: React.ReactNode) => (pending ? '…' : value);
                return (
                  <tr key={keyOf(row.item)}>
                    <td>
                      <div className="wl-token">
                        <span className="wl-mark"><TokenMark symbol={row.symbol} logo={row.logo} /><ChainLogo className="wl-mark-chain" src={chainIcon(row.item.chainId)} name={getAppChainLabel(row.item.chainId)} /></span>
                        <span className="wl-name"><strong>{row.symbol}</strong><small title={row.item.token}>{row.name && row.name !== row.symbol ? `${row.name} · ` : ''}{getAppChainLabel(row.item.chainId)}</small></span>
                      </div>
                    </td>
                    <td className="num">{cell(price(row.quote?.price))}</td>
                    <td className={`num ${move == null ? '' : move >= 0 ? 'positive' : 'negative'}`}>{cell(change(move))}</td>
                    <td className="num">{cell(money(row.quote?.marketCap))}</td>
                    <td className="num">{cell(money(row.quote?.liquidity))}</td>
                    <td className="num">{cell(money(row.quote?.volume24h))}</td>
                    <td className="num wl-flow">{cell(flow(row.quote))}</td>
                    <td className="num">{cell(age(row.quote?.pairCreatedAt))}</td>
                    <td className="wl-actions-td">{actions(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
