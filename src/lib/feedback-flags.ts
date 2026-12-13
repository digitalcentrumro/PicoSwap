/**
 * "This person uses X" markers, so the app-wide watchers (FeedbackWatchers) only poll for what someone actually uses:
 * order fills after they've placed an order, referrals after they've opened Referrals. Remembered per browser.
 */
export type FeedbackFeature = 'orders' | 'referrals';
const key = (feature: FeedbackFeature) => `picoswap:uses-${feature}`;

/** Fired on every use (e.g. each order placed), so a watcher can check again right away. */
export const FEATURE_USED_EVENT = 'picoswap:feature-used';

export function markFeatureUsed(feature: FeedbackFeature) {
  try { localStorage.setItem(key(feature), '1'); } catch { /* this visit only */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FEATURE_USED_EVENT, { detail: feature }));
}
export function usesFeature(feature: FeedbackFeature) {
  try { return localStorage.getItem(key(feature)) === '1'; } catch { return false; }
}
