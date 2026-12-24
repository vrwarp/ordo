import { type PictureTarget, preparePictureSteps } from '@ordo/renderer/picture.ts';
import { createDecoder, type Decoder, type DecoderDeps } from './decode.ts';
import type { PrepareServerDeps } from './prepare-away.ts';

/**
 * The prepare worker's decode and bands (prepare.worker.ts; its `PrepareServer` deps but `turn` and `post`): the
 * asset worker's own code, `createDecoder` of decode.ts (the same want: the one target) and its `prepareSteps`
 * (`preparePictureSteps` of @ordo/renderer), without FX1's opaque read (`DecoderDeps.opaqueScan`). Kept apart from the worker's entry so a unit test runs it.
 */
export function prepareWorkerDeps(
  env: Pick<DecoderDeps, 'createImageBitmap' | 'ImageDecoder'>,
): Pick<PrepareServerDeps<ImageBitmap>, 'decode' | 'steps'> {
  /** Each decode's decoder (its `prepareSteps` knows where a scaled or cropped decode lies in its picture). */
  const decoders = new WeakMap<object, Decoder>();
  return {
    async decode(blob: Blob, t: PictureTarget) {
      const d = createDecoder({
        read: async () => ({ blob, source: 'opfs' }),
        createImageBitmap: env.createImageBitmap,
        ImageDecoder: env.ImageDecoder,
        // FX1's opaque read is not made here: the bitmap is transferred to the asset thread and the mark (a WeakSet
        // of this thread) does not follow it, so the read (about 40 ms at 3840) bought nothing. No pixel changes.
        opaqueScan: false,
      });
      const src = await d.decode('away', { targets: [t] });
      decoders.set(src, d);
      return src;
    },
    steps: (src, t) =>
      decoders.get(src)?.prepareSteps?.(src, t) ?? preparePictureSteps(src, t, undefined, undefined, false),
  };
}
