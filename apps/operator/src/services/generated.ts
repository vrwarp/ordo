import type { GeneratedSpec, Media } from '@ordo/domain';
import { MOTION_HEIGHT, MOTION_WIDTH } from '@ordo/renderer/motion/size.ts';
import { findGenerated } from '../lib/generated.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import type { StillReq, StillRes } from '../workers/generated.worker.ts';
import { uploadMedia } from './upload.ts';

/** The first picture of a scene waits for the graphics driver; a slow one takes some seconds. */
const STILL_TIMEOUT_MS = 60_000;

export const STILL_FAILED: Record<Extract<StillRes, { t: 'failed' }>['why'], string> = {
  webgl:
    'This browser cannot draw generated backgrounds: it has no WebGL 2. Try an up-to-date Chrome, Edge or Firefox with graphics acceleration turned on.',
  recipe: 'This version of ordo does not know that background. Reload the page and try again.',
  draw: 'The background could not be drawn on this computer. Try again, or choose another one.',
};

/** The still of `spec` as a PNG, drawn in a worker that lives for this one picture. */
export function drawStill(spec: GeneratedSpec): Promise<Blob> {
  const worker = new Worker(new URL('../workers/generated.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ordo-generated-still',
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Blob>((resolve, reject) => {
    const failed = (why: keyof typeof STILL_FAILED, detail?: string) =>
      reject(new Error(STILL_FAILED[why], detail ? { cause: detail } : undefined));
    timer = setTimeout(() => failed('draw', 'timed out'), STILL_TIMEOUT_MS);
    worker.addEventListener('error', (ev) => failed('draw', ev.message));
    worker.addEventListener('message', (ev: MessageEvent<StillRes>) => {
      if (ev.data.t === 'done') resolve(ev.data.png);
      else failed(ev.data.why, ev.data.detail);
    });
    worker.postMessage({ t: 'still', spec } satisfies StillReq);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

/**
 * The library's item for a generated background: the one made from the same recipe before, else its still drawn
 * here and uploaded with the recipe (design/31, ADR 0021). `onStep` tells the page what it waits for.
 */
export async function generatedBackground(
  name: string,
  spec: GeneratedSpec,
  onStep: (step: 'drawing' | 'saving') => void = () => {},
  draw: (spec: GeneratedSpec) => Promise<Blob> = drawStill,
): Promise<Media> {
  const size = { width: MOTION_WIDTH, height: MOTION_HEIGHT };
  const have = findGenerated(useLibrary.getState().data.media, spec);
  if (have) return { ...size, ...have };
  onStep('drawing');
  const png = await draw(spec);
  onStep('saving');
  const m = await uploadMedia(
    new File([png], `${name}.png`, { type: 'image/png' }),
    { name, isBackground: true, tags: ['generated'], generated: spec },
    () => {},
  );
  upsertLocal('media', m);
  // The hub reads the size a moment later; the page that places the picture need not wait for it.
  return { ...size, ...m };
}
