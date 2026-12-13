import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The movers bar: fixed to the bottom of the Swap page. Left half "Best performers",
 * right half "Worst performers", each a slow scrolling line of assets with their 24-hour change. Every asset is a
 * button that loads it as the Buy token. The line is repeated as often as the bar is wide, so
 * it never runs out and shows a gap (owner, 4 Dec 2026). It stops while the pointer is on it; with
 * reduced motion it doesn't move and scrolls by hand. While it is shown the page gets room at the bottom for it
 * (data-movers on <html>), so the footer is never hidden behind it.
 */
export type Mover = { key: string; symbol: string; change: number; icon?: ReactNode; title?: string };

const pct = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value) >= 100 ? Math.round(Math.abs(value)) : Math.abs(value).toFixed(1)}%`;

/** A letter in a circle, for an asset without a picture (or whose picture fails to load). */
export function MoverLetter({ symbol }: { symbol: string }) {
  return <i className="movers-letter" aria-hidden="true">{symbol.replace(/[^a-z0-9]/gi, '').slice(0, 1).toUpperCase() || '?'}</i>;
}

function Side({ label, tone, items, onPick }: { label: string; tone: 'up' | 'down'; items: Mover[]; onPick: (key: string) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLSpanElement>(null);
  // Copies of the line: enough to cover the bar's width plus one more, so sliding by one copy never shows an end.
  const [copies, setCopies] = useState(3);
  useEffect(() => {
    const box = track.current;
    const run = first.current;
    if (!box || !run || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => { const width = run.offsetWidth; if (width > 0) setCopies(Math.min(40, Math.max(2, Math.ceil(box.offsetWidth / width) + 1))); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(run);
    return () => observer.disconnect();
  }, [items]);
  // One copy slides past in about 3.2 s an item, so a long line doesn't race and a short one doesn't crawl.
  const duration = `${Math.max(12, items.length * 3.2)}s`;
  const run = (copy: number) => (
    <span key={copy} ref={copy === 0 ? first : undefined} className="movers-run" aria-hidden={copy > 0 || undefined}>
      {items.map((item) => (
        <button key={`${copy}-${item.key}`} type="button" tabIndex={copy > 0 ? -1 : undefined} title={item.title} onClick={() => onPick(item.key)}>
          {item.icon}
          <b>{item.symbol}</b>
          <span className={`num is-${tone}`}>{pct(item.change)}</span>
        </button>
      ))}
    </span>
  );
  return (
    <div className={`movers-side is-${tone}`}>
      <span className="movers-label">
        <svg viewBox="0 0 12 12" aria-hidden="true">{tone === 'up' ? <path d="M6 2.5 10 8.5H2Z" /> : <path d="M6 9.5 2 3.5h8Z" />}</svg>
        {label}
      </span>
      <div className="movers-track" ref={track} style={{ '--movers-dur': duration, '--movers-n': copies } as CSSProperties}>
        {items.length ? <div className="movers-belt">{Array.from({ length: copies }, (_, copy) => run(copy))}</div> : <span className="movers-empty">Loading…</span>}
      </div>
    </div>
  );
}

export default function MoversBar({ best, worst, onPick, label = 'Market movers' }: {
  best: Mover[]; worst: Mover[]; onPick: (key: string) => void; label?: string;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    document.documentElement.dataset.movers = '';
    return () => { delete document.documentElement.dataset.movers; };
  }, []);
  return (
    <>
      {mounted && createPortal(
        <nav className="movers" aria-label={label}>
          <Side label="Best performers" tone="up" items={best} onPick={onPick} />
          <Side label="Worst performers" tone="down" items={worst} onPick={onPick} />
        </nav>,
        document.body,
      )}
    </>
  );
}
