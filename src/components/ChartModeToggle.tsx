/**
 * Simple ⇄ Pro switch: one button that names the other view (mint while in Pro). Used by the Swap page.
 */
export function ChartModeToggle({ pro, disabled, onToggle, toPro = 'Candles, drawing tools and indicators', toSimple = 'Back to the line chart' }: {
  pro: boolean; disabled?: boolean; onToggle: () => void;
  /** Hover text for each direction (the Swap chart's by default). */
  toPro?: string; toSimple?: string;
}) {
  return (
    <button type="button" className={`sh-chart-toggle${pro ? ' is-pro' : ''}`} disabled={disabled} onClick={onToggle}
      aria-label={pro ? 'Switch to Simple' : 'Switch to Pro'} title={pro ? toSimple : toPro}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{pro ? <path d="M3 17l5-6 4 3 8-9" /> : <path d="M7 4v16M17 4v16M4 8h6v6H4zM14 6h6v9h-6z" />}</svg>
      {pro ? 'Simple' : 'Pro'}
    </button>
  );
}

export default ChartModeToggle;
