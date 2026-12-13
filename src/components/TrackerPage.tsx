import { useBrowserAlerts } from './AlertsCenter';
import { LIMITS } from '../lib/limits';
import { DcaIcon, LimitIcon, TradeIcon } from './TradeIcons';
import { COW_CHAIN_IDS } from '../lib/cow-orders';
import { getTransactionExplorerUrl, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';
import { openNotifications } from '../lib/alerts-center';
import { usePhone } from '../lib/use-phone';
import MobileSheet from './MobileSheet';
import { BellIcon } from './AlertIcons';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { relayChainForZerion, zerionChainLabel } from '../lib/zerion-chains';
import { track } from '../lib/analytics';
import { useToast } from './ToastProvider';

type Followed = { wallet: string; label: string | null; alerts: boolean; createdAt: string };
type TrackerState = { signedIn: boolean; wallets: Followed[]; contact?: { email: string | null; emailVerifiedAt: string | null } | null; channels: { email: boolean }; allowance?: { limit: number; level?: string; next?: { level: string; limit: number } | null }; realtime?: string[] };
type Trade = { hash: string; at: string; side: string; chain: string; tokenSymbol: string; tokenName: string; tokenIcon: string | null; tokenAddress: string | null; amountUsd: number | null };

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
const isAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86_400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86_400)}d ago`;
};
const VERB: Record<string, string> = { buy: 'bought', sell: 'sold', send: 'sent', receive: 'received' };
/** Short label on the left of each feed row. */
const SIDE_LABEL: Record<string, string> = { buy: 'Buy', sell: 'Sell', send: 'Sent', receive: 'In' };
/** The trade on its chain's explorer: Solscan for Solana, the chain's own explorer for EVM (Blockscan when the chain is unknown). */
function txUrl(chain: string, hash: string) {
  const chainId = relayChainForZerion(chain);
  if (chainId === RELAY_SOLANA_CHAIN_ID || /solana/i.test(chain)) return `https://solscan.io/tx/${hash}`;
  return chainId ? getTransactionExplorerUrl(chainId, hash) : `https://blockscan.com/tx/${hash}`;
}
const explorerName = (chain: string) => (relayChainForZerion(chain) === RELAY_SOLANA_CHAIN_ID || /solana/i.test(chain) ? 'Solscan' : 'the explorer');
function ShieldIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Z" /><path d="m9 12 2 2 4-4" /></svg>;
}
/** Sample rows shown (dimmed, labelled as an example) while nobody is followed yet. Not real trades. */
const PREVIEW_TRADES = [
  { who: 'Smart trader', side: 'buy', token: 'SOL', chain: 'Solana', when: 'just now', amount: '$12,400' },
  { who: '0x7a3f…c41e', side: 'buy', token: 'ETH', chain: 'Base', when: '2m ago', amount: '$8,150' },
  { who: 'Fund wallet', side: 'sell', token: 'ARB', chain: 'Arbitrum', when: '9m ago', amount: '$25,000' },
  { who: 'Smart trader', side: 'buy', token: 'JUP', chain: 'Solana', when: '14m ago', amount: '$3,900' },
  { who: '0x7a3f…c41e', side: 'send', token: 'WBTC', chain: 'Ethereum', when: '31m ago', amount: '$41,300' },
  { who: 'Fund wallet', side: 'buy', token: 'HYPE', chain: 'HyperEVM', when: '1h ago', amount: '$19,750' },
] as const;
const avatarHue = (value: string) => [...value].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

async function readJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const response = await fetch(input, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || 'Something went wrong. Try again.');
  return body as T;
}

function WalletAvatar({ wallet }: { wallet: string }) {
  return <span className="tk-avatar" style={{ '--h': avatarHue(wallet) } as CSSProperties} aria-hidden="true">{wallet.startsWith('0x') ? wallet.slice(2, 4).toUpperCase() : wallet.slice(0, 2)}</span>;
}

export default function TrackerPage({ signedIn, onSignIn, signInLabel, onTrade, onCheckSafety, onOrder }: {
  signedIn: boolean;
  onSignIn: () => void;
  signInLabel: string;
  onTrade: (chainId: number, address: string, info: { symbol: string; name: string; imageUrl?: string }) => void;
  onCheckSafety: (chainId: number, address: string) => void;
  /** Opens Limit or DCA pre-filled to buy this token with USDC. */
  onOrder: (mode: 'limit' | 'dca', chainId: number, token: { address: string; symbol: string; name: string; logo?: string }) => void;
}) {
  const notify = useToast();
  const queryClient = useQueryClient();
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [filter, setFilter] = useState<'all' | 'buy' | 'sell' | 'transfers'>('all');
  const [onlyWallet, setOnlyWallet] = useState<string | null>(null);
  const [feedPage, setFeedPage] = useState(1);
  useEffect(() => { setFeedPage(1); }, [filter, onlyWallet]);
  const isPhone = usePhone();
  const [followingOpen, setFollowingOpen] = useState(false);
  const closeFollowing = useMemo(() => () => setFollowingOpen(false), []);
  const desktopAlerts = useBrowserAlerts();

  const state = useQuery<TrackerState>({ queryKey: ['picoswap', 'tracker', signedIn], queryFn: () => readJson('/api/tracker'), staleTime: 30_000 });
  const wallets = state.data?.wallets ?? [];
  const labels = useMemo(() => new Map(wallets.map((w) => [w.wallet, w.label])), [wallets]);

  const feeds = useQueries({
    queries: wallets.map((w) => ({
      queryKey: ['picoswap', 'tracker-activity', w.wallet],
      queryFn: () => readJson<{ wallet: string; activity: Trade[] }>(`/api/tracker/activity?wallet=${encodeURIComponent(w.wallet)}`),
      staleTime: 20_000, refetchInterval: 30_000, retry: 1, retryDelay: 3_000,
    })),
  });
  const feed = useMemo(() => feeds.flatMap((q) => (q.data ? q.data.activity.map((item) => ({ ...item, wallet: q.data!.wallet })) : []))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 120), [feeds]);
  const visibleFeed = feed.filter((item) => (!onlyWallet || item.wallet === onlyWallet)
    && item.side !== 'receive' && (filter === 'all' || (filter === 'transfers' ? item.side === 'send' : item.side === filter)));
  // 15 trades per page on desktop (10 on phones); the page resets when the filter changes.
  const FEED_PAGE_SIZE = isPhone ? 10 : 15;
  const feedPages = Math.max(1, Math.ceil(visibleFeed.length / FEED_PAGE_SIZE));
  const currentFeedPage = Math.min(feedPage, feedPages);
  const pagedFeed = visibleFeed.slice((currentFeedPage - 1) * FEED_PAGE_SIZE, currentFeedPage * FEED_PAGE_SIZE);
  const feedError = feeds.find((q) => q.error)?.error?.message;
  const feedLoading = feeds.some((q) => q.isPending);

  // While the page is open, announce trades that happen from now on. Each wallet's history is taken in silently the
  // first time its feed loads (page open, or right after you follow it), so following a wallet never replays its past
  // trades as alerts. A trade only alerts if it happened after that wallet's first load (late-indexed old trades stay quiet).
  const seen = useRef(new Set<string>());
  const watchingSince = useRef(new Map<string, number>());
  useEffect(() => {
    const canAlert = desktopAlerts && typeof Notification !== 'undefined' && Notification.permission === 'granted';
    for (const query of feeds) {
      const data = query.data;
      if (!data) continue;
      const since = watchingSince.current.get(data.wallet);
      if (since == null) {
        for (const item of data.activity) seen.current.add(item.hash);
        watchingSince.current.set(data.wallet, Date.now());
        continue;
      }
      for (const item of data.activity) {
        if (seen.current.has(item.hash)) continue;
        seen.current.add(item.hash);
        if (!canAlert || !(Date.parse(item.at) >= since - 60_000)) continue;
        // Same rule as push alerts: buys, sells, and sends of $50 or more. Received tokens never alert.
        if (!(item.side === 'buy' || item.side === 'sell' || (item.side === 'send' && (item.amountUsd ?? 0) >= 50))) continue;
        try { new Notification('PicoSwap wallet alert', { body: `${labels.get(data.wallet) || short(data.wallet)} ${VERB[item.side] ?? 'traded'} ${item.tokenSymbol}${item.amountUsd ? ` (${usd.format(item.amountUsd)})` : ''}`, icon: '/favicon.svg' }); } catch { /* ignore */ }
      }
    }
  }, [feeds, desktopAlerts, labels]);

  async function post<T = unknown>(body: Record<string, unknown>, success?: string) {
    try {
      const result = await readJson<T>('/api/tracker', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (success) notify(success, 'success');
      await queryClient.invalidateQueries({ queryKey: ['picoswap', 'tracker'] });
      return result;
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Couldn’t save. Try again.', 'error'); return null; }
  }

  async function follow(wallet: string, walletLabel?: string) {
    if (!signedIn) { onSignIn(); return; }
    if (await post({ action: 'follow', wallet, label: walletLabel || undefined }, 'Following.')) {
      track('wallet_followed', { source: 'manual' });
      setAddress(''); setLabel('');
    }
  }




  const followingBody = (
    <>
    {!signedIn ? (
      <p className="tk-muted">Connect to follow wallets and get alerts.</p>
    ) : !wallets.length ? <p className="tk-muted">Paste an address above to follow a wallet.</p> : (
      <ul className="tk-wallets">
        {wallets.map((w) => (
          <li key={w.wallet}>
            <WalletAvatar wallet={w.wallet} />
            <button type="button" className="tk-wallet-main" onClick={() => setOnlyWallet(onlyWallet === w.wallet ? null : w.wallet)}>
              <strong>{w.label || short(w.wallet)}</strong><small className="mono">{short(w.wallet)}</small>
            </button>
            <label className="trade-switch tk-mini-switch" title={w.alerts ? 'Alerts on' : 'Alerts off'}>
              <input type="checkbox" role="switch" aria-label={`Alerts for ${w.label || w.wallet}`} checked={w.alerts} onChange={(event) => void post({ action: 'alerts', wallet: w.wallet, enabled: event.target.checked })} />
            </label>
            <button type="button" className="tk-icon" aria-label={`Unfollow ${w.label || w.wallet}`} title="Unfollow" onClick={() => void post({ action: 'unfollow', wallet: w.wallet })}>✕</button>
          </li>
        ))}
      </ul>
    )}
    </>
  );
  const followLimit = state.data?.allowance?.limit ?? LIMITS.trackerWallets;

  return (
    <section className="tk-page">
      {/* Phones: Following and Notifications sit on the tab row as two quiet controls, each opening a sheet. */}
      {isPhone && <div className="tk-top-actions">
        <button type="button" className="tk-top-following" aria-haspopup="dialog" aria-label={`Following ${wallets.length} of ${followLimit} wallets`} onClick={() => setFollowingOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><path d="M16 5.3a3 3 0 0 1 0 5.4M18 14.4c1.5.7 2.4 2.3 2.7 4.6" /></svg>
          <span className="num">{wallets.length}/{followLimit}</span>
        </button>
        <button type="button" className="tk-top-bell" aria-haspopup="dialog" aria-label="Notifications" onClick={() => openNotifications('channels')}><BellIcon /></button>
      </div>}
      {isPhone && followingOpen && <MobileSheet title={`Following · ${wallets.length}/${followLimit}`} className="tk-following-sheet" onClose={closeFollowing}>{followingBody}</MobileSheet>}
      <header className="pf-head reveal">
        <div style={{ '--i': 0 } as CSSProperties}>
          <span className="eyebrow"><span className="live-dot" aria-hidden="true" /> Tracker · live</span>
          <h1>Follow any wallet</h1>
          <p>See a wallet’s trades as they happen. Get an alert when it buys or sells.</p>
        </div>
      </header>

      <div className="tk-frame">
      <form className="tk-follow" onSubmit={(event) => { event.preventDefault(); const value = address.trim(); if (!isAddress(value)) { notify('That address isn’t valid. Paste an EVM or Solana address.', 'error'); return; } void follow(value, label.trim()); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17a2 2 0 0 1 2 2v1" /><path d="M4 7.5V17a2.5 2.5 0 0 0 2.5 2.5H18a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H6.5A2.5 2.5 0 0 1 4 7.5Z" /><path d="M16 13.75h.01" /></svg>
        <input id="tracker-address" className="tk-follow-address" placeholder="Paste a wallet address" value={address} onChange={(event) => setAddress(event.target.value)} spellCheck={false} aria-label="Wallet address" />
        <input id="tracker-label" className="tk-follow-label" placeholder="Name (optional)" value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} aria-label="Name" />
        <button type="submit" className="primary-button">Follow</button>
      </form>

      <div className="tk-layout">
        <section className="tk-panel tk-feed" aria-labelledby="tk-feed-title">
          <div className="tk-panel-head">
            <div className="tkf-title"><h2 id="tk-feed-title">Live feed</h2><span>Newest first · updates every 30 s</span></div>
            <div className="segmented tk-filter" role="group" aria-label="Filter">
              {(['all', 'buy', 'sell', 'transfers'] as const).map((value) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{({ all: 'All', buy: 'Buys', sell: 'Sells', transfers: 'Transfers' } as const)[value]}</button>)}
            </div>
          </div>
          {onlyWallet && <button type="button" className="tk-chip" onClick={() => setOnlyWallet(null)}>Showing {labels.get(onlyWallet) || short(onlyWallet)} · Clear ✕</button>}
          {feedError && <p className="pf-error">{feedError}</p>}
          <ul className="tk-feed-list">
            {!isPhone && pagedFeed.length > 0 && (
              <li className="tkf-head" aria-hidden="true">
                <span>Type</span><span>Token</span><span className="num">Value</span><span>Wallet · Tx</span><span>When</span><span />
              </li>
            )}
            {pagedFeed.map((item) => {
              const chainId = relayChainForZerion(item.chain);
              const canLimit = chainId != null && (chainId === RELAY_SOLANA_CHAIN_ID || (COW_CHAIN_IDS as readonly number[]).includes(chainId));
              const canDca = chainId === RELAY_SOLANA_CHAIN_ID;
              const token = { address: item.tokenAddress ?? '', symbol: item.tokenSymbol, name: item.tokenName, logo: item.tokenIcon ? `/api/token-image?url=${encodeURIComponent(item.tokenIcon)}` : undefined };
              const actions = chainId && item.tokenAddress ? (
                <div className="tkf-actions">
                  <button type="button" className="secondary-button tkf-trade" onClick={() => onTrade(chainId, item.tokenAddress!, { symbol: item.tokenSymbol, name: item.tokenName, imageUrl: item.tokenIcon ?? undefined })}><TradeIcon />Trade</button>
                  {canLimit && <button type="button" className="icon-button tkf-icon" title={`Limit order: buy ${item.tokenSymbol} at your price`} aria-label={`Limit order on ${item.tokenSymbol}`} onClick={() => onOrder('limit', chainId, token)}><LimitIcon /></button>}
                  {canDca && <button type="button" className="icon-button tkf-icon" title={`DCA into ${item.tokenSymbol}`} aria-label={`DCA into ${item.tokenSymbol}`} onClick={() => onOrder('dca', chainId, token)}><DcaIcon /></button>}
                  <button type="button" className="icon-button tkf-icon" title={`PicoSafety check for ${item.tokenSymbol}`} aria-label={`Safety check for ${item.tokenSymbol}`} onClick={() => onCheckSafety(chainId, item.tokenAddress!)}><ShieldIcon /></button>
                </div>
              ) : <span />;
              if (!isPhone) {
                const label = labels.get(item.wallet);
                return (
                  <li key={`${item.wallet}:${item.hash}`} className={`tkf-row tkf-row-wide is-${item.side}`}>
                    <span className="tkf-side">{SIDE_LABEL[item.side] ?? 'Traded'}</span>
                    <div className="tkf-token">
                      {item.tokenIcon ? <img src={token.logo} alt="" loading="lazy" /> : <span className="portfolio-token-fallback">{item.tokenSymbol.slice(0, 1)}</span>}
                      <span><strong>{item.tokenSymbol}</strong>{item.tokenName && item.tokenName !== item.tokenSymbol && <small>{item.tokenName}</small>}</span>
                    </div>
                    <span className="tkf-value num">{item.amountUsd ? usd.format(item.amountUsd) : '—'}</span>
                    <a className="tkf-wallet" href={txUrl(item.chain, item.hash)} target="_blank" rel="noreferrer" title={`Open this transaction on ${explorerName(item.chain)}`}>
                      <strong>{label || short(item.wallet)}</strong>
                      <small className="mono">{short(item.hash)} ↗</small>
                    </a>
                    <span className="tkf-time" title={new Date(item.at).toLocaleString()}>{ago(item.at)}<small>{zerionChainLabel(item.chain)}</small></span>
                    {actions}
                  </li>
                );
              }
              return (
                <li key={`${item.wallet}:${item.hash}`} className={`tkf-row is-${item.side}`}>
                  <span className="tkf-side">{SIDE_LABEL[item.side] ?? 'Traded'}</span>
                  <div className="tk-feed-token">{item.tokenIcon ? <img src={token.logo} alt="" loading="lazy" /> : <span className="portfolio-token-fallback">{item.tokenSymbol.slice(0, 1)}</span>}</div>
                  <div className="tkf-text">
                    <p><button type="button" className="tk-who" title="Show only this wallet" onClick={() => setOnlyWallet(item.wallet)}>{labels.get(item.wallet) || short(item.wallet)}</button> {VERB[item.side] ?? 'traded'} {item.amountUsd ? <><strong className="num">{usd.format(item.amountUsd)}</strong> of </> : null}<strong>{item.tokenSymbol}</strong></p>
                    <small>{zerionChainLabel(item.chain)} · {ago(item.at)}{labels.get(item.wallet) ? ` · ${short(item.wallet)}` : ''}</small>
                  </div>
                  {chainId && item.tokenAddress ? (
                    <div className="tkf-actions">
                      <button type="button" className="secondary-button tkf-trade" onClick={() => onTrade(chainId, item.tokenAddress!, { symbol: item.tokenSymbol, name: item.tokenName, imageUrl: item.tokenIcon ?? undefined })}><TradeIcon />Trade</button>
                      {canLimit && <button type="button" className="icon-button tkf-icon" title={`Limit order: buy ${item.tokenSymbol} at your price`} aria-label={`Limit order on ${item.tokenSymbol}`} onClick={() => onOrder('limit', chainId, token)}><LimitIcon /></button>}
                      {canDca && <button type="button" className="icon-button tkf-icon" title={`DCA into ${item.tokenSymbol}`} aria-label={`DCA into ${item.tokenSymbol}`} onClick={() => onOrder('dca', chainId, token)}><DcaIcon /></button>}
                      <button type="button" className="icon-button tkf-icon" title={`PicoSafety check for ${item.tokenSymbol}`} aria-label={`Safety check for ${item.tokenSymbol}`} onClick={() => onCheckSafety(chainId, item.tokenAddress!)}><ShieldIcon /></button>
                    </div>
                  ) : <span />}
                </li>
              );
            })}
            {!visibleFeed.length && (wallets.length || feedLoading) && (
              <li className="tk-empty">{feedLoading ? 'Loading trades…' : 'No trades here yet.'}</li>
            )}
          </ul>
          {!wallets.length && !feedLoading && (
            <div className="tk-preview">
              <ul className="tk-feed-list" aria-hidden="true">
                {PREVIEW_TRADES.map((item) => (
                  <li key={item.who + item.token} className={`tkf-row is-${item.side}`}>
                    <span className="tkf-side">{SIDE_LABEL[item.side]}</span>
                    <div className="tk-feed-token"><span className="portfolio-token-fallback">{item.token.slice(0, 1)}</span></div>
                    <div className="tkf-text"><p><span className="tk-who">{item.who}</span> {VERB[item.side]} <strong className="num">{item.amount}</strong> of <strong>{item.token}</strong></p><small>{item.chain} · {item.when}</small></div>
                    <div className="tkf-actions"><span className="secondary-button tkf-trade"><TradeIcon />Trade</span><span className="icon-button tkf-icon"><ShieldIcon /></span></div>
                  </li>
                ))}
              </ul>
              <div className="tk-preview-note">
                <span className="chip">Example feed</span>
                <strong>Your feed is empty</strong>
                <span>Follow a wallet above to see its trades here.</span>
              </div>
            </div>
          )}
          {feedPages > 1 && (
            <nav className="table-pagination pager tk-pager" aria-label="Feed pages">
              <button type="button" className="pager-prev" onClick={() => setFeedPage(Math.max(1, currentFeedPage - 1))} disabled={currentFeedPage <= 1}><span aria-hidden="true">←</span> Previous</button>
              <span className="pager-status">Page <strong>{currentFeedPage}</strong> of {feedPages}</span>
              <button type="button" className="pager-next" onClick={() => setFeedPage(Math.min(feedPages, currentFeedPage + 1))} disabled={currentFeedPage >= feedPages}>Next <span aria-hidden="true">→</span></button>
            </nav>
          )}
        </section>

        {!isPhone && <aside className="tk-side-col">
          <section className="tk-panel tk-following" aria-labelledby="tk-following-title">
            <div className="tk-panel-head tk-following-head"><h2 id="tk-following-title">Following</h2><span className="tk-count num">{wallets.length}/{state.data?.allowance?.limit ?? LIMITS.trackerWallets}</span></div>
            {followingBody}
          </section>

          <section className="tk-panel tk-notify-card" aria-labelledby="tk-notify-title">
            <div className="tk-panel-head">
              <div>
                <h2 id="tk-notify-title">Notifications</h2>
                <span>{state.data?.realtime?.length ? `Instant on ${state.data.realtime.join(', ')}. Other chains within minutes.` : 'Get an alert when a wallet you follow trades.'}</span>
              </div>
              <span className={`tk-alerts-count${desktopAlerts ? ' is-on' : ''}`}>{desktopAlerts ? 'On' : 'Off'}</span>
            </div>
            <ul className="tk-notify-status" aria-label="Alert channels">
              <li className={desktopAlerts ? 'is-on' : ''}><i aria-hidden="true" />Browser</li>
            </ul>
            <div className="tk-notify-actions">
              <button type="button" className="primary-button" onClick={() => openNotifications('channels')}>Set up alerts</button>
            </div>
          </section>

        </aside>}
      </div>
      </div>
    </section>
  );
}
