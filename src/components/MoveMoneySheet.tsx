import { useEffect, useId, useMemo, useState } from 'react';
import { useTwoStepWithdraw } from './TwoStepWithdraw';
import QRCode from 'qrcode';
import { motion } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import AppSheet from './AppSheet';
import { useToast } from './ToastProvider';
import { useWalletSession } from './Web3Providers';
import { NATIVE_RESERVE, sendEvmTransfer, sendSolanaTransfer, transferBalance, TRANSFER_NETWORKS, type TransferAsset, type TransferNetwork } from '../lib/transfers';

/**
 * Deposit / Withdraw (owner, 27 Nov: PicoSwap wallets trade; your own wallets only move money in and out). Deposit:
 * from MetaMask, Phantom… into your PicoSwap wallet, one confirmation in that wallet. Withdraw: from your PicoSwap
 * wallet to one of your wallets or any address, no window. The network's coin or USDC; Solana, Base, Arbitrum,
 * Ethereum. Flat and centred: network tabs, coin, from / to, amount, one button.
 */
export const MOVE_MONEY_EVENT = 'picoswap:move-money';
/** Fired after a deposit or withdrawal lands (Portfolio loads a fresh copy). */
export const BALANCES_CHANGED_EVENT = 'picoswap:balances-changed';
export const openMoveMoney = (mode: 'deposit' | 'withdraw') => window.dispatchEvent(new CustomEvent(MOVE_MONEY_EVENT, { detail: mode }));

const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
const fmt = (value: number) => (value >= 1 ? value.toLocaleString('en-US', { maximumFractionDigits: 4 }) : Number(value.toPrecision(4)).toString());

/** `onDone`: the money was sent (called just before the sheet closes itself), so nothing goes back to Account. */
export default function MoveMoneySheet({ mode, onClose, onDone }: { mode: 'deposit' | 'withdraw'; onClose: () => void; onDone?: () => void }) {
  const twoStep = useTwoStepWithdraw();
  const id = useId();
  const notify = useToast();
  const queryClient = useQueryClient();
  // Always in and out of the account's PicoSwap wallets, whichever wallets trade ("Trade with" in the Account window).
  const { ownWallets, picoswapEvmAddress: evmAddress, picoswapSolanaAddress: solanaAddress, solanaConnection, signWithOwnSolana, picoswapEvmProvider, openConnect } = useWalletSession();
  // Only networks where this account has a PicoSwap wallet.
  const networks = TRANSFER_NETWORKS.filter((entry) => (entry.namespace === 'solana' ? solanaAddress : evmAddress));
  const shownNetworks = networks.length ? networks : TRANSFER_NETWORKS;
  const [networkId, setNetworkId] = useState<TransferNetwork['id']>(() => shownNetworks[0].id);
  const network = shownNetworks.find((entry) => entry.id === networkId) ?? shownNetworks[0];
  const [asset, setAsset] = useState<TransferAsset>('usdc');
  const mine = ownWallets.filter((wallet) => wallet.namespace === network.namespace);
  const picoswap = network.namespace === 'solana' ? solanaAddress : evmAddress;
  const [own, setOwn] = useState<string>('');
  const [other, setOther] = useState('');
  const [amount, setAmount] = useState('');
  const [balance, setBalance] = useState<number | null>(null);
  // busy: waiting for the wallet; confirming: sent, waiting for the network (owner, 27 Nov: the status stays in the app).
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // The user's wallet on this network: the one they picked, else the first.
  const ownAddress = mine.find((wallet) => wallet.address === own)?.address ?? mine[0]?.address ?? '';
  const from = mode === 'deposit' ? ownAddress : picoswap ?? '';
  const to = mode === 'deposit' ? picoswap ?? '' : (other.trim() || ownAddress);
  const coin = asset === 'native' ? network.native : 'USDC';

  useEffect(() => { setAmount(''); setBalance(null); }, [networkId, asset, mode]);
  useEffect(() => {
    if (!from) { setBalance(null); return; }
    let active = true;
    void transferBalance(network, asset, from, solanaConnection).then((value) => { if (active) setBalance(value); }).catch(() => { if (active) setBalance(null); });
    return () => { active = false; };
  }, [from, network, asset, solanaConnection]);

  const max = balance == null ? 0 : Math.max(0, asset === 'native' ? balance - NATIVE_RESERVE[network.id] : balance);
  const value = Number(amount);
  const validTo = network.namespace === 'solana' ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(to) : /^0x[0-9a-fA-F]{40}$/.test(to);
  const ready = Boolean(from) && validTo && value > 0 && value <= (balance ?? 0) + 1e-12 && !busy && to.toLowerCase() !== from.toLowerCase();
  const sourceName = mode === 'deposit' ? mine.find((wallet) => wallet.address === from)?.name ?? 'your wallet' : 'PicoSwap';

  async function submit() {
    if (!ready) return;
    // Two-step confirmation for withdrawals (account model v2, S6).
    if (mode === 'withdraw' && !(await twoStep.confirm({ amount: `${fmt(value)} ${coin}`, to, network: network.label }))) return;
    setBusy(true);
    try {
      if (network.namespace === 'solana') {
        if (!solanaConnection) throw new Error('Solana isn’t reachable right now. Try again shortly.');
        // Deposit: the user's wallet signs (its window). Withdraw: the PicoSwap wallet signs (no window).
        const sign = (transaction: Parameters<typeof signWithOwnSolana>[1]) => signWithOwnSolana(from, transaction);
        await sendSolanaTransfer({ network, asset, from, to, amount, connection: solanaConnection, sign, onSent: () => setConfirming(true) });
      } else {
        const provider = mode === 'deposit' ? await mine.find((wallet) => wallet.address === from)?.getProvider?.() : await picoswapEvmProvider();
        if (!provider) throw new Error('Connect that wallet first.');
        await sendEvmTransfer({ network, asset, from, to, amount, provider, onSent: () => setConfirming(true) });
      }
      // Balances everywhere (sidebar, Portfolio, swap form) read again now, not in a minute.
      // Now, and again after 5 and 15 seconds: the node we read from can be a block or two behind the one that confirmed it.
      const refresh = () => { for (const key of ['live-balance', 'holdings', 'portfolio']) void queryClient.invalidateQueries({ queryKey: ['picoswap', key] }); };
      refresh();
      window.setTimeout(refresh, 5_000);
      window.setTimeout(refresh, 15_000);
      window.dispatchEvent(new Event(BALANCES_CHANGED_EVENT));
      notify(`${mode === 'deposit' ? 'Deposited' : 'Withdrew'} ${fmt(value)} ${coin}.`, 'success');
      onDone?.();
      onClose();
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : '';
      notify(/rejected|denied|cancel/i.test(text) ? 'Cancelled. Nothing was moved.' : /insufficient|gas|fee/i.test(text) ? `Not enough ${network.native} for the network fee.` : text.slice(0, 140) || 'Couldn’t send it. Try again.', 'error');
    } finally { setBusy(false); setConfirming(false); }
  }

  const walletChoices = useMemo(() => mine.map((wallet) => ({ value: wallet.address, label: `${wallet.name} · ${short(wallet.address)}` })), [mine]);
  // No wallet of their own connected on this network: Deposit shows the PicoSwap (Privy) address to send to from an
  // exchange or any wallet, with a QR code.
  const receive = mode === 'deposit' && mine.length === 0;
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!receive || !picoswap) { setQr(''); return; }
    void QRCode.toDataURL(picoswap, { margin: 1, width: 320, errorCorrectionLevel: 'M', color: { dark: '#04130eff', light: '#ffffffff' } }).then(setQr).catch(() => setQr(''));
  }, [receive, picoswap]);

  return (
    <>
    {twoStep.element}
    <AppSheet title={mode === 'deposit' ? 'Deposit' : 'Withdraw'} className="move-money" onClose={onClose}>
      <div className="mm">
        <nav className="mm-tabs" aria-label="Network">
          {shownNetworks.map((entry) => (
            <button key={entry.id} type="button" aria-pressed={entry.id === networkId} onClick={() => setNetworkId(entry.id)}>
              {entry.label}{entry.id === networkId && <motion.i layoutId={`${id}-net`} aria-hidden="true" />}
            </button>
          ))}
        </nav>
        {!receive && <div className="mm-assets" role="radiogroup" aria-label="Coin">
          {(['usdc', 'native'] as const).map((key) => (
            <button key={key} type="button" role="radio" aria-checked={asset === key} onClick={() => setAsset(key)}>{key === 'usdc' ? 'USDC' : network.native}</button>
          ))}
        </div>}

        {receive ? <>
          <div className="mm-receive">
            {qr && <img src={qr} alt={`QR code of your ${network.label} address`} width={160} height={160} />}
            <code className="mono">{picoswap ?? '—'}</code>
            <button type="button" className="primary-button mm-go" disabled={!picoswap} onClick={() => {
              if (!picoswap) return;
              void navigator.clipboard?.writeText(picoswap).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }).catch(() => undefined);
            }}>{copied ? 'Copied' : 'Copy address'}</button>
          </div>
          <p className="mm-note">Send USDC or {network.native} on {network.label} only.</p>
        </> : <>
        <dl className="mm-route">
          <div>
            <dt>From</dt>
            <dd>
              {mode === 'withdraw' ? <span>PicoSwap {network.namespace === 'solana' ? 'Solana' : 'EVM'} <code className="mono">{picoswap ? short(picoswap) : '—'}</code></span>
                : walletChoices.length > 1 ? <select value={ownAddress} onChange={(event) => setOwn(event.target.value)} aria-label="Your wallet">{walletChoices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select>
                : walletChoices.length === 1 ? <span>{walletChoices[0].label}</span>
                : <button type="button" className="text-button mm-connect" onClick={() => { onClose(); openConnect(network.namespace); }}>Connect a {network.label} wallet</button>}
            </dd>
          </div>
          <div>
            <dt>To</dt>
            <dd>
              {mode === 'deposit' ? <span>PicoSwap {network.namespace === 'solana' ? 'Solana' : 'EVM'} <code className="mono">{picoswap ? short(picoswap) : '—'}</code></span> : (
                <span className="mm-to">
                  {walletChoices.length > 0 && !other && <span>{walletChoices.find((choice) => choice.value === ownAddress)?.label}</span>}
                  <input className="mono" value={other} onChange={(event) => setOther(event.target.value.trim())} placeholder={walletChoices.length ? 'or paste another address' : `${network.label} address`} spellCheck={false} autoComplete="off" aria-label="Send to address" />
                </span>
              )}
            </dd>
          </div>
        </dl>

        <label className="mm-amount" htmlFor={`${id}-amount`}>
          <input id={`${id}-amount`} inputMode="decimal" value={amount} placeholder="0" onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1'))} />
          <span>{coin}</span>
        </label>
        <p className="mm-balance">
          {balance == null ? '—' : <>Balance <b className="num">{fmt(balance)} {coin}</b></>}
          {max > 0 && <button type="button" className="text-button" onClick={() => setAmount(String(Math.floor(max * 1e6) / 1e6))}>Max</button>}
        </p>

        <button type="button" className="primary-button mm-go" disabled={!ready} onClick={() => void submit()}>
          {busy ? (confirming ? 'Confirming…' : mode === 'deposit' ? `Confirm in ${sourceName}…` : 'Sending…') : mode === 'deposit' ? `Deposit${value > 0 ? ` ${fmt(value)} ${coin}` : ''}` : `Withdraw${value > 0 ? ` ${fmt(value)} ${coin}` : ''}`}
        </button>
        <p className="mm-note">{mode === 'deposit' ? `Confirm once in ${sourceName}.` : `A small network fee is paid in ${network.native}.`}</p>
        </>}
      </div>
    </AppSheet>
    </>
  );
}
