import {
  buildTimeline,
  dressedSlide,
  type Media,
  type Presentation,
  type Slide,
  slideAtStep,
  type Transition,
} from '@ordo/domain';
import { drawParts, fxCode, FxPainter, PS_SIZE } from '@ordo/renderer';
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { slideImages, stillHash, thumbs } from '../../services/thumbs.ts';

/** The slide the Motion panel plays on the canvas; `n` starts it again. */
export const useSlidePlay = create<{ slideId?: string; n: number }>(() => ({ n: 0 }));
export const playSlide = (slideId: string): void => useSlidePlay.setState((s) => ({ slideId, n: s.n + 1 }));
export const stopPlay = (): void => useSlidePlay.setState({ slideId: undefined });

/** The slide before is shown this long, then each click comes this long after the one before has ended. */
const HOLD_MS = 450;
const END_MS = 900;

/**
 * A slide played over the canvas as the audience sees it: it comes in over the slide before it, then its clicks one
 * after another. Drawn by the outputs' own code (`FxPainter`, `drawParts`) from pictures the thumbnail worker made.
 */
export function SlidePlay(props: {
  p: Presentation;
  slide: Slide;
  media: (id: string) => Media | undefined;
  w: number;
  h: number;
}) {
  const n = useSlidePlay((s) => s.n);
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `n` plays it again
  useEffect(() => {
    const { p, slide, media } = latest.current;
    // As a show has it: a slide's own transition, the deck's, else a crossfade.
    const transition: Transition = slide.transition ?? p.transition ?? { kind: 'crossfade', ms: 300 };
    const all = p.sections.flatMap((s) => s.slides);
    const at0 = all.findIndex((s) => s.id === slide.id);
    const before = at0 < 0 ? undefined : all.slice(0, at0).findLast((s) => !s.hidden);
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    let frame = 0;
    let gone = false;
    const used: ImageBitmap[] = [];
    const job = (s: Slide) => {
      const bg = s.clearBackground ? undefined : (s.backgroundMediaId ?? p.backgroundMediaId);
      const scope = thumbs.scopeOf(p.id);
      return thumbs.motion({
        slide: dressedSlide(p, s),
        isSong: p.kind === 'song',
        presentationKind: p.kind,
        bg: bg ? stillHash(media(bg)) : undefined,
        images: slideImages(s, media),
        width: cv.width,
        height: cv.height,
        ...(scope ? { fontScope: scope } : {}),
      });
    };
    const still = before && { ...slideAtStep(before, buildTimeline(before).clicks), build: undefined };
    void Promise.all([job(slide), still && job(still)]).then(([now, was]) => {
      for (const s of [now, was]) if (s) used.push(s.base, ...s.parts.map((x) => x.bitmap));
      if (gone || !now) {
        for (const b of used) b.close();
        if (!now) stopPlay();
        return;
      }
      const W = cv.width;
      const H = cv.height;
      const { clicks, stepMs } = buildTimeline(slide);
      const scratch = new OffscreenCanvas(W, H).getContext('2d')!;
      const whole = new OffscreenCanvas(W, H).getContext('2d')!;
      const state = new Float64Array(PS_SIZE);
      const painter = new FxPainter();
      const code = fxCode(transition);
      const ms = transition.kind === 'crossfade' ? transition.ms : 0;
      const t0 = performance.now() + HOLD_MS;
      // What each step waits for: the slide to have come in, then the click before.
      const at = { n: 0, at: t0 + ms };
      const slideNow = (t: number) => {
        whole.globalAlpha = 1;
        whole.drawImage(now.base, 0, 0);
        drawParts(whole, now.parts, at, t, W, H, state);
      };
      const side = (
        c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
        isNew: boolean,
        a: number,
      ) => {
        const from = isNew ? whole.canvas : was?.base;
        if (!from) return;
        c.globalAlpha = a;
        c.drawImage(from, 0, 0);
      };
      const tick = (t: number) => {
        slideNow(t);
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
        const x = ms > 0 ? (t - t0) / ms : t < t0 ? -1 : 1;
        if (x < 0) side(ctx, false, 1);
        else if (x >= 1) side(ctx, true, 1);
        else if (code)
          painter.draw(ctx as never, scratch as never, code, x, W, H, !!was, true, side as never);
        else {
          side(ctx, false, 1);
          side(ctx, true, x);
        }
        const over = at.at + stepMs[at.n]!;
        if (at.n < clicks) {
          if (t >= over + HOLD_MS) {
            at.n++;
            at.at = t;
          }
        } else if (t >= over + END_MS) {
          stopPlay();
          return;
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      for (const b of used) b.close();
    };
  }, [n]);
  const px = Math.min(1920, Math.round(props.w * Math.min(2, window.devicePixelRatio || 1)));
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the panel's Stop button is the keys' way
    <canvas
      ref={ref}
      className="ed-slide-play"
      data-slide-play=""
      width={px}
      height={Math.round((px * props.h) / props.w)}
      style={{ position: 'absolute', inset: 0, width: props.w, height: props.h, zIndex: 20 }}
      onClick={stopPlay}
    />
  );
}
