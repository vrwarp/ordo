/** Objects added to a slide, up to what a slide may hold. */
import type { SlideObject } from '@ordo/domain';
import { change, selectObject, useEditor } from '../editorStore.ts';
import { freshGroup } from '../ops/group.ts';
import { addRefusalText, canAdd, hasThemePictures } from '../ops/index.ts';
import { qrIntoPlace } from '../ops/qrPlace.ts';
import { addObject, getSlide, updateSlide } from '../ops.ts';
import { pinLyricBox, stageTextChanges } from '../insertPlace.ts';
import { toast } from '../../../state/toasts.ts';
import { picturesAsk } from '../picturesAsk.ts';
import { openSlide } from './target.ts';

/**
 * What the editor says when objects pasted from the system clipboard were left out (`parseObjectsFromHtml`
 * `left`): they did not pass the slide object schema, the sanitizer or the render clamp (design/21).
 */
export function leftOutText(left: number, kept: number): string {
  const what = left === 1 ? '1 pasted object' : `${left} pasted objects`;
  return kept
    ? `${what} could not be used on a slide and ${left === 1 ? 'was' : 'were'} left out; the rest was pasted.`
    : `${what} could not be used on a slide: nothing was added.`;
}

/**
 * Whether adding `objects` to the open slide (or `slideId`) is refused (`canAdd`: the screens draw at most
 * 200 objects of a slide, and more than 16 pictures only of one they can draw whole); a refusal is said in a toast.
 */
export function refused(objects: readonly SlideObject[], slideId = openSlide()): boolean {
  const s = useEditor.getState();
  const slide = s.draft && slideId ? getSlide(s.draft, slideId) : undefined;
  const why = slide ? canAdd(slide, objects, s.draft, picturesAsk(s.draft?.kind)) : null;
  if (why) toast(addRefusalText(why, hasThemePictures(s.draft!, slide!)), 'warn', 8000);
  return !!why;
}

/**
 * Add `o` on top of slide `slideId` and select it (the toolbar's Text, Image and shapes, a pasted picture or
 * text), unless the slide already holds what the screens can draw (`canAdd`). Whether it was added.
 */
export function addToSlide(slideId: string, o: SlideObject): boolean {
  if (refused([o], slideId)) return false;
  change((p) => addObject(p, slideId, o));
  const s = useEditor.getState();
  if (s.draft && s.slideId === slideId) selectObject(o.id);
  return true;
}

/**
 * Track I (design-editor-tools §2.5, §4.5): add `objects` on top of slide `slideId` as one `change()` (one undo
 * step: a callout and its words, a progress bar's three parts) and select the last, unless the live lock is on
 * now or the slide already holds what the screens can draw (`canAdd`). Inserting text on a song slide whose lyric
 * box is the fallback first pins that box (`lyricObjectId`), so the new text never becomes the lyric box. Returns
 * undefined when nothing was added, else whether the slide's stage or strap text changed (the editor's note).
 */
export function insertOnSlide(
  slideId: string,
  objects: readonly SlideObject[],
): { stageChanged: boolean } | undefined {
  const s = useEditor.getState();
  if (s.liveLocked || !objects.length || refused(objects, slideId)) return undefined;
  const before = s.draft ? getSlide(s.draft, slideId) : undefined;
  if (!before) return undefined;
  const text = objects.some((o) => o.type === 'text');
  // Things inserted as one group get a number of their own on this slide.
  if (objects.some((o) => o.origin?.group !== undefined)) {
    const group = freshGroup(new Set(before.objects.flatMap((o) => o.origin?.group ?? [])));
    objects = objects.map((o) =>
      o.origin?.group === undefined ? o : { ...o, origin: { ...o.origin, group } },
    );
  }
  change((p) => {
    let q = text ? updateSlide(p, slideId, (sl) => pinLyricBox(p, sl)) : p;
    for (const o of objects) {
      const at = getSlide(q, slideId);
      const placed = at && qrIntoPlace(at, o);
      q = placed ? updateSlide(q, slideId, () => placed) : addObject(q, slideId, o);
    }
    return q;
  });
  const after = getSlide(useEditor.getState().draft!, slideId);
  if (!after || after === before) return undefined;
  const st = useEditor.getState();
  if (st.slideId === slideId) selectObject(objects[objects.length - 1]!.id);
  return { stageChanged: text && stageTextChanges(before, after) };
}

/** Whether `o` can be added to slide `slideId` (`canAdd`), saying why not in a toast. */
export function mayAdd(slideId: string, o: SlideObject): boolean {
  return !refused([o], slideId);
}
