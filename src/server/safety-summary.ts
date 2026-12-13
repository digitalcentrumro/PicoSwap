import { getAppChainLabel } from '../lib/chain-registry';
import { getSignalCached, isSupportedSignalToken } from '../pages/api/signals';

/** A PicoSafety result reduced to what a share image, a bot reply or an alert needs. */
export type SafetyBand = 'good' | 'caution' | 'risky' | 'unknown';
export const BAND_LABEL: Record<SafetyBand, string> = { good: 'Low risk', caution: 'Caution', risky: 'High risk', unknown: 'Not rated' };
export const scoreBand = (score: number | null): SafetyBand => (score == null ? 'unknown' : score >= 75 ? 'good' : score >= 50 ? 'caution' : 'risky');

export type SafetySummary = {
  chainId: number; chainLabel: string; address: string; name: string; symbol: string;
  score: number | null; band: SafetyBand; bandLabel: string; risks: Array<{ label: string; severity: 'high' | 'medium' | 'info' }>;
  /** Checks that had an answer (token contract plus holder concentration), and how many raised nothing (null when the data has no tally yet). */
  checks: { run: number; passed: number } | null;
  /** Only the red flags (high severity: honeypot, blacklist, malicious authority, extreme taxes or concentration…). */
  alarms: Array<{ label: string }>;
  priceUsd: number | null; liquidityUsd: number | null; volume24hUsd: number | null; priceChange24h: number | null; summary: string;
};

export async function safetySummary(chainId: number, address: string): Promise<SafetySummary | null> {
  if (!isSupportedSignalToken(chainId, address)) return null;
  const signal = await getSignalCached(chainId, address);
  const score = signal.security.score == null ? null : Math.round(signal.security.score);
  const band = scoreBand(score);
  const order = { high: 0, medium: 1, info: 2 } as const;
  return {
    chainId, chainLabel: getAppChainLabel(chainId), address,
    name: signal.market?.name || 'Unknown token', symbol: signal.market?.symbol || '',
    score, band, bandLabel: BAND_LABEL[band],
    risks: [...signal.security.risks].filter((risk) => risk.severity !== 'info').sort((a, b) => order[a.severity] - order[b.severity]).slice(0, 3),
    checks: signal.security.checks && signal.security.checks.run > 0 ? signal.security.checks : null,
    alarms: signal.security.risks.filter((risk) => risk.severity === 'high').slice(0, 3).map((risk) => ({ label: risk.label })),
    priceUsd: signal.market?.priceUsd ?? null, liquidityUsd: signal.market?.liquidityUsd ?? null,
    volume24hUsd: signal.market?.volume24hUsd ?? null, priceChange24h: signal.market?.priceChange24h ?? null,
    summary: signal.summary,
  };
}

const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
export const formatCompactUsd = (value: number | null) => (value == null ? '—' : compact.format(value));
export function formatPrice(value: number | null) {
  if (value == null) return '—';
  if (value >= 1) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  return `$${value.toLocaleString('en-US', { maximumSignificantDigits: 4 })}`;
}
