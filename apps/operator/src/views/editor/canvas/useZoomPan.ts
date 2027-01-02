import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** How far the slide's surroundings reach past it while it is drawn larger than its pane (CSS px). */
export const ZOOMED_AROUND = 48;
/** How much wheel makes one step of zoom: a notch of a mouse, a short pinch on a trackpad. */
const STEP = 60;

/**
 * The pane of a slide drawn larger than it: it scrolls (wheel, trackpad, scroll bars, two fingers), and a change of
 * size keeps the place under the pointer, or the middle of what is seen, where it was. Ctrl or Cmd with the wheel, and
 * a trackpad's pinch, ask for the next size (`onStep`).
 */
export function useZoomPan(
  pane: RefObject<HTMLDivElement | null>,
  stage: RefObject<HTMLDivElement | null>,
  scale: number,
  onStep: ((by: 1 | -1) => void) | undefined,
): void {
  // The place to keep: on the slide (its own units) and in the pane (CSS px).
  const keep = useRef<{ x: number; y: number; px: number; py: number }>(undefined);
  const scaled = useRef(scale);
  const step = useRef(onStep);
  step.current = onStep;

  useLayoutEffect(() => {
    const was = scaled.current;
    scaled.current = scale;
    const p = pane.current;
    const s = stage.current;
    if (!p || !s || was === scale) return;
    const r = p.getBoundingClientRect();
    const k = keep.current ?? { x: 960, y: 540, px: r.width / 2, py: r.height / 2 };
    const at = s.getBoundingClientRect();
    p.scrollLeft += at.left - r.left + k.x * scale - k.px;
    p.scrollTop += at.top - r.top + k.y * scale - k.py;
    keep.current = undefined;
  }, [scale, pane, stage]);

  useEffect(() => {
    const p = pane.current;
    if (!p) return;
    /** The place on the slide at a place of the window. */
    const hold = (cx: number, cy: number) => {
      const r = p.getBoundingClientRect();
      const s = stage.current?.getBoundingClientRect();
      if (!s) return;
      keep.current = {
        x: (cx - s.left) / scaled.current,
        y: (cy - s.top) / scaled.current,
        px: cx - r.left,
        py: cy - r.top,
      };
    };
    // A size picked from a list: the middle of what is seen stays.
    const onScroll = () => {
      const r = p.getBoundingClientRect();
      hold(r.left + r.width / 2, r.top + r.height / 2);
    };
    let wheel = 0;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !step.current) return;
      e.preventDefault();
      wheel += e.deltaMode === 0 ? e.deltaY : e.deltaY * 40;
      if (Math.abs(wheel) < STEP) return;
      const by = wheel > 0 ? -1 : 1;
      wheel = 0;
      hold(e.clientX, e.clientY);
      step.current(by);
    };
    let two: { x: number; y: number } | undefined;
    const middle = (e: TouchEvent) => {
      const [a, b] = [e.touches[0]!, e.touches[1]!];
      return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    };
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        two = undefined;
        return;
      }
      const now = middle(e);
      if (two) p.scrollBy(two.x - now.x, two.y - now.y);
      two = now;
    };
    p.addEventListener('scroll', onScroll);
    p.addEventListener('wheel', onWheel, { passive: false });
    for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const)
      p.addEventListener(t, onTouch, { passive: true });
    return () => {
      p.removeEventListener('scroll', onScroll);
      p.removeEventListener('wheel', onWheel);
      for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const)
        p.removeEventListener(t, onTouch);
    };
  }, [pane, stage]);
}
