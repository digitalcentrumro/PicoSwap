import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { counted, money, progress, typed, useDemo } from './demo';

/**
 * "How a swap works" (owner, 4 Dec 2026: "something even better"): the three steps run across the top, and one wide
 * scene below plays the same swap from start to finish: 0.25 ETH on Base to USDC on Arbitrum, a major pair at 0.05%
 * ($800 → $0.40 fee).
 *   1. Connect: three wallets slide in, one connects and becomes the address.
 *   2. Pick: the amount types itself, both tokens land on their chains, the route draws between them and the price,
 *      fee and time hang from it.
 *   3. Sign: a signature writes itself, the money travels the route with a clock running, and lands as USDC.
 * Clicking a step jumps the scene to it. Drawings only (aria-hidden); one sentence for screen readers.
 */

const PERIOD = 12_000;
const STEPS = [
  { at: 0, title: 'Connect a wallet', text: 'MetaMask, Phantom, or just your email.' },
  { at: 2_600, title: 'Pick the tokens', text: 'See the price, fee and time first.' },
  { at: 6_400, title: 'Check and sign', text: 'Confirm in your wallet. USDC lands on Arbitrum.' },
] as const;

// The route: a quadratic curve as wide as its column (measured, so it always meets both tokens), H units tall.
const H = 200;
function routeFor(width: number) {
  const [x0, y0, cx, cy, x1, y1] = [8, H - 22, width / 2, -46, width - 8, H - 22];
  const at = (p: number) => ({
    x: (1 - p) ** 2 * x0 + 2 * (1 - p) * p * cx + p ** 2 * x1,
    y: (1 - p) ** 2 * y0 + 2 * (1 - p) * p * cy + p ** 2 * y1,
  });
  return { x0, y0, x1, y1, at, d: `M${x0} ${y0} Q${cx} ${cy} ${x1} ${y1}` };
}
function useWidth<T extends Element>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.round(entry.contentRect.width))));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
/** A part of the route from `a` to `b` (0–1), as a dash pattern on a path of length 1. */
const part = (a: number, b: number) => ({ strokeDasharray: `0 ${Math.max(0, a)} ${Math.max(0, b - a)} 2` });

const show = (on: boolean, y = 6): CSSProperties => ({ opacity: on ? 1 : 0, transform: on ? 'none' : `translateY(${y}px)` });

const WALLETS = [
  { name: 'MetaMask', color: '#f6851b' },
  { name: 'Phantom', color: '#ab9ff2' },
  { name: 'Solflare', color: '#fc7227' },
] as const;

const Eth = () => <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#627eea" /><path d="M16 5v8.1l6.9 3.1Z" fill="#fff" opacity=".6" /><path d="M16 5 9.1 16.2 16 13.1Z" fill="#fff" /><path d="M16 21.5v5.5l6.9-9.6Z" fill="#fff" opacity=".6" /><path d="M16 27v-5.5l-6.9-4.1Z" fill="#fff" /><path d="m16 20.2 6.9-4-6.9-3.1Z" fill="#fff" opacity=".2" /><path d="m9.1 16.2 6.9 4v-7.1Z" fill="#fff" opacity=".6" /></svg>;
const Usdc = () => <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#2775ca" /><path d="M20.2 18.1c0-2.2-1.3-3-4-3.3-1.9-.3-2.3-.8-2.3-1.7s.7-1.5 1.9-1.5c1.1 0 1.8.4 2.1 1.3.1.2.2.3.4.3h1c.3 0 .4-.2.4-.4-.3-1.4-1.4-2.4-2.9-2.6V8.7c0-.3-.2-.4-.5-.5h-.9c-.3 0-.4.2-.5.5v1.4c-1.9.3-3.1 1.5-3.1 3.1 0 2.1 1.3 2.9 3.9 3.2 1.8.3 2.4.7 2.4 1.7s-.9 1.7-2.1 1.7c-1.6 0-2.2-.7-2.4-1.6-.1-.2-.2-.3-.4-.3h-1.1c-.3 0-.4.2-.4.4.3 1.6 1.3 2.6 3.2 2.9v1.5c0 .3.2.4.5.5h.9c.3 0 .4-.2.5-.5v-1.5c1.9-.3 3.2-1.6 3.2-3.3Z" fill="#fff" /><path d="M12.8 25.1c-5-1.8-7.6-7.3-5.8-12.2 1-2.7 3.1-4.8 5.8-5.8.3-.1.4-.3.4-.6v-.9c0-.3-.1-.5-.4-.5h-.1C6.9 7 3.4 13.3 5.3 19.4c1.1 3.6 3.9 6.4 7.5 7.5.3.1.5 0 .5-.3v-.9c0-.2-.2-.5-.5-.6Zm6.5-20c-.3-.1-.5 0-.5.3v.9c0 .3.2.5.4.6 5 1.8 7.6 7.3 5.8 12.2-1 2.7-3.1 4.8-5.8 5.8-.3.1-.4.3-.4.6v.9c0 .3.1.5.4.5h.1c6.1-1.9 9.6-8.3 7.7-14.4-1.1-3.7-4-6.5-7.7-7.4Z" fill="#fff" /></svg>;

function Station({ side, chain, chainName, token, icon, label, amount, on, landed }: {
  side: 'from' | 'to'; chain: number; chainName: string; token: string; icon: ReactNode; label: string;
  amount: ReactNode; on: boolean; landed?: boolean;
}) {
  return (
    <div className={`lp-st lp-st-${side}${landed ? ' is-landed' : ''}`}>
      <span className="lp-st-label">{label}</span>
      <span className="lp-st-amount num">{amount}</span>
      <span className="lp-st-token" style={show(on)}>
        <span className="lp-st-coin">{icon}<img src={`/chain-icons/${chain}/dark.webp`} alt="" width="14" height="14" /></span>
        <b>{token}</b> on {chainName}
      </span>
    </div>
  );
}

export default function HowItWorks() {
  const { ref, t, seek } = useDemo<HTMLDivElement>(PERIOD, 10_800);
  const fade = 1 - progress(t, PERIOD - 500, PERIOD);
  const step = t >= STEPS[2].at ? 2 : t >= STEPS[1].at ? 1 : 0;

  // 1. Connect
  const walletsIn = (i: number) => t >= 300 + i * 220;
  const connected = t >= 1_500;
  // 2. Pick
  const amount = typed('0.25', t, 2_900, 120);
  const fromOn = t >= 3_600;
  const toOn = t >= 4_100;
  const drawn = progress(t, 4_600, 5_600);
  const tag = (i: number) => t >= 5_000 + i * 260;
  const receive = counted(799.18, t, 4_700, 5_800);
  // 3. Sign, travel, land
  const signing = t >= 6_700;
  const signed = progress(t, 6_800, 7_900);
  const travel = progress(t, 8_000, 9_700);
  const moving = travel > 0 && travel < 1;
  const landed = t >= 9_700;
  const seconds = Math.round(18 * Math.min(1, Math.max(0, (t - 8_000) / 1_700)));
  const { ref: routeRef, width } = useWidth<HTMLDivElement>(600);
  const route = routeFor(width);
  const dot = route.at(travel);

  return (
    <div className="lp-how2" ref={ref}>
      <ol className="lp-how2-steps">
        {STEPS.map((item, i) => {
          const end = STEPS[i + 1]?.at ?? PERIOD - 500;
          const fill = i < step ? 1 : i === step ? Math.min(1, Math.max(0, (t - item.at) / (end - item.at))) : 0;
          return (
            <li key={item.title} data-active={i === step || undefined} data-done={i < step || undefined}>
              <i className="lp-how2-bar" aria-hidden="true"><i style={{ transform: `scaleX(${fill})` }} /></i>
              <button type="button" onClick={() => seek(item.at)} aria-current={i === step ? 'step' : undefined}>
                <span className="lp-how2-n num">0{i + 1}</span>
                <strong>{item.title}</strong>
                <span>{item.text}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <p className="lp-sr">Example: 0.25 ETH on Base to USDC on Arbitrum. You get about 799.18 USDC, the swap fee is $0.40, and it takes about 20 seconds.</p>
      <div className="lp-scene" aria-hidden="true" style={{ opacity: fade }} data-step={step}>
        {/* The wallet: three slide in, one connects and becomes the address. */}
        <div className="lp-scene-wallet">
          <span className="lp-scene-wallets" style={{ opacity: connected ? 0 : 1 }}>
            {WALLETS.map((wallet, i) => (
              <span key={wallet.name} style={{ ...show(walletsIn(i), 10), '--c': wallet.color } as CSSProperties} className={i === 0 && t >= 1_100 ? 'is-pick' : undefined}>
                <i />{wallet.name}
              </span>
            ))}
          </span>
          <span className="lp-scene-addr" style={show(connected, -6)}><i className="lp-mock-dot" /> 0x7a3…91f <small>connected</small></span>
        </div>

        <Station side="from" chain={8453} chainName="Base" token="ETH" icon={<Eth />} label="You pay" on={fromOn}
          amount={amount ? <>{amount}{t < 3_600 && <i className="lp-caret" />}</> : <span className="lp-mock-dim">0.0</span>} />

        <div className="lp-scene-route" ref={routeRef}>
          <svg viewBox={`0 0 ${width} ${H}`} width={width} height={H}>
            <defs>
              <linearGradient id="lp-route-g" x1="0" x2="1" y1="0" y2="0">
                <stop offset="0" stopColor="#627eea" />
                <stop offset="1" stopColor="var(--mint)" />
              </linearGradient>
            </defs>
            <path className="lp-scene-track" d={route.d} />
            <path className="lp-scene-drawn" d={route.d} pathLength={1} style={part(0, drawn)} />
            {moving && <path className="lp-scene-trail" d={route.d} pathLength={1} style={part(Math.max(0, travel - 0.22), travel)} />}
            <circle className={`lp-scene-end${fromOn ? ' is-on' : ''}`} cx={route.x0} cy={route.y0} r="5" />
            <circle className={`lp-scene-end is-to${landed ? ' is-on' : ''}`} cx={route.x1} cy={route.y1} r="5" />
            {landed && <circle className="lp-scene-ripple" cx={route.x1} cy={route.y1} r="5" />}
            {moving && <circle className="lp-scene-dot" cx={dot.x} cy={dot.y} r="6" />}
          </svg>
          {/* What the route costs, hanging from its top. */}
          <dl className="lp-scene-tags">
            <div style={show(tag(0))}><dt>Price</dt><dd className="num">1 ETH ≈ 3,200 USDC</dd></div>
            <div style={show(tag(1))}><dt>Swap fee</dt><dd className="num">$0.40 <span>0.05%</span></dd></div>
            <div style={show(tag(2))}><dt>Time</dt><dd className="num">{moving || landed ? `${seconds} s` : '≈ 20 s'}</dd></div>
          </dl>
          {/* Sign: a signature writes itself under the route, then gives way to the result. */}
          <div className="lp-scene-sign">
            <span style={show(signing && !landed)}>
              <svg viewBox="0 0 160 40"><path d="M6 28c8-14 14-20 18-16s-6 18-2 18 10-22 16-20-2 16 3 16 8-12 12-12 0 10 5 10 9-8 14-8 2 6 7 6 10-6 16-6 8 4 14 4 12-2 20-3" pathLength={1} style={{ strokeDasharray: 1, strokeDashoffset: 1 - signed }} /></svg>
              <small>{signed < 1 ? 'Confirm in your wallet…' : 'Signed · on its way'}</small>
            </span>
            <span className="lp-scene-done" style={show(landed)}>
              <svg viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7" /></svg> Arrived in 18 s
            </span>
          </div>
        </div>

        <Station side="to" chain={42161} chainName="Arbitrum" token="USDC" icon={<Usdc />} label="You get" on={toOn} landed={landed}
          amount={t >= 4_700 ? money(receive) : <span className="lp-mock-dim">0.0</span>} />
      </div>
    </div>
  );
}
