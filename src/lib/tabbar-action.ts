import { useSyncExternalStore } from 'react';

/**
 * Phones: a page can turn the bottom menu's Swap slot into an action for what is on screen (Launches: "Swap KURO"
 * while a token is open; owner, 26 Nov), so the page itself keeps no Swap button. Cleared when the page lets go.
 */
export type TabbarAction = { label: string; run: () => void };
let current: TabbarAction | null = null;
const listeners = new Set<() => void>();

export function useTabbarSwap() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => current, () => null);
}
