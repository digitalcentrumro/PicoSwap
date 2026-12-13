import { memo, useSyncExternalStore } from 'react';
import { LOCAL_CHAIN_ICONS } from '../lib/chain-icons.generated';

/**
 * A chain's logo in the version made for the current theme (owner, 26 Nov: Linea and MegaETH vanished on dark, and
 * Hyperliquid, Arc, Plasma and Elysium on light). Relay ships each logo as light.png (dark ink, for light pages) and
 * dark.png (light ink, for dark pages); our small copies mirror those names, so the variant is swapped by theme.
 */
const VARIANT = /\/(light|dark)\.(png|webp)$/;

function readTheme(): 'light' | 'dark' {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}
function subscribeTheme(onChange: () => void) {
  if (typeof document === 'undefined') return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
export function useTheme() {
  return useSyncExternalStore(subscribeTheme, readTheme, () => 'dark' as const);
}

/** Our local copy of a chain's logo by id, for chains not in the swap network list (e.g. ones not launched yet). */
export function chainLogoById(chainId: number): string | undefined {
  return LOCAL_CHAIN_ICONS[`https://assets.relay.link/icons/${chainId}/dark.png`];
}

export function themedChainLogo(src: string | null | undefined, theme: 'light' | 'dark') {
  return src ? src.replace(VARIANT, `/${theme}.$2`) : src;
}

function ChainLogo({ src, name, className = '' }: { src?: string | null; name: string; className?: string }) {
  const theme = useTheme();
  const themed = themedChainLogo(src, theme);
  return themed
    ? <img className={`chain-logo ${className}`.trim()} src={themed} alt={name} title={name} width="18" height="18" loading="lazy" decoding="async" />
    : <span className={`chain-logo-fallback ${className}`.trim()} title={name} role="img" aria-label={name}>{name.slice(0, 1).toUpperCase()}</span>;
}

export default memo(ChainLogo);
