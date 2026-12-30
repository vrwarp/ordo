import type { SlideObject } from '@ordo/domain';
import { digestOf } from '@ordo/pptx-scene/emit.ts';
import { importedObject } from '@ordo/domain/objectOrigin.ts';

/*
 * The digest by which a later import tells whether its objects were edited.
 */

/** A stand-in for `Slide.pptx.digest` in size estimates: as long as `digestOf`'s. */
export const DIGEST_STANDIN = 'x'.repeat(16);

/**
 * The objects without the user's lock (0.17.0 `lock`): locking is not an edit, so a locked imported slide still reads
 * as unedited. An object without one is itself (an absent key is not stringified: every older digest holds).
 */
function unlocked(objects: readonly SlideObject[]): SlideObject[] {
  return objects.map((o) => {
    if (o.lock === undefined) return o;
    const { lock: _, ...rest } = o;
    return rest as SlideObject;
  });
}

/** The digest of the import's objects of a slide: those with an `origin`, in order, without `lock` (`digest.ts`). */
export function importDigest(objects: readonly SlideObject[]): string {
  return digestOf(unlocked(objects.filter((o) => importedObject(o))));
}

/** Whether `digest` (a stored `Slide.pptx.digest` or a follow-up's) still matches the slide's objects but `lock`. */
export function digestMatches(objects: readonly SlideObject[], digest: string | undefined): boolean {
  if (!digest) return false;
  return importDigest(objects) === digest || digestOf(unlocked(objects)) === digest;
}
