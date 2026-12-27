import { type CountdownSpec, countdownLabel, type Media } from '@ordo/domain';
import { countdownInfo } from '@ordo/renderer/countdown/list.ts';
import { sameRecipe } from '../lib/generated.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import type { CountdownStillReq, CountdownStillRes } from '../workers/countdown.worker.ts';
import { uploadMedia } from './upload.ts';

/** The first picture of a sky waits for the graphics driver; a slow one takes some seconds. */
const STILL_TIMEOUT_MS = 60_000;

const FAILED: Record<Extract<CountdownStillRes, { t: 'failed' }>['why'], string> = {
  unknown: 'This version of ordo does not have that countdown. Reload the page and try again.',
  draw: 'The countdown could not be drawn on this computer. Try again, or choose another one.',
};

type Stills = Omit<Extract<CountdownStillRes, { t: 'done' }>, 't'>;

/** The two pictures of a countdown, drawn in a worker that lives for them. */
export function drawCountdownStills(spec: CountdownSpec): Promise<Stills> {
  const worker = new Worker(new URL('../workers/countdown.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ordo-countdown-still',
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Stills>((resolve, reject) => {
    const failed = (why: keyof typeof FAILED, detail?: string) =>
      reject(new Error(FAILED[why], detail ? { cause: detail } : undefined));
    timer = setTimeout(() => failed('draw', 'timed out'), STILL_TIMEOUT_MS);
    worker.addEventListener('error', (ev) => failed('draw', ev.message));
    worker.addEventListener('message', (ev: MessageEvent<CountdownStillRes>) => {
      if (ev.data.t === 'done') resolve(ev.data);
      else failed(ev.data.why, ev.data.detail);
    });
    worker.postMessage({ t: 'still', spec } satisfies CountdownStillReq);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

/** The library's item of this very countdown, so that the same one on the next slide goes on counting. */
export const findCountdown = (media: readonly Media[], spec: CountdownSpec): Media | undefined =>
  media.find((m) => m.countdown && m.state !== 'failed' && sameRecipe(m.countdown, spec));

/**
 * The library's item for a countdown (design/38, ADR 0033): the one with the same settings, else its two stills drawn
 * here and uploaded with the recipe. An item is never changed: other settings are another item.
 */
export async function countdownMedia(
  spec: CountdownSpec,
  draw: (spec: CountdownSpec) => Promise<Stills> = drawCountdownStills,
): Promise<Media> {
  const size = { width: 1920, height: 1080 };
  const have = findCountdown(useLibrary.getState().data.media, spec);
  if (have) return { ...size, ...have };
  const { still, base } = await draw(spec);
  const name = `${countdownInfo(spec.scene)?.name ?? 'Countdown'}, ${countdownLabel(spec)}`;
  const m = await uploadMedia(
    new File([still], `${name.replace(/[^\w ,-]/g, '-')}.png`, { type: 'image/png' }),
    { name, tags: ['countdown'], countdown: { spec, base } },
    () => {},
  );
  upsertLocal('media', m);
  // The hub reads the size a moment later; the page that places the picture need not wait for it.
  return { ...size, ...m };
}
