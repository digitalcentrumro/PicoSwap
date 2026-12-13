import { useEffect, type RefObject } from 'react';

/**
 * Two accessibility slips inside Relay's swap widget, corrected on the page (Relay's own files stay untouched):
 *
 * - Its token buttons sit in a <div> that carries the pop-up's state (aria-haspopup, aria-expanded, type). Those
 *   attributes aren't allowed on a plain <div>, so screen readers and AI agents (Lighthouse "Agentic Browsing") can't
 *   tell the button opens a picker. They're moved onto the button inside; clicks still reach the <div> as before.
 * - Its wallet buttons are named "Multi wallet dropdown" while showing "Select wallet" or an address. Without that
 *   label the button's name is its visible text, which is what voice-control users say.
 *
 * Relay re-renders these parts, so a watcher repeats the fix; it settles at once because the fixed state no longer matches.
 */
export function useRelayWidgetA11y(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const fix = () => {
      // Opening and closing the picker sets aria-expanded on the <div> again (aria-haspopup stays gone), so match either.
      element.querySelectorAll<HTMLElement>('div[aria-haspopup], div[data-state][aria-expanded]').forEach((wrapper) => {
        const button = wrapper.querySelector('button');
        if (!button) return;
        const popup = wrapper.getAttribute('aria-haspopup');
        if (popup) button.setAttribute('aria-haspopup', popup);
        const expanded = wrapper.getAttribute('aria-expanded');
        if (expanded) button.setAttribute('aria-expanded', expanded);
        wrapper.removeAttribute('aria-haspopup');
        wrapper.removeAttribute('aria-expanded');
        wrapper.removeAttribute('type');
      });
      element.querySelectorAll<HTMLElement>('button[aria-label="Multi wallet dropdown"]').forEach((button) => {
        if (button.textContent?.trim()) button.removeAttribute('aria-label');
      });
    };
    fix();
    const watcher = new MutationObserver(fix);
    watcher.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-haspopup', 'aria-expanded', 'aria-label'] });
    return () => watcher.disconnect();
  }, [root]);
}
