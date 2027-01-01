import { type RefObject, useEffect } from 'react';

/**
 * A row that scrolls sideways where it does not fit.
 * - `data-more` says where it goes on: 'left', 'right' or both, while its first or last child is not wholly in view
 *   (touch.css fades that edge). An IntersectionObserver follows a scroll, a turned screen and a longer word on a
 *   button, so nothing is measured on a render.
 * - A control that the keys focus comes wholly into view; the browser leaves a half hidden one where it is. Not one
 *   that a finger focuses: it would move from under the finger before the press ends.
 */
export function useSideScroll(row: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = row.current;
    const first = el?.firstElementChild;
    const last = el?.lastElementChild;
    if (!el || !first || !last || typeof IntersectionObserver === 'undefined') return;
    const more = new Set<string>();
    const io = new IntersectionObserver(
      (seen) => {
        for (const e of seen)
          more[e.isIntersecting ? 'delete' : 'add'](e.target === first ? 'left' : 'right');
        if (more.size) el.dataset.more = [...more].join(' ');
        else delete el.dataset.more;
      },
      { root: el, threshold: 0.99 },
    );
    io.observe(first);
    io.observe(last);
    const onFocus = (e: FocusEvent) => {
      const at = e.target as HTMLElement;
      if (at.matches(':focus-visible')) at.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    el.addEventListener('focusin', onFocus);
    return () => {
      io.disconnect();
      el.removeEventListener('focusin', onFocus);
    };
  }, [row]);
}
