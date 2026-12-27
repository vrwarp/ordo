/// <reference lib="webworker" />
import type { CountdownSpec } from '@ordo/domain';
import { type CountdownPainter, createCountdownPainter } from '@ordo/renderer/countdown/index.ts';
import { stillMoment } from '@ordo/renderer/countdown/list.ts';

/**
 * Draws countdown timers for the operator's pages (design/38) with the painter of the screens, away from the page. A
 * worker makes the two stills of one timer, after which the page ends it, or shows one running for as long as its
 * settings are open.
 */
export type CountdownStillReq = { t: 'still'; spec: CountdownSpec };
export type CountdownStillRes =
  /** `still`: with its first numerals, for lists; `base`: without any, which the screens lay under the moving one. */
  | { t: 'done'; still: Blob; base: Blob }
  /** 'unknown': a timer this build does not have. */
  | { t: 'failed'; why: 'unknown' | 'draw'; detail?: string };

export type CountdownPreviewReq =
  | { t: 'start'; canvas: OffscreenCanvas; spec: CountdownSpec }
  | { t: 'spec'; spec: CountdownSpec }
  | { t: 'play'; playing: boolean }
  /** Show how it ends now: the last seconds and what comes after them. */
  | { t: 'end' };
export type CountdownPreviewRes = { t: 'preview'; state: 'shown' | 'failed' };

async function stills(spec: CountdownSpec): Promise<CountdownStillRes> {
  const painter = createCountdownPainter(spec.scene, spec.seed, true);
  if (!painter) return { t: 'failed', why: 'unknown' };
  const canvas = new OffscreenCanvas(1920, 1080);
  const png = (blank: boolean) => {
    painter.draw(canvas, stillMoment(spec), 0, { still: true, wait: true, blank });
    return canvas.convertToBlob({ type: 'image/png' });
  };
  const still = await png(false);
  return { t: 'done', still, base: await png(true) };
}

const FRAME_MS = 33;
/** The preview of the ending: this long before zero, and this long after it. */
const END_BEFORE_MS = 4000;
const END_AFTER_MS = 24_000;

let canvas: OffscreenCanvas | undefined;
let painter: CountdownPainter | undefined;
let spec: CountdownSpec | undefined;
let playing = true;
let last = 0;
/** Time gone by in the preview, ms. */
let gone = 0;

function take(next: CountdownSpec): void {
  if (!painter || next.scene !== spec?.scene || next.seed !== spec.seed)
    painter = createCountdownPainter(next.scene, next.seed, true);
  spec = next;
  gone = 0;
  self.postMessage({ t: 'preview', state: painter ? 'shown' : 'failed' } satisfies CountdownPreviewRes);
}

function tick(): void {
  const now = performance.now();
  const dt = last ? Math.min(now - last, 200) : 0;
  last = now;
  if (playing && canvas && painter && spec) {
    gone += dt;
    const total = stillMoment(spec).totalMs;
    if (gone > total + END_AFTER_MS) gone = 0;
    painter.draw(
      canvas,
      { leftMs: Math.max(0, total - gone), totalMs: total, sinceMs: Math.max(0, gone - total) },
      now,
    );
  }
  // As long a rest as the work took: a computer without a graphics card stays usable.
  const took = performance.now() - now;
  setTimeout(tick, Math.max(FRAME_MS - took, took, 4));
}

self.addEventListener('message', (ev: MessageEvent<CountdownStillReq | CountdownPreviewReq>) => {
  const m = ev.data;
  if (m.t === 'still') {
    stills(m.spec).then(
      (r) => self.postMessage(r),
      (e: unknown) =>
        self.postMessage({
          t: 'failed',
          why: 'draw',
          detail: e instanceof Error ? e.message : String(e),
        } satisfies CountdownStillRes),
    );
  } else if (m.t === 'start') {
    canvas = m.canvas;
    take(m.spec);
    tick();
  } else if (m.t === 'spec') take(m.spec);
  else if (m.t === 'play') playing = m.playing;
  else if (spec) gone = Math.max(0, stillMoment(spec).totalMs - END_BEFORE_MS);
});
