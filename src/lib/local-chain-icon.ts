import { LOCAL_CHAIN_ICONS } from './chain-icons.generated';

/** Our small copy of a Relay chain logo (see scripts/chain-icons.mjs), or the original URL when we have none. */
export function localChainIcon<T extends string | null | undefined>(url: T): T {
  return (url && LOCAL_CHAIN_ICONS[url]) as T || url;
}

/** The same chain with every logo pointing at our small copies. */
export function withLocalChainIcons<C extends { iconUrl?: string | null; icon?: Record<string, string | undefined> }>(chain: C): C {
  const icon = chain.icon && Object.fromEntries(Object.entries(chain.icon).map(([key, value]) => [key, localChainIcon(value)]));
  return { ...chain, iconUrl: localChainIcon(chain.iconUrl), ...(icon ? { icon } : {}) };
}
