import { useEffect, useId, useMemo, useRef, useState } from 'react';

/** v = the close; o/h/l when the source has them (the candle view needs them). */
export type AreaPoint = { t: number; v: number; o?: number; h?: number; l?: number };
export type ChartKind = 'line' | 'candles';

/**
 * A large, quiet price chart for the Swap site home (entropy-style): one line with a soft mint (or red) fill, no axes, a
 * dashed line at where the period opened, and a crosshair that reports the point under the pointer (the header shows its
 * price and time). Owner, 4 Dec 2026: no Pro chart on Swap; the same chart can show candles instead of the line.
 */
export default function SwapAreaChart({ points, onHover, loading, label, kind = 'line', span }: {
  points: AreaPoint[];
  /** The period's window (ms) and one bar's length: bars sit at their real time, so a token younger than the period
   *  fills only the part of the chart it has existed for (owner, 4 Dec 2026: a 1-day-old token looked a year old). */
  span?: { start: number; end: number; step: number };
  /** Line (with the soft fill) or candles. */
  kind?: ChartKind;
  onHover: (point: AreaPoint | null) => void;
  loading?: boolean;
  /** For screen readers: what the chart shows ("SOL price, past day"). */
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const gradient = `sh-area-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setSize({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const geometry = useMemo(() => {
    if (points.length < 2 || !size.w || !size.h) return null;
    const pad = { top: 18, bottom: 26, side: 2 };
    const values = kind === 'candles' ? points.flatMap((point) => [point.h ?? point.v, point.l ?? point.v]) : points.map((point) => point.v);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const spread = max - min || Math.abs(max) * 0.01 || 1;
    const width = size.w - pad.side * 2;
    const x = span
      ? (index: number) => pad.side + Math.min(1, Math.max(0, (points[index].t - span.start) / (span.end - span.start))) * width
      : (index: number) => pad.side + (index / (points.length - 1)) * width;
    const y = (value: number) => pad.top + (1 - (value - min) / spread) * (size.h - pad.top - pad.bottom);
    const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.v).toFixed(1)}`).join('');
    const area = `${line}L${x(points.length - 1).toFixed(1)},${size.h}L${x(0).toFixed(1)},${size.h}Z`;
    const slot = span ? width * (span.step / (span.end - span.start)) : width / points.length;
    const body = Math.max(1.5, Math.min(14, slot * 0.62));
    return { x, y, line, area, body, firstX: x(0), openY: y(points[0].o ?? points[0].v), up: points[points.length - 1].v >= (points[0].o ?? points[0].v) };
  }, [points, size.w, size.h, kind, span?.start, span?.end, span?.step]);

  const pick = (clientX: number) => {
    const element = box.current;
    if (!element || points.length < 2) return;
    const rect = element.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    // The bar nearest the pointer in time (bars aren't evenly spread when the token is younger than the period).
    const at = span ? span.start + ratio * (span.end - span.start) : 0;
    const index = span
      ? points.reduce((best, point, i) => (Math.abs(point.t - at) < Math.abs(points[best].t - at) ? i : best), 0)
      : Math.round(ratio * (points.length - 1));
    setHover(index);
    onHover(points[index]);
  };
  const leave = () => { setHover(null); onHover(null); };

  const tone = geometry?.up === false ? 'is-down' : 'is-up';
  const at = hover != null && geometry ? { x: geometry.x(hover), y: geometry.y(points[hover].v) } : null;
  const last = geometry ? { x: geometry.x(points.length - 1), y: geometry.y(points[points.length - 1].v) } : null;

  return (
    <div ref={box} className={`sh-area ${tone}${loading ? ' is-loading' : ''}`} role="img" aria-label={label}
      onPointerMove={(event) => pick(event.clientX)} onPointerDown={(event) => pick(event.clientX)} onPointerLeave={leave}>
      {geometry ? (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className="sh-area-stop-top" />
              <stop offset="100%" className="sh-area-stop-bottom" />
            </linearGradient>
          </defs>
          <line className="sh-area-open" x1={geometry.firstX} x2={size.w} y1={geometry.openY} y2={geometry.openY} />
          {kind === 'candles' ? (
            <g className="sh-candles">
              {points.map((point, index) => {
                const open = point.o ?? (index ? points[index - 1].v : point.v);
                const up = point.v >= open;
                const cx = geometry.x(index);
                const top = geometry.y(Math.max(open, point.v));
                const bottom = geometry.y(Math.min(open, point.v));
                return (
                  <g key={point.t} className={up ? 'is-up' : 'is-down'}>
                    <line x1={cx} x2={cx} y1={geometry.y(point.h ?? Math.max(open, point.v))} y2={geometry.y(point.l ?? Math.min(open, point.v))} />
                    <rect x={cx - geometry.body / 2} y={top} width={geometry.body} height={Math.max(1, bottom - top)} rx="1" />
                  </g>
                );
              })}
            </g>
          ) : <>
            <path className="sh-area-fill" d={geometry.area} fill={`url(#${gradient})`} />
            <path className="sh-area-line" d={geometry.line} />
          </>}
          {at ? <>
            <line className="sh-area-cross" x1={at.x} x2={at.x} y1="0" y2={size.h} />
            <circle className="sh-area-dot" cx={at.x} cy={at.y} r="4.5" />
          </> : last && kind === 'line' && <circle className="sh-area-dot is-live" cx={last.x} cy={last.y} r="4" />}
        </svg>
      ) : (
        <div className="sh-area-empty">{loading ? <span className="skeleton" /> : <p>No chart for this token yet.</p>}</div>
      )}
      {at && hover != null && (
        <span className="sh-area-time num" style={{ left: Math.min(Math.max(at.x, 48), size.w - 48) }}>
          {new Date(points[hover].t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </span>
      )}
    </div>
  );
}
