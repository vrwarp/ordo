import { convertToSlides, convertToSong, newId } from '@ordo/domain';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { change, useEditor } from './editorStore.ts';
import { reflowSong, serviceHiddenSlides, setTranslationBox, showAllLines, splitReveal } from './ops/song.ts';

/*
 * The B4 song tools as the editor applies them (spec-b4-songs.md §3.1, §4.1, §5.1): each one `change()` on the
 * draft, so one undo step, carried by the draft journal like any edit. The Slides panel, the Slide panel, the
 * Presentation panel, the PowerPoint report and the Lyric Script call these, so the undo rule is in one place:
 * no coalesce key, so two actions, however quickly one follows the other, are two steps (a key such as 'reveal'
 * would fold a Show all lines into the Split reveal before it, or a Treat as slides into Convert to song).
 */

/**
 * Split reveal into slides on `slideId` (its lyric object, or `objectId`'s text): false, and nothing changed, when a
 * service of the library hides that slide (`serviceHiddenSlides`): its new steps would not be hidden there, so that
 * service would show them (as Re-flow keeps such a section); the operator is told why.
 */
export function splitRevealAction(slideId: string, objectId?: string): boolean {
  const q = useEditor.getState().draft;
  if (q && serviceHiddenSlides(useLibrary.getState().data.playlists, q.id).has(slideId)) {
    toast(
      'Not split: a service hides this slide, and its new steps would show there. Show it in that service first.',
      'warn',
    );
    return false;
  }
  change((d) => splitReveal(d, slideId, objectId).p);
  return true;
}

/** Show all lines on one slide. */
export function showAllLinesAction(slideId: string): void {
  change((q) => showAllLines(q, slideId));
}

/** Mark `objectId` (or, undefined, none) as the slide's translation box. */
export function translationAction(slideId: string, objectId: string | undefined): void {
  change((q) => setTranslationBox(q, slideId, objectId));
}

/** Convert to song. */
export function convertToSongAction(): void {
  change((q) => convertToSong(q, newId));
}

/** Treat a converted song as slides again. */
export function convertToSlidesAction(): void {
  change(convertToSlides);
}

/** Re-flow the song every `n` lines; the sections kept as they are (their slides have settings of their own, or a service hides one). */
export function reflowAction(n: number): number {
  let skipped = 0;
  change((q) => {
    // The sections whose slides a service hides stay as they are (their per-service hiddenSlides keep naming them).
    const r = reflowSong(q, n, { kept: serviceHiddenSlides(useLibrary.getState().data.playlists, q.id) });
    skipped = r.skipped;
    return r.p;
  });
  return skipped;
}

/** Re-flow, saying which sections it left alone. */
export function reflowNow(n: number): void {
  const skipped = reflowAction(n);
  if (!skipped) return;
  const one = skipped === 1;
  toast(
    `${skipped} section${one ? '' : 's'} kept as ${one ? 'it is' : 'they are'}: a slide in ${one ? 'it' : 'them'} has its own notes, cues, sound, or look, or is hidden in a service.`,
    'warn',
  );
}
