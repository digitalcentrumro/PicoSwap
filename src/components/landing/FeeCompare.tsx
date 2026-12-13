import { useState, type CSSProperties } from 'react';
import RollingNumber from '../RollingNumber';
import { SWAP_FEES } from '../../lib/fee-rules';
import { useDemo } from './demo';

/**
 * Fee comparisons as bars. Rows are rates; a size switch ($100 / $1,000 / $10,000) turns them into dollars
 * that roll to the new amount, and a line on top says how much less PicoSwap costs than the named app at that size.
 * PicoSwap's rows in mint, the others in grey; the bars grow when the section comes into view. Under the bars, what
 * PicoSwap gives besides the price (a check and a few words each), then where the numbers come from.
 *
 * Competitor numbers, checked 4 Dec 2026:
 *  - Swaps: published in-wallet swap fees (MetaMask 0.875%, Phantom 0.85%, Coinbase Wallet / Base app "up to 1%",
 *    FOMO 0.50%).
 */

export type CompareRow = { who: string; what: string; bps: number; ours?: boolean; prefix?: string };

export const SWAP_ROWS: CompareRow[] = [
  { who: 'PicoSwap', what: 'stablecoins and bridges', bps: SWAP_FEES.freeBps, ours: true },
  { who: 'PicoSwap', what: 'all major pairs', bps: SWAP_FEES.majorBps, ours: true },
  { who: 'PicoSwap', what: 'any other token', bps: SWAP_FEES.otherBps, ours: true },
  { who: 'FOMO', what: 'app swap', bps: 50 },
  { who: 'Phantom', what: 'wallet swap', bps: 85 },
  { who: 'MetaMask', what: 'wallet swap', bps: 87.5 },
  { who: 'Coinbase Wallet', what: 'wallet swap', bps: 100, prefix: 'up to ' },
];
export const SWAP_SIZES = [100, 1_000, 10_000];
/** The savings line: PicoSwap's highest swap rate against MetaMask's. */
export const SWAP_SAVE = { ours: SWAP_FEES.otherBps, who: 'MetaMask', theirs: 87.5 };
export const SWAP_POINTS = ['Connect a wallet and swap', 'Fee shown before you sign', 'Your wallet signs every swap', 'Free token safety scores'];
export const SWAP_NOTE = 'Published swap fees, checked 4 Dec 2026. Network costs apply on every app.';

const dollars = (usd: number) => (usd === 0 ? '$0' : `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const sizeLabel = (size: number) => `$${size.toLocaleString('en-US')}`;

export default function FeeCompare({ rows = SWAP_ROWS, sizes = SWAP_SIZES, noun = 'swap', save = SWAP_SAVE, points = SWAP_POINTS, note = SWAP_NOTE }: {
  rows?: CompareRow[]; sizes?: number[]; noun?: string; save?: { ours: number; who: string; theirs: number } | null;
  points?: string[]; note?: string;
}) {
  // One pass: bars grow in about a second, then the frame rests (the clock still loops, the bars just stay full).
  const { ref, t } = useDemo<HTMLDivElement>(8_000, 7_999);
  const grown = t > 0;
  const [size, setSize] = useState(sizes[Math.min(1, sizes.length - 1)]);
  const usd = (bps: number) => (size * bps) / 10_000;
  const max = Math.max(...rows.map((row) => row.bps));
  return (
    <div className="lp-compare" ref={ref}>
      <div className="lp-compare-top">
        <p className="lp-compare-size">
          <span>Fee on a</span>
          {sizes.length > 1
            ? sizes.map((option) => (
              <button key={option} type="button" className={option === size ? 'is-on' : undefined} aria-pressed={option === size} onClick={() => setSize(option)}>{sizeLabel(option)}</button>
            ))
            : <b>{sizeLabel(size)}</b>}
          <span>{noun}</span>
        </p>
        {save && (
          <p className="lp-compare-save">
            <RollingNumber className="num" value={usd(save.theirs - save.ours)} format={dollars} duration={700} />
            <span>{`less than ${save.who}, even at ${save.ours / 100}%`}</span>
          </p>
        )}
      </div>
      <ul>
        {rows.map((row, i) => (
          <li key={`${row.who}-${row.what}`} data-ours={row.ours || undefined}>
            <span className="lp-compare-who"><b>{row.who}</b>{row.what && ` ${row.what}`}</span>
            <span className="lp-compare-track" aria-hidden="true">
              <i style={{ '--w': grown ? `${Math.max(0.6, (row.bps / max) * 100)}%` : '0%', '--d': `${i * 70}ms` } as CSSProperties} />
            </span>
            <span className="lp-compare-pct num">{+(row.bps / 100).toFixed(3)}%</span>
            <span className="lp-compare-usd num">{row.prefix && <small>{row.prefix}</small>}<RollingNumber value={usd(row.bps)} format={dollars} duration={700} /></span>
          </li>
        ))}
      </ul>
      {points.length > 0 && (
        <ul className="lp-compare-points">
          {points.map((point) => (
            <li key={point}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{point}</li>
          ))}
        </ul>
      )}
      <p className="lp-compare-note">{note}</p>
    </div>
  );
}
