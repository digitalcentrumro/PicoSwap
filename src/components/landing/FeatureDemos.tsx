import type { CSSProperties } from 'react';
import { counted, money, progress, typed, useDemo } from './demo';

/**
 * The small animated examples in "What you can do". Each one plays a single real-looking case and then rests on its
 * final frame for a moment before it starts again. Drawings only (aria-hidden); the cell's own text says what it shows.
 */

const show = (on: boolean): CSSProperties => ({ opacity: on ? 1 : 0, transform: on ? 'none' : 'translateY(4px)' });
const fadeOut = (t: number, period: number) => 1 - progress(t, period - 500, period);

/* ---------- Swap & bridge: USDC from Base to Arbitrum, $0 PicoSwap fee ---------- */

export function RouteDemo() {
  const period = 6_500;
  const { ref, t } = useDemo<HTMLDivElement>(period, 4_200);
  const p = progress(t, 500, 3_000);
  // A quadratic curve from Base (left) to Arbitrum (right).
  const [x0, y0, cx, cy, x1, y1] = [22, 70, 140, 0, 258, 70];
  const x = (1 - p) ** 2 * x0 + 2 * (1 - p) * p * cx + p ** 2 * x1;
  const y = (1 - p) ** 2 * y0 + 2 * (1 - p) * p * cy + p ** 2 * y1;
  const arrived = t >= 3_000;
  return (
    <div className="lp-demo" ref={ref} aria-hidden="true" style={{ opacity: fadeOut(t, period) }}>
      <svg className="lp-route" viewBox="0 0 280 96">
        <path className="lp-route-path" d={`M${x0} ${y0} Q${cx} ${cy} ${x1} ${y1}`} />
        <path className="lp-route-done" d={`M${x0} ${y0} Q${cx} ${cy} ${x1} ${y1}`} pathLength={1} strokeDasharray="1" strokeDashoffset={1 - p} />
        <circle className="lp-route-end" cx={x0} cy={y0} r="4" />
        <circle className={`lp-route-end${arrived ? ' is-on' : ''}`} cx={x1} cy={y1} r="4" />
        {p > 0 && p < 1 && <circle className="lp-route-dot" cx={x} cy={y} r="3.5" />}
        <text x={x0} y="92" textAnchor="start">Base</text>
        <text x={x1} y="92" textAnchor="end">Arbitrum</text>
      </svg>
      <p className="lp-demo-line num">
        <span>1,000 USDC</span><span className="lp-demo-arrow">→</span>
        <span style={show(arrived)}>999.62 USDC · Swap fee <b>$0</b></span>
      </p>
    </div>
  );
}

/* ---------- Limit: sell 0.5 ETH at $3,400; the price climbs to it and the order fills (winning outcomes only) ---------- */

const LIMIT_POINTS: Array<[number, number]> = [[0, 62], [28, 55], [50, 58], [76, 46], [100, 49], [126, 37], [150, 40], [176, 28], [200, 31], [226, 20], [250, 22], [272, 12]];
const LIMIT_TOUCH = LIMIT_POINTS.length - 1;
const LIMIT_LENGTHS = LIMIT_POINTS.reduce<number[]>((acc, [x, y], i) => {
  if (i === 0) return [0];
  const [px, py] = LIMIT_POINTS[i - 1];
  return [...acc, acc[i - 1] + Math.hypot(x - px, y - py)];
}, []);
const LIMIT_TOTAL = LIMIT_LENGTHS.at(-1)!;
const LIMIT_PATH = LIMIT_POINTS.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');

export function LimitDemo() {
  const period = 8_000;
  const { ref, t } = useDemo<HTMLDivElement>(period, 6_000);
  const drawn = progress(t, 300, 4_800) * LIMIT_TOTAL;
  const filled = drawn >= LIMIT_LENGTHS[LIMIT_TOUCH];
  const [tx, ty] = LIMIT_POINTS[LIMIT_TOUCH];
  return (
    <div className="lp-demo" ref={ref} aria-hidden="true" style={{ opacity: fadeOut(t, period) }}>
      <svg className="lp-limit" viewBox="0 0 280 72">
        <line className="lp-limit-target" x1="0" x2="280" y1={ty} y2={ty} />
        <path className="lp-limit-line" d={LIMIT_PATH} strokeDasharray={LIMIT_TOTAL} strokeDashoffset={LIMIT_TOTAL - drawn} />
        <circle className={`lp-limit-dot${filled ? ' is-on' : ''}`} cx={tx} cy={ty} r="4.5" />
      </svg>
      <p className="lp-demo-line num">
        <span>Sell 0.5 ETH at $3,400</span>
        <span className="lp-demo-state" data-on={filled || undefined}>{filled ? 'Filled' : 'Waiting'}</span>
      </p>
    </div>
  );
}

/* ---------- DCA: $20 of SOL every day for 7 days ---------- */

const DCA_SOL = [0.110, 0.114, 0.108, 0.117, 0.112, 0.119, 0.115];

export function DcaDemo() {
  const period = 8_000;
  const { ref, t } = useDemo<HTMLDivElement>(period, 6_500);
  const bought = DCA_SOL.filter((_, i) => t >= 500 + i * 750).length;
  const total = DCA_SOL.slice(0, bought).reduce((sum, value) => sum + value, 0);
  return (
    <div className="lp-demo" ref={ref} aria-hidden="true" style={{ opacity: fadeOut(t, period) }}>
      <div className="lp-dca">
        {DCA_SOL.map((sol, i) => (
          <span key={i} className={i < bought ? 'is-on' : undefined} style={{ '--h': `${(sol - 0.09) * 2400}%` } as CSSProperties}>
            <i />
            <small>D{i + 1}</small>
          </span>
        ))}
      </div>
      <p className="lp-demo-line num">
        <span>$20 of SOL a day</span>
        <span className="lp-demo-state" data-on={bought === DCA_SOL.length || undefined}>{bought}/7 · {total.toFixed(3)} SOL</span>
      </p>
    </div>
  );
}

/* ---------- Type a swap: the sentence fills the ticket ---------- */

const SENTENCE = 'swap 0.5 ETH to USDC on Base';

export function TypeSwapDemo() {
  const period = 9_000;
  const { ref, t } = useDemo<HTMLDivElement>(period, 7_500);
  const text = typed(SENTENCE, t, 400, 75);
  const typing = text.length < SENTENCE.length;
  const rows = [t >= 2_900, t >= 3_300, t >= 3_700];
  const get = counted(1_598.90, t, 3_700, 4_500);
  return (
    <div className="lp-demo" ref={ref} aria-hidden="true" style={{ opacity: fadeOut(t, period) }}>
      <p className="lp-type">
        <span className="lp-type-label">Type a swap</span>
        <span className="lp-type-text">{text}{(typing || t % 1_000 < 500) && <i className="lp-caret" />}</span>
      </p>
      <dl className="lp-mock-quote lp-type-rows">
        <div style={show(rows[0])}><dt>You pay</dt><dd className="num"><b>0.5 ETH</b> on Base</dd></div>
        <div style={show(rows[1])}><dt>You get</dt><dd className="num"><b>{money(get)} USDC</b> on Base</dd></div>
        <div style={show(rows[2])}><dt>Swap fee</dt><dd className="num">$0.80 <span>0.05%</span></dd></div>
      </dl>
      <p className="lp-type-sign" style={show(t >= 4_700)}>Filled in. Check it and sign.</p>
    </div>
  );
}

/* ---------- PicoSafety: a token scored 82/100 with its two risks listed ---------- */

const TICKS = 40;

export function SafetyDemo() {
  const period = 9_000;
  const { ref, t } = useDemo<HTMLDivElement>(period, 7_000);
  const score = Math.round(counted(82, t, 500, 2_600));
  return (
    <div className="lp-demo lp-safety-demo" ref={ref} aria-hidden="true" style={{ opacity: fadeOut(t, period) }}>
      <svg className="lp-gauge" viewBox="0 0 160 92">
        {Array.from({ length: TICKS }, (_, i) => {
          const angle = Math.PI * (1 - i / (TICKS - 1));
          const on = (i + .5) / TICKS <= score / 100;
          return (
            <line key={i} className={on ? 'is-on' : undefined}
              x1={80 + Math.cos(angle) * 60} y1={84 - Math.sin(angle) * 60}
              x2={80 + Math.cos(angle) * 72} y2={84 - Math.sin(angle) * 72} />
          );
        })}
        <text x="80" y="80" textAnchor="middle" className="lp-gauge-score">{score}</text>
      </svg>
      <div className="lp-safety-side">
        <p className="lp-safety-token"><b>NOVA</b> on Base <span style={show(t >= 2_700)}>Good · 82/100</span></p>
        <ul>
          <li style={show(t >= 3_200)}><i data-level="medium" />Sell tax reported at 2%</li>
          <li style={show(t >= 3_700)}><i data-level="medium" />Top 10 holders own 38%</li>
        </ul>
      </div>
    </div>
  );
}

/* ---------- Watchlist & Tracker: prices tick, then a followed wallet trades ---------- */

const WATCH = [
  { coin: 'ETH', px: 3_200.40, change: 1.24 },
  { coin: 'SOL', px: 182.36, change: 0.82 },
  { coin: 'HYPE', px: 38.12, change: 3.41 },
];

export function WatchDemo() {
  const period = 8_000;
  const { ref, t } = useDemo<HTMLDivElement>(period, 5_000);
  return (
    <div className="lp-demo" ref={ref} aria-hidden="true" style={{ opacity: fadeOut(t, period) }}>
      <ul className="lp-watch">
        {WATCH.map((row, i) => {
          // A small, steady wobble so the prices look alive without pretending to be live.
          const wobble = Math.sin(t / 900 + i * 2.1) * 0.0006;
          const change = row.change + wobble * 100;
          return (
            <li key={row.coin}>
              <b>{row.coin}</b>
              <span className="num">${money(row.px * (1 + wobble))}</span>
              <span className="num is-up">+{change.toFixed(2)}%</span>
            </li>
          );
        })}
      </ul>
      <p className="lp-watch-alert" style={show(t >= 2_600)}>
        <i className="lp-mock-dot" /> Tracker · <span className="num">0x9f2…a1c</span> bought <b className="num">1,200 HYPE</b>
      </p>
    </div>
  );
}
