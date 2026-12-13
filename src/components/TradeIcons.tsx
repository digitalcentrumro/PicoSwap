/** Icons for the Trade, Limit order and DCA actions (Launches, Portfolio). */
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export function TradeIcon() {
  return <svg {...base}><path d="M4 17 10 11l4 4 6-8" /><path d="M14 7h6v6" /></svg>;
}

/** A target line the price has to reach. */
export function LimitIcon() {
  return <svg {...base}><path d="M3 8h18" strokeDasharray="2.5 2.5" /><path d="M4 19l5-5 3 3 5-6" /><circle cx="17" cy="8" r="2" /></svg>;
}

/** Equal buys spread over time. */
export function DcaIcon() {
  return <svg {...base}><path d="M5 20v-4M10 20v-7M15 20v-10M20 20V7" /><path d="M4 9l5-4 4 3 7-5" /></svg>;
}
