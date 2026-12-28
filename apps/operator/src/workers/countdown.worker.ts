/// <reference lib="webworker" />
import type { CountdownSpec } from '@ordo/domain';
import { type CountdownPainter, createCountdownPainter } from '@ordo/renderer/countdown/index.ts';
import { stillMoment } from '@ordo/renderer/countdown/list.ts';
import { PreviewRun } from '../views/countdown/previewRun.ts';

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

/** A countdown to show, with the hub's clock (ms) as it is now and the venue's time zone. */
export type PreviewOf = { spec: CountdownSpec; now: number; timeZone: string };
export type CountdownPreviewReq =
  | ({ t: 'start'; canvas: OffscreenCanvas } & PreviewOf)
  | ({ t: 'spec' } & PreviewOf)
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

let canvas: OffscreenCanvas | undefined;
let painter: CountdownPainter | undefined;
let spec: CountdownSpec | undefined;
let playing = true;
let run: PreviewRun | undefined;
/** Which drawing the preview shows: any one, and another each time it begins again, as each showing on the screens. */
let turn = Math.floor(Math.random() * 9000) + 1;
let again = 0;
/** The hub's clock less this worker's, which nobody sets. */
let hubLead = 0;
const hubTime = () => performance.now() + hubLead;

function take({ spec: next, now, timeZone }: PreviewOf): void {
  if (!painter || next.scene !== spec?.scene) painter = createCountdownPainter(next.scene, turn, true);
  again = 0;
  spec = next;
  hubLead = now - performance.now();
  run = new PreviewRun(next, timeZone, now);
  self.postMessage({ t: 'preview', state: painter ? 'shown' : 'failed' } satisfies CountdownPreviewRes);
}

function tick(): void {
  const now = performance.now();
  if (playing && canvas && painter && run && spec) {
    const moment = run.moment(hubTime());
    if (run.again !== again) {
      again = run.again;
      painter = createCountdownPainter(spec.scene, ++turn, true)!;
    }
    painter.draw(canvas, moment, now);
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
    take(m);
    tick();
  } else if (m.t === 'spec') take(m);
  else if (m.t === 'play') playing = m.playing;
  else run?.toEnd(hubTime());
});
