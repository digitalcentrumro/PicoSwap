import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDragScroll } from '../../lib/use-drag-scroll';
import { playSound } from '../../lib/sound';
import '../../styles/guide-tabs.css';

/**
 * A panel with tabs: the slides sit side by side and scroll horizontally (swipe, drag, the arrows or a tab); the tab of
 * the slide in view is marked. Used by the landing page's "How it works".
 */
export type GuideSlide = { id: string; tab: string; title: ReactNode; note: ReactNode; body: ReactNode; wide?: boolean };

export default function GuideTabs({ slides, label, id }: { slides: GuideSlide[]; label: string; id?: string }) {
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useDragScroll(track);

  useEffect(() => {
    const node = track.current;
    if (!node) return undefined;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setActive(Math.max(0, Math.min(slides.length - 1, Math.round(node.scrollLeft / Math.max(1, node.clientWidth))))));
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    return () => { cancelAnimationFrame(frame); node.removeEventListener('scroll', onScroll); };
  }, [slides.length]);

  const go = (index: number) => {
    const node = track.current;
    if (!node) return;
    const next = Math.max(0, Math.min(slides.length - 1, index));
    node.scrollTo({ left: next * node.clientWidth, behavior: 'smooth' });
    setActive(next);
    playSound('tick');
  };

  return (
    <section className="lp-section pzg" id={id} aria-label={label}>
      <div className="lp-wrap">
        <div className="pzg-bar">
          <nav className="pzg-tabs" role="tablist" aria-label={label}>
            {slides.map((slide, i) => (
              <button key={slide.id} type="button" role="tab" id={`pzg-tab-${slide.id}`} aria-controls={`pzg-${slide.id}`} aria-selected={active === i} onClick={() => go(i)}>
                {slide.tab}
              </button>
            ))}
          </nav>
          <span className="pzg-arrows">
            <button type="button" aria-label="Previous" disabled={active === 0} onClick={() => go(active - 1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg></button>
            <button type="button" aria-label="Next" disabled={active === slides.length - 1} onClick={() => go(active + 1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg></button>
          </span>
        </div>
        <div className="pzg-track" ref={track}>
          {slides.map((slide, i) => (
            <article key={slide.id} className={`pzg-slide${slide.wide ? ' is-wide' : ''}`} role="tabpanel" id={`pzg-${slide.id}`} aria-labelledby={`pzg-tab-${slide.id}`} aria-hidden={active !== i}>
              <div className="pzg-text">
                <h2>{slide.title}</h2>
                <div className="pzg-note">{slide.note}</div>
              </div>
              <div className="pzg-body">{slide.body}</div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
