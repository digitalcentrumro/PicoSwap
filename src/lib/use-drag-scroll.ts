import { useEffect, type RefObject } from 'react';

/**
 * Lets a scrollable strip be dragged with the mouse (fingers already scroll natively), and turns the mouse wheel
 * into sideways scrolling when the strip runs horizontally. A drag of more than a few pixels doesn't count as a
 * click, so dragging across the chain icons never switches chain by accident.
 */
export function useDragScroll(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let startX = 0; let startY = 0; let left = 0; let top = 0; let pointer: number | null = null; let moved = false;
    const horizontal = () => element.scrollWidth > element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1;
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      pointer = event.pointerId; moved = false;
      startX = event.clientX; startY = event.clientY; left = element.scrollLeft; top = element.scrollTop;
    };
    const move = (event: PointerEvent) => {
      if (pointer !== event.pointerId) return;
      const dx = event.clientX - startX; const dy = event.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) { moved = true; element.setPointerCapture?.(event.pointerId); element.classList.add('is-dragging'); }
      element.scrollLeft = left - dx; element.scrollTop = top - dy;
    };
    const up = (event: PointerEvent) => {
      if (pointer !== event.pointerId) return;
      pointer = null;
      element.classList.remove('is-dragging');
      try { element.releasePointerCapture?.(event.pointerId); } catch { /* not captured */ }
    };
    const click = (event: MouseEvent) => { if (moved) { event.preventDefault(); event.stopPropagation(); moved = false; } };
    const wheel = (event: WheelEvent) => {
      if (!horizontal() || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const before = element.scrollLeft;
      element.scrollLeft += event.deltaY;
      if (element.scrollLeft !== before) event.preventDefault();
    };
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('click', click, true);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
      element.removeEventListener('click', click, true);
      element.removeEventListener('wheel', wheel);
    };
  }, [ref]);
}
