import type { Presentation, Slide } from '@ordo/domain';
import type { ContextMenuEntry } from '../../components/ContextMenu.tsx';
import { type FlatEntry, flatSlideMove } from '../../components/sortableMath.ts';
import { useLibrary } from '../../state/library.ts';
import { googleHint, googleLeftNothing } from '../../lib/googleClip.ts';
import { toast } from '../../state/toasts.ts';
import {
  addSlideLike,
  copySlideSelection,
  cutSlideSelection,
  readSystemClipboard,
  tryPasteSlidesFromClipboard,
} from './actions.ts';
import { buildSlideCardContextMenu } from './editorContextMenu.ts';
import { change } from './editorStore.ts';
import { canSplitLyrics, mergePair, moveSlide, resetSlideToTheme, splitSlide, updateSlide } from './ops.ts';
import { canSplitReveal } from './ops/song.ts';
import { mergeSlidesAction, themeNow } from './slideActions.ts';
import { deleteSlides, duplicateSlides, pickedWith, skipSlides } from './slidePicks.ts';
import { splitRevealAction } from './songActions.ts';

/** The presentation's sections, each header followed by its slides: what a slide moves through. */
export function flatSlides(p: Presentation): FlatEntry[] {
  return p.sections.flatMap((sec): FlatEntry[] => [
    { kind: 'section', id: sec.id },
    ...sec.slides.map((s) => ({ kind: 'slide', id: s.id }) as const),
  ]);
}

async function pasteAfter(slideId: string): Promise<void> {
  const sys = await readSystemClipboard();
  const readable = sys && {
    getData: (type: string) => (type === 'text/html' ? sys.html : type === 'text/plain' ? sys.plain : ''),
  };
  if (tryPasteSlidesFromClipboard(readable, slideId)) return;
  toast(
    readable && googleLeftNothing(readable)
      ? googleHint(readable, false)
      : 'No copied slide on the clipboard.',
    'warn',
  );
}

/** A slide's menu, the same in the slide list and in the Lyric Script. On one of several picked slides it acts on all. */
export function slideMenu(
  p: Presentation,
  slide: Slide,
  readOnly: boolean,
  songTools: boolean,
): ContextMenuEntry[] {
  const { id } = slide;
  const ids = pickedWith(id);
  const song = p.kind === 'song';
  const flat = flatSlides(p);
  const at = flat.findIndex((e) => e.kind === 'slide' && e.id === id);
  const move = (by: number) => {
    const to = flatSlideMove(flat, at, at + by);
    return to ? () => change((q) => moveSlide(q, id, to.sectionId, to.index)) : undefined;
  };
  return buildSlideCardContextMenu({
    slide,
    p,
    readOnly,
    count: ids.length,
    onCopy: () => {
      if (copySlideSelection(undefined, id))
        toast(ids.length > 1 ? `${ids.length} slides copied.` : 'Slide copied.', 'ok');
    },
    onCut: () => void cutSlideSelection(undefined, id),
    onPaste: () => void pasteAfter(id),
    onDuplicate: () => duplicateSlides(ids),
    onNewLike: () => addSlideLike(id),
    onToggleHidden: (hidden) => skipSlides(ids, hidden),
    onMoveUp: move(-1),
    onMoveDown: move(1),
    onSplit: song && canSplitLyrics(slide) ? () => change((q) => splitSlide(q, id)) : undefined,
    onMerge: song && mergePair(p, id) ? () => mergeSlidesAction(id) : undefined,
    onSplitReveal: songTools && canSplitReveal(slide) ? () => void splitRevealAction(id) : undefined,
    onResetToTheme: () => change((q) => updateSlide(q, id, (s) => resetSlideToTheme(s, themeNow(q)))),
    onDelete: () => void deleteSlides(ids),
  });
}
