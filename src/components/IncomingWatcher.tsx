import { FUNDS_ARRIVED_EVENT, SWAP_SUCCESS_EVENT } from '../lib/app-events';
import { useEffect, useRef } from 'react';
import { useToast } from './ToastProvider';
import { playSound } from '../lib/sound';
import { useLiveCoreHoldings, type LiveCoin } from '../lib/use-live-core-holdings';
import { BALANCES_CHANGED_EVENT } from './MoveMoneySheet';

/**
 * "Received 0.05 SOL" (owner, 27 Nov: SOL sent straight from Solflare to the PicoSwap Solana address arrived with no
 * word from the app). While the app is open, the PicoSwap wallets' main coins are read from the chain about once a
 * minute (SOL and USDC on Solana, ETH and USDC on Base); when one goes up and it wasn't the user's own doing in the app
 * (a swap, or a Deposit / Withdraw from the Account window, in the last 3 minutes), one toast and the deposit sound.
 * Renders nothing.
 */
const QUIET_AFTER_OWN_ACTION_MS = 3 * 60_000;
/** Smallest rise worth a message, per coin (dust and rounding stay quiet). */
const MIN_RISE: Record<string, number> = { SOL: 0.0005, ETH: 0.00002, USDC: 0.01 };
const fmt = (symbol: string, value: number) => value.toLocaleString('en-US', { maximumFractionDigits: symbol === 'USDC' ? 2 : symbol === 'SOL' ? 4 : 6 });

/**
 * Pure: compares the latest live amounts with the last ones seen (and remembers the new ones). Returns a message per
 * coin that went up, unless `quiet` (the user's own swap or transfer just happened) or this is the first reading.
 */
export function receivedSince(last: Map<string, number>, live: LiveCoin[], quiet: boolean): string[] {
  const messages: string[] = [];
  for (const coin of live) {
    if (coin.quantity == null) continue;
    const key = `${coin.chain}:${coin.symbol}`;
    const before = last.get(key);
    last.set(key, coin.quantity);
    if (before == null || quiet) continue;
    const rise = coin.quantity - before;
    if (rise >= (MIN_RISE[coin.symbol] ?? 0)) messages.push(`Received ${fmt(coin.symbol, rise)} ${coin.symbol} on ${coin.chain}.`);
  }
  return messages;
}

export default function IncomingWatcher({ solana, evm, busy }: { solana: string | null; evm: string | null; busy: boolean }) {
  const notify = useToast();
  const live = useLiveCoreHoldings({ solana, evm });
  const last = useRef(new Map<string, number>());
  const ownActionAt = useRef(0);
  const owners = `${solana ?? ''}|${evm ?? ''}`;

  // A different account: start over (no "received" for balances that were simply already there).
  useEffect(() => { last.current = new Map(); }, [owners]);
  useEffect(() => {
    const mark = () => { ownActionAt.current = Date.now(); };
    window.addEventListener(SWAP_SUCCESS_EVENT, mark);
    window.addEventListener(BALANCES_CHANGED_EVENT, mark);
    return () => { window.removeEventListener(SWAP_SUCCESS_EVENT, mark); window.removeEventListener(BALANCES_CHANGED_EVENT, mark); };
  }, []);
  useEffect(() => { if (busy) ownActionAt.current = Date.now(); }, [busy]);

  const signature = live.map((coin) => `${coin.chain}:${coin.symbol}:${coin.quantity ?? ''}`).join('|');
  useEffect(() => {
    const quiet = busy || Date.now() - ownActionAt.current < QUIET_AFTER_OWN_ACTION_MS;
    const messages = receivedSince(last.current, live, quiet);
    for (const message of messages) notify(message, 'success');
    if (messages.length) window.dispatchEvent(new Event(FUNDS_ARRIVED_EVENT));
    if (messages.length) playSound('deposit');
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
