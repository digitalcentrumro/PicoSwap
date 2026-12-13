import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import MobileSheet from './MobileSheet';
import { balanceFormat, formatUsd, useWalletBalances } from '../lib/use-wallet-balances';
import ChainLogo from './ChainLogo';
import RollingNumber from './RollingNumber';
import { useRelayNetworks } from './Web3Providers';
import { usePhone } from '../lib/use-phone';

/** The chain whose icon stands for each wallet: Solana, Ethereum (EVM). */
const WALLET_CHAIN: Record<'solana' | 'eip155', number> = { solana: 792703809, eip155: 1 };

/**
 * The Wallets window (tap the top-right button once a wallet is connected), wallet model v3 (owner, 4 Dec 2026: no
 * PicoSwap accounts). Top: the proven wallet, with Deposit · Withdraw · Buy crypto · Connect wallet. Main column: the
 * portfolio of every connected wallet. Side column: the connected wallets (Copy, Export for the one Privy made,
 * Disconnect), then Invite friends, Notifications, My Activity, Wrapped, and Disconnect all.
 * On phones it is the bottom sheet, the same pieces in one column; on larger screens a wide centred window.
 */
type Namespace = 'solana' | 'eip155';
export type MenuWallet = { namespace: Namespace; address: string; name: string; picoswap: boolean };
export type WalletMenuProps = {
  /** The wallet proven with a signature (the session), or null while none is. */
  provenAddress: string | null;
  /** The address at the top: the proven wallet, else the active one. */
  shownAddress: string;
  /** Proves the active wallet (one signature; none for the one Privy made). */
  onVerify: () => void;
  verifying?: boolean;
  /** Every connected wallet; `picoswap`: the one Privy made for an email / Google / X login. */
  wallets: MenuWallet[];
  onClose: () => void;
  onCopied: () => void;
  /** Shows the private key of the wallet Privy made, so the user can keep a copy. */
  onExport: (namespace: Namespace) => void;
  /** Money in and out of the wallet Privy made (only when there is one). */
  onDeposit?: () => void;
  onWithdraw?: () => void;
  /** Buy crypto (card, Apple Pay, bank). */
  onBuyCrypto?: () => void;
  /** Connects one more wallet (MetaMask, Solflare…). */
  onConnectOwn?: () => void;
  onDisconnectWallet: (address: string) => Promise<unknown>;
  onDisconnect: () => Promise<void>;
  /** The links under the wallets. `group`: rows of one group sit together, a gap between groups. */
  links: { label: string; hint?: string; icon: ReactNode; run: () => void; group?: string }[];
  /** Portfolio: holdings and PnL of the connected wallets, the dashboard's main column. */
  portfolio?: ReactNode;
};
/** Kept for callers that still ask for a section (a /portfolio link): the dashboard shows every section at once. */
export type Tab = 'wallet' | 'portfolio';

const short = (value: string) => (value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export default function WalletMenu(props: WalletMenuProps) {
  const phone = usePhone();
  const { onClose } = props;
  useEffect(() => {
    if (phone) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phone, onClose]);
  if (phone) return <MobileSheet title="Wallets" onClose={onClose} className="wallet-sheet"><WalletMenuBody {...props} /></MobileSheet>;
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="wallet-pop-layer">
      <button type="button" className="wallet-pop-scrim" aria-label="Close" onClick={onClose} />
      <div className="wallet-pop is-dash" role="dialog" aria-labelledby="wallet-pop-title" data-wide={props.portfolio ? '' : undefined}>
        <div className="wallet-pop-head">
          <h2 id="wallet-pop-title">Wallets</h2>
          <button type="button" className="wallet-pop-close" aria-label="Close wallets" onClick={onClose}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <WalletMenuBody {...props} />
      </div>
    </div>,
    document.body,
  );
}

function WalletMenuBody({ provenAddress, shownAddress, onVerify, verifying = false, wallets, onClose, onCopied, onExport, onDeposit, onWithdraw, onBuyCrypto, onConnectOwn, onDisconnectWallet, onDisconnect, links, portfolio }: WalletMenuProps) {
  const [copied, setCopied] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [dropping, setDropping] = useState<string | null>(null);
  // Key balances under the first wallet of each kind: SOL + USDC, ETH + USDC (all EVM chains). The Privy wallet comes first.
  const first = (namespace: Namespace) => wallets.find((wallet) => wallet.namespace === namespace)?.address ?? null;
  const balances = useWalletBalances({ solana: first('solana'), evm: first('eip155'), bitcoin: null });
  const { chains } = useRelayNetworks();
  const chainIcon = (namespace: Namespace) => chains.find((chain) => chain.id === WALLET_CHAIN[namespace])?.iconUrl;
  const copy = (value: string) => {
    void navigator.clipboard?.writeText(value).then(() => { setCopied(value); onCopied(); window.setTimeout(() => setCopied(null), 1600); }).catch(() => undefined);
  };
  // Same spelling as the wallet rows below (test 8, 30 Nov: header showed 0xe1…0d36, the row 0xe1…0D36).
  const topAddress = wallets.find((wallet) => same(wallet.address, shownAddress))?.address ?? shownAddress;
  const proven = Boolean(provenAddress && same(provenAddress, topAddress));
  const balanceRow = (namespace: Namespace) => {
    const row = balances.find((entry) => entry.kind === (namespace === 'eip155' ? 'evm' : 'solana'));
    if (!row) return null;
    return <span className="wallet-menu-bal num" aria-busy={row.loading || undefined}>
      {row.items.map((item, index) => <span key={item.symbol} style={{ '--i': index } as CSSProperties}><b>{row.loading ? '—' : <RollingNumber value={item.amount} format={balanceFormat(item.symbol)} />}</b> {item.symbol}</span>)}
      {!row.loading && row.usd != null && <em><RollingNumber value={row.usd} format={(value) => formatUsd(value) ?? ''} /></em>}
    </span>;
  };
  const leave = () => { setLeaving(true); void onDisconnect().finally(() => { setLeaving(false); onClose(); }); };
  const actions: Array<{ key: string; label: string; d: string; run: () => void }> = [
    ...(onDeposit ? [{ key: 'deposit', label: 'Deposit', d: 'M12 4v12 M7 11l5 5 5-5 M5 20h14', run: onDeposit }] : []),
    ...(onWithdraw ? [{ key: 'withdraw', label: 'Withdraw', d: 'M12 20V8 M7 13l5-5 5 5 M5 4h14', run: onWithdraw }] : []),
    ...(onBuyCrypto ? [{ key: 'buy', label: 'Buy crypto', d: 'M3 7h18v10H3z M3 11h18 M7 15h3', run: onBuyCrypto }] : []),
    ...(onConnectOwn ? [{ key: 'connect', label: 'Connect wallet', d: 'M12 5v14 M5 12h14', run: onConnectOwn }] : []),
  ];
  return (
    <div className="wallet-menu is-dash">
      {/* The proven wallet, and what you do with money, on one line (owner, 4 Dec 2026: one panel, no tabs). */}
      <header className="wallet-menu-who">
        <span className="wallet-avatar" aria-hidden="true" />
        <span className="wallet-menu-id">
          <span className="wallet-menu-name">
            <span className="wallet-menu-addr"><strong className="mono" title={topAddress}>{short(topAddress)}</strong>{topAddress && <CopyIcon value={topAddress} copied={copied} onCopy={copy} />}</span>
          </span>
          <small>
            <i aria-hidden="true" />
            {proven ? 'Verified' : <>Not verified · <button type="button" className="wallet-menu-text" disabled={verifying} onClick={onVerify}>{verifying ? 'Verifying…' : 'Verify'}</button></>}
          </small>
        </span>
        {actions.length > 0 && (
          <nav className="wallet-dash-actions" aria-label="Money">
            {actions.map((action) => (
              <button key={action.key} type="button" onClick={() => { onClose(); action.run(); }}>
                <Icon d={action.d} /><span>{action.label}</span>
              </button>
            ))}
          </nav>
        )}
      </header>

      <div className={`wallet-dash${portfolio ? '' : ' is-single'}`}>
        {portfolio && <section className="wallet-dash-main wallet-menu-portfolio" aria-label="Portfolio">{portfolio}</section>}
        <aside className="wallet-dash-side">
          {wallets.length > 0 && <section aria-labelledby="wallet-dash-wallets">
            <h3 id="wallet-dash-wallets" className="wallet-dash-label">Connected</h3>
            <ul className="wallet-menu-wallets" aria-label="Your wallets">
              {wallets.map((wallet) => {
                const withBalance = first(wallet.namespace) === wallet.address;
                return (
                  <li key={`${wallet.namespace}:${wallet.address}`} className={withBalance ? 'has-balance' : undefined}>
                    <span className="wallet-menu-chain"><ChainLogo src={chainIcon(wallet.namespace)} name={wallet.name} /></span>
                    {/* Name on top, the address and its copy icon under it (owner, 4 Dec 2026). */}
                    <span className="wallet-menu-label">
                      <span className="wallet-menu-wname">{wallet.name}</span>
                      <span className="wallet-menu-addr"><code title={wallet.address}>{short(wallet.address)}</code><CopyIcon value={wallet.address} copied={copied} onCopy={copy} /></span>
                    </span>
                    <span className="wallet-menu-actions">
                      {wallet.picoswap && <button type="button" className="wallet-menu-text" aria-label={`Export ${wallet.name}`} onClick={() => { onClose(); onExport(wallet.namespace); }}>Export</button>}
                      <button type="button" className="wallet-menu-text is-drop" disabled={dropping !== null}
                        onClick={() => { setDropping(wallet.address); void onDisconnectWallet(wallet.address).finally(() => setDropping(null)); }}>
                        {dropping === wallet.address ? 'Disconnecting…' : 'Disconnect'}
                      </button>
                    </span>
                    {withBalance && balanceRow(wallet.namespace)}
                  </li>
                );
              })}
            </ul>
          </section>}
          {links.length > 0 && (
            <nav className="wallet-menu-links is-profile" aria-label="Shortcuts">
              {links.map((link, index) => (
                <button key={link.label} type="button" className={index > 0 && link.group !== links[index - 1].group ? 'is-group-start' : undefined} onClick={() => { onClose(); link.run(); }}>
                  {link.icon}<span><strong>{link.label}</strong>{link.hint && <small>{link.hint}</small>}</span><Chevron />
                </button>
              ))}
            </nav>
          )}
          <button type="button" className="wallet-menu-disconnect" disabled={leaving} onClick={leave}>
            <Icon d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3 M10 8l-4 4 4 4 M6 12h10" />
            {leaving ? 'Disconnecting…' : 'Disconnect all'}
          </button>
        </aside>
      </div>
    </div>
  );
}

/** Copy, as an icon right after the address (owner, 27 Nov); a tick for a moment once copied. */
function CopyIcon({ value, copied, onCopy }: { value: string; copied: string | null; onCopy: (value: string) => void }) {
  const done = copied === value;
  return (
    <button type="button" className={`wallet-menu-copy${done ? ' is-done' : ''}`} aria-label={done ? 'Copied' : 'Copy address'} title={done ? 'Copied' : 'Copy'} onClick={() => onCopy(value)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{done ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></>}</svg>
    </button>
  );
}

export function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d.split(' M').map((part, index) => <path key={index} d={index ? `M${part}` : part} />)}</svg>;
}

function Chevron() {
  return <svg className="wallet-menu-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;
}
