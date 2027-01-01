import { nextFreeLabel, parseSectionLabel, type Presentation, type Slide, type Theme } from '@ordo/domain';
import { confirmDialog } from '../../components/Confirm.tsx';
import { blankSection, freeCode, insertSection, sectionCode } from '../../lib/arrangement.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { change, selectSlide, useEditor } from './editorStore.ts';
import {
  addSection,
  addSlide,
  deleteSection,
  duplicateSection,
  duplicateSlide,
  mergeDrops,
  mergePair,
  mergeWithNext,
  themeOf,
} from './ops.ts';
import { sectionSlide } from './ops/layouts.ts';
import { deleteSlides, KEEP_ONE_SLIDE } from './slidePicks.ts';

/*
 * What the slide list, the Lyric Script, the Speaker Notes view and the canvas's menu do with whole slides and
 * sections: each is one undo step on the draft, and the slide that is open afterwards is the same wherever it was
 * started (a new slide opens; a deleted one leaves the next slide open).
 */

const slidesOf = (p: Presentation | undefined): Slide[] => p?.sections.flatMap((s) => s.slides) ?? [];

/** `fn` applied, and the first slide it made opened; its id. */
function openMade(fn: (p: Presentation) => Presentation): string | undefined {
  const before = new Set(slidesOf(useEditor.getState().draft).map((s) => s.id));
  change(fn, { lockExempt: 'slide' });
  const made = slidesOf(useEditor.getState().draft).find((s) => !before.has(s.id));
  if (made) selectSlide(made.id);
  return made?.id;
}

/** The theme of `p` in the library as it is now. */
export function themeNow(p: Presentation): Theme {
  const { themes, settings } = useLibrary.getState().data;
  return themeOf(p, themes, settings.general);
}

/** An empty slide at the end of a section, or after `afterSlideId` in it. */
export function addSlideAction(sectionId: string, afterSlideId?: string): string | undefined {
  return openMade((p) => addSlide(p, sectionId, themeNow(p), afterSlideId));
}

export function duplicateSlideAction(slideId: string): string | undefined {
  return openMade((p) => duplicateSlide(p, slideId));
}

/** Delete a slide and open the next one of the presentation, else the one before it. The only slide stays. */
export const deleteSlideAction = (slideId: string): boolean => deleteSlides([slideId]);

/** 'Merge with next', saying what the merged slide could not keep. */
export function mergeSlidesAction(slideId: string): void {
  const p = useEditor.getState().draft;
  const pair = p && mergePair(p, slideId);
  if (!pair) return;
  const drops = mergeDrops(...pair);
  change((q) => mergeWithNext(q, slideId));
  if (drops.length)
    toast(
      `Merged. The second slide’s ${drops.join(', ')} couldn’t be kept; Undo restores the slide.`,
      'warn',
      8000,
    );
}

/** The sections one press adds, by kind of presentation. */
export const SECTION_PRESETS: Record<Presentation['kind'], readonly string[]> = {
  song: ['Verse', 'Chorus', 'Bridge', 'Tag', 'Outro', 'Instrumental', 'Blank'],
  loop: ['Welcome', 'Events', 'Giving', 'Next Steps'],
  slides: ['Intro', 'Scripture', 'Point 1', 'Conclusion'],
};

/** `label` as a new section gets it: a song's verses are numbered, and a label in use gets its next free number. */
export function freeLabel(label: string, p: Pick<Presentation, 'kind' | 'sections'>): string {
  const labels = p.sections.map((s) => s.label);
  const taken = labels.some((l) => l.toLowerCase() === label.toLowerCase());
  return taken || (p.kind === 'song' && label === 'Verse')
    ? nextFreeLabel(label.replace(/\s*\d+$/, ''), labels)
    : label;
}

/**
 * A new section named `label` (`freeLabel`) with one empty slide, opened, last in the slide list and in the default
 * arrangement. A second 'Blank' of a song is one more step of the arrangement, not a section.
 * `decks`: a deck's section begins with a slide in the deck's look, as its other new slides are.
 */
export function addSectionAction(label: string, decks = false): string | undefined {
  const p = useEditor.getState().draft;
  const t = label.trim();
  if (!p || !t) return undefined;
  const blank = p.kind === 'song' && t.toLowerCase() === 'blank' ? blankSection(p) : undefined;
  if (blank && p.arrangements.length) {
    change((q) => ({
      ...q,
      arrangements: q.arrangements.map((a, i) => (i === 0 ? insertSection(a, blank.id) : a)),
    }));
    toast('Added Blank at the end of the arrangement.', 'ok');
    return undefined;
  }
  const name = freeLabel(parseSectionLabel(t)?.label ?? t, p);
  return openMade((q) =>
    addSection(
      q,
      name,
      freeCode(sectionCode(name), q),
      themeNow(q),
      decks && q.kind !== 'song' ? sectionSlide(q) : undefined,
    ),
  );
}

export function duplicateSectionAction(sectionId: string): string | undefined {
  return openMade((p) => duplicateSection(p, sectionId));
}

/** Delete a section after asking, and open the slide after it, else the one before. The last slides stay. */
export async function deleteSectionAction(sectionId: string): Promise<void> {
  const p = useEditor.getState().draft;
  const si = p?.sections.findIndex((s) => s.id === sectionId) ?? -1;
  if (!p || si < 0) return;
  const sec = p.sections[si]!;
  const rest = p.sections.filter((s) => s.id !== sectionId);
  if (!rest.length || (sec.slides.length > 0 && !rest.some((s) => s.slides.length))) {
    toast(KEEP_ONE_SLIDE, 'warn');
    return;
  }
  const n = sec.slides.length;
  const text = [
    n ? `Delete “${sec.label}” and its ${n === 1 ? 'slide' : `${n} slides`}?` : `Delete “${sec.label}”?`,
    ...(p.kind === 'song' ? ['It is removed from every arrangement.'] : []),
  ].join(' ');
  if (!(await confirmDialog('Delete section', text, 'Delete', true))) return;
  const next =
    p.sections.slice(si + 1).flatMap((s) => s.slides)[0] ??
    p.sections
      .slice(0, si)
      .flatMap((s) => s.slides)
      .at(-1);
  const open = useEditor.getState().slideId;
  // Follow-up 0.17.0 item 2: a whole-slide operation passes the lock guard (`'slide'`); its locked objects go with it.
  change((q) => deleteSection(q, sectionId), { lockExempt: 'slide' });
  if (next && (!open || sec.slides.some((s) => s.id === open))) selectSlide(next.id);
}
