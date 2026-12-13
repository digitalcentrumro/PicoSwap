import { useEffect, useId, useState } from 'react';

export type ScoreBand = 'good' | 'caution' | 'risky' | 'unknown';

// A 270° dial (open at the bottom) drawn as fine tick segments.
const GAUGE_RADIUS = 52;
const GAUGE_SWEEP = 1.5 * Math.PI;
const GAUGE_LENGTH = GAUGE_RADIUS * GAUGE_SWEEP;
const GAUGE_ARC = (() => {
  const start = 0.75 * Math.PI;
  const end = start + GAUGE_SWEEP;
  const point = (angle: number) => `${(60 + GAUGE_RADIUS * Math.cos(angle)).toFixed(2)} ${(60 + GAUGE_RADIUS * Math.sin(angle)).toFixed(2)}`;
  return `M ${point(start)} A ${GAUGE_RADIUS} ${GAUGE_RADIUS} 0 1 1 ${point(end)}`;
})();
const dash = (ticks: number, gap: number) => `${GAUGE_LENGTH / ticks - gap} ${gap}`;
export const BAND_LABEL: Record<ScoreBand, string> = { good: 'Low risk', caution: 'Caution', risky: 'High risk', unknown: 'Not rated' };

export function SafetyRating({ score, band, coverage, status = 'available', title = 'PicoSwap safety rating' }: {
  score: number | null;
  band: ScoreBand;
  coverage?: number;
  status?: 'available' | 'not-covered' | 'unavailable' | 'pending';
  title?: string;
}) {
  const note = status === 'pending' ? 'Checking token safety…'
    : score == null ? 'Not enough evidence to rate'
      : coverage == null ? 'Evidence coverage unavailable' : `${coverage}% evidence coverage`;

  return (
    <div className="signal-score">
      <span className="signal-brand-kicker">{title}</span>
      <ScoreGauge score={score} band={band} />
      {(status === 'not-covered' || status === 'unavailable') && (
        <span className={`signal-status ${status} chip`}>{status === 'not-covered' ? 'Not covered' : 'Unavailable'}</span>
      )}
      <small>{note}</small>
    </div>
  );
}

/**
 * PicoSafety score dial: ticks fill from 0 to the score after mount. "lg" on the PicoSafety page (with 0/100 and the
 * risk label), "sm" in compact headers (score only; the band shows as the dial colour).
 */
export default function ScoreGauge({ score, band, size = 'lg' }: { score: number | null; band: ScoreBand; size?: 'lg' | 'sm' }) {
  const [shown, setShown] = useState(0);
  const maskId = `gauge-mask-${useId().replace(/:/g, '')}`;
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setShown(score ?? 0)); });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, [score]);
  const filled = GAUGE_LENGTH * Math.max(0, Math.min(100, shown)) / 100;
  const small = size === 'sm';
  const ticks = small ? 24 : 40;
  const gap = small ? 3.4 : 2.2;

  return (
    <div className={`signal-gauge band-${band}${small ? ' is-small' : ''}`} role="img" aria-label={score == null ? 'Safety score: not rated' : `Safety score ${score} out of 100, ${BAND_LABEL[band].toLowerCase()}`}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse">
            <path d={GAUGE_ARC} className="signal-gauge-reveal" style={{ strokeDasharray: `${filled} ${GAUGE_LENGTH}` }} />
          </mask>
        </defs>
        <path d={GAUGE_ARC} className="signal-gauge-track" style={{ strokeDasharray: dash(ticks, gap) }} />
        {score != null && <path d={GAUGE_ARC} className="signal-gauge-value" mask={`url(#${maskId})`} style={{ strokeDasharray: dash(ticks, gap) }} />}
        {!small && <text x="23" y="112" className="signal-gauge-end">0</text>}
        {!small && <text x="97" y="112" className="signal-gauge-end">100</text>}
      </svg>
      <div className="signal-gauge-label" aria-hidden="true">
        <strong className="num">{score ?? '—'}</strong>
        {!small && <span className="signal-gauge-band"><i />{BAND_LABEL[band]}</span>}
      </div>
    </div>
  );
}
