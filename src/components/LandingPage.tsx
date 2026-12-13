import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { MotionConfig, motion } from 'motion/react';
import type { WorkspaceTab } from './AppHeader';
import { usePhone } from '../lib/use-phone';
import { SWAP_FEES } from '../lib/fee-rules';
import { REPOSITORY_URL } from '../lib/repository';
import HowItWorks from './landing/HowItWorks';
import FeeCompare from './landing/FeeCompare';
import GuideTabs from './landing/GuideTabs';
import { DcaDemo, LimitDemo, RouteDemo, SafetyDemo, TypeSwapDemo, WatchDemo } from './landing/FeatureDemos';

/**
 * The landing page on a desktop (design v2). It shows the product
 * and is the product: the hero carries the real Swap / Limit / DCA ticket (passed in as `ticket`), so a visitor can
 * trade without leaving it. Below it, one idea per section, each shown with a small animated example
 * (components/landing/): how a swap works, what you can do, fees, safety, questions.
 *
 * Rules kept from the app: no cards inside cards (sections split by hairlines), the hero ticket is the only raised
 * surface, mint only for the main action, the active item and live data. Styles: styles/landing.css.
 */

type Chain = { id: number; name: string; iconUrl?: string | null };

/** Fades and lifts a block in once, when it scrolls into view. */
function Reveal({ children, delay = 0, className, as = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'section' | 'li' }) {
  const Tag = motion[as];
  return (
    <Tag className={className} initial={{ opacity: 0, y: 22 }} whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }} transition={{ duration: .7, delay, ease: [.16, 1, .3, 1] }}>
      {children}
    </Tag>
  );
}

/** The hero's background: the logo's three skewed bars as a field. Bars under the cursor light up in mint. */
export function BarField() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const field = ref.current;
    if (!field) return undefined;
    const parent = field.parentElement;
    if (!parent) return undefined;
    const move = (event: PointerEvent) => {
      const rect = field.getBoundingClientRect();
      field.style.setProperty('--fx', `${event.clientX - rect.left}px`);
      field.style.setProperty('--fy', `${event.clientY - rect.top}px`);
      field.dataset.lit = '1';
    };
    const leave = () => { delete field.dataset.lit; };
    parent.addEventListener('pointermove', move, { passive: true });
    parent.addEventListener('pointerleave', leave);
    return () => { parent.removeEventListener('pointermove', move); parent.removeEventListener('pointerleave', leave); };
  }, []);
  return (
    <div className="lp-field" ref={ref} aria-hidden="true">
      <div className="lp-field-base" />
      <div className="lp-field-wave" />
      <div className="lp-field-lit" />
    </div>
  );
}

function Arrow() {
  return <svg className="lp-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg>;
}
function UpArrow() {
  return <svg className="lp-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V4M4.5 7.5 8 4l3.5 3.5" /></svg>;
}

const CHART_OPEN_KEY = 'picoswap:landing-chart-open';

/** The chart button on the ticket's left edge: a candle mark and the word, no frame (owner: no boxes or pills). */
export function ChartHandle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="lp-chart-handle" aria-expanded={open} aria-controls="lp-chart" onClick={onToggle}
      title={open ? 'Hide the chart' : 'Show the chart beside the ticket'}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M17 4v16" /><rect x="5" y="8" width="4" height="7" rx="1" /><rect x="15" y="6" width="4" height="9" rx="1" /></svg>
      <span>{open ? 'Hide chart' : 'Chart'}</span>
    </button>
  );
}

const pctOf = (bps: number) => `${bps / 100}%`;


type Tool = { key: string; title: string; text: string; demo: ReactNode; wide?: boolean; link: ReactNode };

/** The tools of one tab, side by side (owner, 4 Dec 2026: the Tools section split into tabs). */
function ToolRow({ tools }: { tools: Tool[] }) {
  return (
    <ul className="lp-tool-row" style={{ gridTemplateColumns: `repeat(${tools.length}, minmax(0, 1fr))` }}>
      {tools.map((tool) => (
        <li key={tool.key} className="lp-tool-card">
          <div className="lp-tool-demo">{tool.demo}</div>
          <h3>{tool.title}</h3>
          <p>{tool.text}</p>
          <div className="lp-tool-go">{tool.link}</div>
        </li>
      ))}
    </ul>
  );
}

export default function LandingPage({ ticket, ticketTop, chart, chains, onNavigate }: {
  ticket: ReactNode;
  /** The ticket card's top row (owner, 4 Dec 2026: paste a token address, attached to the swap panel). */
  ticketTop?: ReactNode;
  /** The price chart of the pair in the ticket, shown beside it on demand (owner, 4 Dec). */
  chart?: ReactNode;
  chains: Chain[];
  onNavigate: (tab: WorkspaceTab) => void;
  /** Kept for the caller (SwapWorkspace); the page itself no longer asks visitors to sign in. */
  signedIn?: boolean;
  onSignIn?: () => void;
}) {
  const networks = `${chains.length || 50}+`;
  // Closed by default; the choice is remembered in this browser. Esc closes it.
  const [chartOpen, setChartOpen] = useState(() => { try { return localStorage.getItem(CHART_OPEN_KEY) === '1'; } catch { return false; } });
  // Phones (owner, 4 Dec 2026: the mobile phase): the ticket first, the chart always under it, no headline block.
  const phone = usePhone();
  const showChart = Boolean(chart) && (chartOpen || phone);
  const toggleChart = () => setChartOpen((open) => {
    try { localStorage.setItem(CHART_OPEN_KEY, open ? '0' : '1'); } catch { /* this visit only */ }
    return !open;
  });
  useEffect(() => {
    if (!chartOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') toggleChart(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartOpen]);

  // In-app links switch pages without a reload (the app's own router); the rest are ordinary links.
  const go = (tab: WorkspaceTab) => (event: ReactMouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(tab);
  };
  // "Swap now" and "Try it above": the ticket is in the hero, so these go back up to it.
  const toTicket = (event: ReactMouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
  };

  const tools: Tool[] = [
    { key: 'type', wide: true, title: 'Type a swap', text: 'Write it in words. The ticket fills itself.', demo: <TypeSwapDemo />,
      link: <a className="lp-link" href="/" onClick={toTicket}>Try it above <UpArrow /></a> },
    { key: 'safety', wide: true, title: 'PicoSafety', text: 'Paste a token. Get a 0–100 safety score and its risks.', demo: <SafetyDemo />,
      link: <a className="lp-link" href="/picosafety" onClick={go('picosafety')}>Check a token <Arrow /></a> },
    { key: 'swap', title: 'Swap & bridge', text: `Swap or bridge across ${networks} networks in one step. No PicoSwap fee on bridges.`, demo: <RouteDemo />,
      link: <a className="lp-link" href="/docs/trading/swaps">How routing works <Arrow /></a> },
    { key: 'limit', title: 'Limit', text: 'Set a price. It fills when the market gets there.', demo: <LimitDemo />,
      link: <a className="lp-link" href="/docs/trading/limit-orders-and-dca">Limit orders <Arrow /></a> },
    { key: 'dca', title: 'DCA', text: 'Spread a buy over days, on Solana. No PicoSwap fee.', demo: <DcaDemo />,
      link: <a className="lp-link" href="/docs/trading/limit-orders-and-dca">DCA <Arrow /></a> },
    { key: 'watch', wide: true, title: 'Watchlist & Tracker', text: 'Keep tokens in one list. Follow wallets and get alerts.', demo: <WatchDemo />,
      link: <a className="lp-link" href="/watchlist" onClick={go('watchlist')}>Open Watchlist <Arrow /></a> },
  ];

  const faq: Array<{ q: string; a: ReactNode }> = [
    { q: 'What do I need to start?', a: <>A wallet. Connect your own, or use email, Google or X to get one: PicoSwap EVM. You can connect several at once.</> },
    { q: 'Does PicoSwap hold my money?', a: <>No. Every swap is signed in your own wallet. PicoSwap never holds your funds or asks for your seed phrase. <a href="/docs/trust-and-security/security">Security</a>.</> },
    { q: 'What does a swap cost?', a: <>Bridges and stablecoin swaps: $0. Major pairs: {pctOf(SWAP_FEES.majorBps)}, so $1,000 of USDC to ETH costs $0.50. Other tokens: {pctOf(SWAP_FEES.otherBps)}. EVM limit orders: {pctOf(SWAP_FEES.limitOrderBps)}. Solana limit and DCA: no PicoSwap fee. <a href="/docs/trading/fees">All fees</a>.</> },
    { q: 'Which networks can I use?', a: <>Every network Relay supports, {networks} today, including Ethereum, Base, Arbitrum, Solana, BNB Chain and Polygon. <a href="/docs/getting-started/supported-chains">Supported networks</a>.</> },
    { q: 'Who finds the price?', a: <>Relay finds the route. You see what you get, the fee and the time before you confirm.</> },
    { q: 'Is PicoSwap open source?', a: <>Yes. The whole app is public under the MIT License, so anyone can read the code, change it or run their own copy. <a href={REPOSITORY_URL} target="_blank" rel="noreferrer">Source on GitHub</a>.</> },
  ];

  return (
    <MotionConfig reducedMotion="user">
    <div className="lp">
      {/* ---------- Hero ---------- */}
      <section className="lp-hero" aria-labelledby="lp-title">
        <BarField />
        <div className="lp-hero-glow" aria-hidden="true" />
        <div className="lp-wrap lp-hero-grid" data-chart={showChart ? '' : undefined} data-phone={phone || undefined}>
          {showChart && (
            <motion.div id="lp-chart" className="lp-hero-chart" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .45, ease: [.16, 1, .3, 1] }}>
              {chart}
            </motion.div>
          )}
          <div className="lp-hero-copy" hidden={showChart}>
            <motion.p className="lp-kicker" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .6, ease: [.16, 1, .3, 1] }}>
              <span className="lp-live-dot" aria-hidden="true" />
              Swaps on {networks} networks · Open source
            </motion.p>
            <motion.h1 id="lp-title" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .8, delay: .06, ease: [.16, 1, .3, 1] }}>
              Swap any token.<br /><span className="lp-h1-soft">On 50+ networks.</span>
            </motion.h1>
            <motion.p className="lp-lede" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .8, delay: .14, ease: [.16, 1, .3, 1] }}>
              Connect your wallet, pick two tokens, sign. The full cost shows before you confirm.
            </motion.p>
            <motion.div className="lp-cta-row" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .8, delay: .22, ease: [.16, 1, .3, 1] }}>
              <a className="lp-btn lp-btn-ghost" href="/picosafety" onClick={go('picosafety')}>Check a token <Arrow /></a>
              <a className="lp-link lp-hero-how" href="#lp-how">How a swap works</a>
            </motion.div>
            <motion.dl className="lp-hero-facts" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1, delay: .4 }}>
              <div><dt>Bridges · stables</dt><dd><span className="num">$0</span> fee</dd></div>
              <div><dt>Major pairs</dt><dd><span className="num">{pctOf(SWAP_FEES.majorBps)}</span> fee</dd></div>
              <div><dt>Networks</dt><dd><span className="num">{networks}</span> via Relay</dd></div>
            </motion.dl>
          </div>
          <motion.div className="lp-hero-ticket" initial={{ opacity: 0, y: 26, scale: .985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .9, delay: .12, ease: [.16, 1, .3, 1] }}>
            {chart && <ChartHandle open={chartOpen} onToggle={toggleChart} />}
            {ticketTop && <div className="lp-ticket-top">{ticketTop}</div>}
            {ticket}
          </motion.div>
        </div>
      </section>

      {/* ---------- How it works + the tools: ONE panel with tabs, scrolled sideways (owner, 4 Dec 2026) ----------
          How it works · Type a swap & PicoSafety · Swap, Limit & DCA · Watchlist & Tracker. Fees, Safety and
          Questions stay their own sections below. */}
      <GuideTabs id="lp-how" label="How PicoSwap works" slides={[
        { id: 'how', tab: 'How it works', wide: true,
          title: <>How a swap works.<br /><span className="lp-h2-soft">Three steps.</span></>,
          note: 'Example: 0.25 ETH on Base to USDC on Arbitrum.',
          body: <HowItWorks /> },
        { id: 'type', tab: 'Type a swap & PicoSafety', wide: true,
          title: <>Type it.<br /><span className="lp-h2-soft">Check it.</span></>,
          note: 'Both free to use.',
          body: <ToolRow tools={tools.filter((tool) => tool.key === 'type' || tool.key === 'safety')} /> },
        { id: 'trade', tab: 'Swap, Limit & DCA', wide: true,
          title: <>Swap now,<br /><span className="lp-h2-soft">or set it and wait.</span></>,
          note: 'Limit orders on EVM networks and Solana. DCA on Solana.',
          body: <ToolRow tools={tools.filter((tool) => tool.key === 'swap' || tool.key === 'limit' || tool.key === 'dca')} /> },
        { id: 'follow', tab: 'Watchlist & Tracker', wide: true,
          title: <>Follow the market.<br /><span className="lp-h2-soft">Then trade it.</span></>,
          note: 'A push alert when a wallet you follow trades.',
          body: <ToolRow tools={tools.filter((tool) => tool.key === 'watch')} /> },
      ]} />

      {/* ---------- 03 Fees (swap fees of 4 Dec 2026: low fees, no cashback) ---------- */}
      <section className="lp-section lp-earn" aria-labelledby="lp-fees">
        <div className="lp-wrap">
          <Reveal className="lp-head">
            <p className="lp-eyebrow">Fees</p>
            <h2 id="lp-fees">Pay less on every swap</h2>
            <p className="lp-head-note">A $100 swap costs at most ${(SWAP_FEES.otherBps / 100).toFixed(2)} on PicoSwap. Wallet apps charge $0.85 to $1.00.</p>
          </Reveal>
          {/* The three rates on the left, the comparison on the right (owner, 4 Dec 2026: "a nice redesign on fees"). */}
          <div className="lp-fees">
            <ol className="lp-fee-rates">
              {[
                { pct: '0%', label: 'Bridges and stablecoin swaps', example: 'USDC → USDT, ETH Base → ETH Arbitrum' },
                { pct: pctOf(SWAP_FEES.majorBps), label: 'All major pairs', example: '$1,000 of USDC → ETH costs $0.50' },
                { pct: pctOf(SWAP_FEES.otherBps), label: 'Every other token', example: '$100 of anything costs $0.15' },
              ].map((rate, i) => (
                <Reveal as="li" key={rate.label} delay={i * .08} className={i === 0 ? 'is-free' : undefined}>
                  <p className="lp-fee-pct num">{rate.pct}</p>
                  <p className="lp-fee-label"><b>{rate.label}</b><span>{rate.example}</span></p>
                </Reveal>
              ))}
            </ol>
            <Reveal className="lp-fees-compare"><FeeCompare /></Reveal>
          </div>
          <Reveal className="lp-earn-foot">
            <p>EVM limit orders: {pctOf(SWAP_FEES.limitOrderBps)} · Solana limit and DCA: no PicoSwap fee</p>
            <div className="lp-earn-links">
              <a className="lp-link" href="/docs/trading/fees">All fees <Arrow /></a>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------- 04 Safety ---------- */}
      <section className="lp-section lp-trust" aria-labelledby="lp-trust">
        <div className="lp-wrap">
          <Reveal className="lp-head">
            <p className="lp-eyebrow">Safety</p>
            <h2 id="lp-trust">Your wallet, your keys</h2>
            <p className="lp-head-note">PicoSwap never has access to your funds.</p>
          </Reveal>
          <ul className="lp-trust-row">
            <Reveal as="li" delay={0}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
              <h3>You sign everything</h3>
              <p>Every swap waits for your signature in your own wallet.</p>
            </Reveal>
            <Reveal as="li" delay={.06}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3" /><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M12 15v2" /></svg>
              <h3>We never hold funds</h3>
              <p>Your tokens stay in your wallet until you swap them.</p>
            </Reveal>
            <Reveal as="li" delay={.12}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.4-8 9-4.6-.6-8-4.5-8-9V6l8-3Z" /><path d="m9.5 9.5 5 5m0-5-5 5" /></svg>
              <h3>No seed phrase, ever</h3>
              <p>We never ask for it. Anyone who does is a scammer.</p>
            </Reveal>
          </ul>
          <Reveal className="lp-grades">
            <a className="lp-link" href="/docs/trust-and-security/security">Security details <Arrow /></a>
          </Reveal>
        </div>
      </section>

      {/* ---------- 05 FAQ ---------- */}
      <section className="lp-section lp-faq" aria-labelledby="lp-faq">
        <div className="lp-wrap lp-faq-grid">
          <Reveal className="lp-head">
            <p className="lp-eyebrow">Questions</p>
            <h2 id="lp-faq">Common questions</h2>
            <p className="lp-head-note">Everything else is in the <a href="/docs">docs</a>.</p>
          </Reveal>
          <Reveal className="lp-faq-list">
            {faq.map((item, i) => (
              <details key={item.q} open={i === 0}>
                <summary><span>{item.q}</span><i aria-hidden="true" /></summary>
                <p>{item.a}</p>
              </details>
            ))}
          </Reveal>
        </div>
      </section>

      {/* ---------- Final call ---------- */}
      <section className="lp-final" aria-labelledby="lp-final">
        <div className="lp-final-mark" aria-hidden="true"><i /><i /><i /></div>
        <Reveal className="lp-wrap lp-final-inner">
          <h2 id="lp-final">Two tokens, one signature.</h2>
          <div className="lp-cta-row">
            <a className="lp-btn lp-btn-primary" href="/" onClick={toTicket}>Swap now <UpArrow /></a>
            <a className="lp-btn lp-btn-ghost" href={REPOSITORY_URL} target="_blank" rel="noreferrer">View the source <Arrow /></a>
          </div>
        </Reveal>
      </section>
    </div>
    </MotionConfig>
  );
}
