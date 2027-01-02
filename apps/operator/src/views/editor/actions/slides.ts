/** Slides and the deck: find and replace, backgrounds, countdowns, similar boxes. */
import type { Presentation, Rgba } from '@ordo/domain';
import { change, selectObjects, selectSlide, useEditor } from '../editorStore.ts';
import { useLibrary } from '../../../state/library.ts';
import {
  applyStyleToSimilar,
  type BackgroundMedia,
  type BackgroundScope,
  clearSlideBackground,
  colorInPlace,
  setBackgroundFrom,
  type FindOptions,
  findReplace,
  hideSlide,
  MAX_SECTION_SLIDES,
  newSlideLike,
  replaceBackground,
  putCountdown,
  removeCountdown,
  replaceBackgroundOf,
  setSlideColor,
  useAsBackground,
  withSlide,
} from '../ops/index.ts';
import { tools018Of } from '../editorTools018.ts';
import { showObjects, showPicture } from '../../../lib/pptxImport.ts';
import { toast } from '../../../state/toasts.ts';
import type { LockTools } from './locks.ts';
import { readably } from '../ops/readableText.ts';
import { openSlide } from './target.ts';

// ---- F: the PowerPoint card ---------------------------------------------------------------------------

/**
 * 'Show the PowerPoint picture' / 'Show the objects instead' (`Slide.pptx.show`; the picture
 * must exist, `refMediaId`). The re-import and the reference pictures are hub jobs (`pptxJobs.ts`).
 */
export function setSlideShows(slideId: string, what: 'picture' | 'objects'): void {
  change((p) => withSlide(p, slideId, what === 'picture' ? showPicture : showObjects));
}

// ---- E: slide and presentation ops -------------------------------------------------------------------

/** Find and replace across the presentation; how many matches were replaced. */
export function findAndReplace(
  find: string,
  repl: string,
  opts: FindOptions = {},
  tools: LockTools = tools018Of(),
): number {
  let replaced = 0;
  change(
    (p) => {
      const r = findReplace(p, find, repl, opts, tools);
      replaced = r.replaced;
      return r.p;
    },
    { tools },
  );
  return replaced;
}

export function setSlideHidden(slideId: string, hidden: boolean): void {
  change((p) => hideSlide(p, slideId, hidden));
}

/** A change that puts a picture, video or countdown behind words: where they are then hard to read, it says so. */
function picture(fn: (p: Presentation) => Presentation, tools: LockTools): void {
  const was = useEditor.getState().draft;
  change(readably(fn), { lockExempt: 'background', tools });
  void import('./readable.ts').then((m) => m.offerReadable(was)).catch(() => undefined);
}

/** 'Replace background…' on a slide, on it alone or on every slide using the same picture. */
export function replaceBackgroundWith(
  slideId: string,
  media: BackgroundMedia,
  scope: BackgroundScope,
  tools: LockTools = tools018Of(),
): void {
  picture((p) => replaceBackground(p, slideId, media, scope), tools);
}

/** The Background section's colour, on a slide or on every one without a picture (a drag in the picker is one undo step). */
export function colorSlideBackground(
  slideId: string,
  color: Rgba,
  scope: BackgroundScope,
  tools: LockTools = tools018Of(),
): void {
  change(
    readably((p) => setSlideColor(p, slideId, color, scope)),
    {
      key: `bgcolor:${slideId}:${scope}`,
      lockExempt: 'background',
      tools,
    },
  );
}

/** A colour from the Background dialog: as the Background section's, and in place of a picture the slide has (one undo step). */
export function colorBackgroundInstead(
  slideId: string,
  color: Rgba,
  scope: BackgroundScope,
  tools: LockTools = tools018Of(),
): void {
  change(
    readably((p) => colorInPlace(p, slideId, color, scope)),
    { key: `bgcolor:${slideId}:${scope}`, lockExempt: 'background', tools },
  );
}

/** 'Same as before' or 'Same as next' for the slide's background: what it had of its own goes (one undo step). */
export function slideBackgroundFrom(
  slideId: string,
  from: 'before' | 'next',
  tools: LockTools = tools018Of(),
): void {
  change(
    readably((p) => setBackgroundFrom(p, slideId, from)),
    { lockExempt: 'background', tools },
  );
}

/** The slide's own background removed ('None', or 'Use the default' when the presentation has one). */
export function removeSlideBackground(slideId: string, tools: LockTools = tools018Of()): void {
  change(
    readably((p) => clearSlideBackground(p, slideId)),
    { lockExempt: 'background', tools },
  );
}

const mediaOf = (id: string) => useLibrary.getState().data.media.find((m) => m.id === id);

/** A drawn countdown on the slide (design/38), in one undo step. */
export function putCountdownOn(slideId: string, mediaId: string, tools: LockTools = tools018Of()): void {
  picture((p) => putCountdown(p, slideId, mediaId, (id) => !!mediaOf(id)?.countdown), tools);
}

/** The countdown off the slide again; the background from before it returns. */
export function removeCountdownFrom(slideId: string, tools: LockTools = tools018Of()): void {
  change(
    readably((p) => removeCountdown(p, slideId, (id) => !!mediaOf(id))),
    { lockExempt: 'background', tools },
  );
}

/** The Presentation panel's 'Replace on all slides…': picture `old` (or no picture) replaced everywhere. */
export function replaceDeckBackground(
  old: string | undefined,
  media: BackgroundMedia,
  tools: LockTools = tools018Of(),
): void {
  picture((p) => replaceBackgroundOf(p, old, media), tools);
}

/** 'Apply to similar boxes'; how many boxes changed. */
export function applyToSimilar(objectId: string): number {
  const slideId = openSlide();
  if (!slideId) return 0;
  let changed = 0;
  change((p) => {
    const r = applyStyleToSimilar(p, slideId, objectId);
    changed = r.changed;
    return r.p;
  });
  return changed;
}

/** 'New slide like this'; the new slide is opened. */
export function addSlideLike(slideId: string): void {
  let id: string | undefined;
  let full = false;
  change((p) => {
    const r = newSlideLike(p, slideId);
    id = r.id;
    full = !!r.full;
    return r.p;
  });
  if (id) selectSlide(id);
  else if (full)
    toast(`A section holds at most ${MAX_SECTION_SLIDES} slides: the new slide was not added.`, 'warn');
}

/** 'Use as background' for a full-slide picture of the open slide; the picture, now gone, is deselected. */
export function pictureToBackground(objectId: string, tools: LockTools = tools018Of()): void {
  const slideId = openSlide();
  if (!slideId) return;
  const before = useEditor.getState().draft;
  change((p) => useAsBackground(p, slideId, objectId), { lockExempt: 'background', tools });
  const s = useEditor.getState();
  if (s.draft !== before) selectObjects(s.objectIds.filter((id) => id !== objectId));
}
