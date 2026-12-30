import type { Presentation, Slide } from '@ordo/domain';
import { create } from 'zustand';
import { toast } from '../../state/toasts.ts';
import { change, selectSlide, useEditor } from './editorStore.ts';
import { type EditorTools018, tools018Of } from './editorTools018.ts';
import { cloneSlide, deleteSlide, moveSlide } from './ops.ts';
import { hideSlide } from './ops/slides.ts';

/*
 * Several slides picked in the slide list (Ctrl-click adds one, Shift-click takes all up to one): moved, copied,
 * duplicated, skipped and deleted together. The open slide is always one of them; opening another ends the choice.
 * Follow-up 0.17.0 item 2: these are whole-slide operations, so they pass the object lock guard (`'slide'`): a locked
 * object goes with its slide, which is no edit of it.
 */

export const useSlidePicks = create<{ ids: readonly string[]; anchor?: string }>(() => ({ ids: [] }));

const order = (p: Presentation) => p.sections.flatMap((s) => s.slides.map((x) => x.id));

/** The picked slides in the deck's order: the open one alone when no more are picked. */
export function pickedSlides(p = useEditor.getState().draft, open = useEditor.getState().slideId): string[] {
  if (!p || !open) return [];
  const { ids } = useSlidePicks.getState();
  const all = order(p);
  if (!ids.includes(open)) return all.filter((id) => id === open);
  return all.filter((id) => ids.includes(id));
}

/** What an action on slide `id` acts on: all the picked slides when it is one of them. */
export function pickedWith(id: string): string[] {
  const all = pickedSlides();
  return all.includes(id) ? all : [id];
}

/** A click or keyboard step on slide `id` in the list. */
export function pickSlide(id: string, mods: { toggle?: boolean; range?: boolean } = {}): void {
  const { draft, slideId } = useEditor.getState();
  if (!draft) return;
  const now = pickedSlides();
  if (mods.range && slideId) {
    const all = order(draft);
    const cur = useSlidePicks.getState();
    const anchor = cur.anchor && cur.ids.includes(slideId) && all.includes(cur.anchor) ? cur.anchor : slideId;
    const [a, b] = [all.indexOf(anchor), all.indexOf(id)];
    if (a >= 0 && b >= 0) {
      const ids = all.slice(Math.min(a, b), Math.max(a, b) + 1);
      useSlidePicks.setState({
        ids: ids.length > 1 ? ids : [],
        anchor: ids.length > 1 ? anchor : undefined,
      });
      if (id !== slideId) selectSlide(id);
      return;
    }
  }
  if (mods.toggle && slideId) {
    const ids = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    if (!ids.length) return;
    // The open slide left out: another of them opens.
    if (!ids.includes(slideId)) selectSlide(ids[0]);
    else if (!now.includes(id)) selectSlide(id);
    useSlidePicks.setState({ ids, anchor: useEditor.getState().slideId });
    return;
  }
  useSlidePicks.setState({ ids: [], anchor: undefined });
  selectSlide(id);
}

export function pickAllSlides(): void {
  const { draft } = useEditor.getState();
  if (draft) useSlidePicks.setState({ ids: order(draft), anchor: undefined });
}

export const KEEP_ONE_SLIDE = 'A presentation keeps at least one slide.';

/** Delete slides; where the open one was among them, the next one left opens, else the one before. */
export function deleteSlides(
  ids: readonly string[],
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): boolean {
  const { draft, slideId } = useEditor.getState();
  if (!draft || !ids.length) return false;
  const all = order(draft);
  if (ids.length >= all.length) {
    toast(KEEP_ONE_SLIDE, 'warn');
    return false;
  }
  const at = all.indexOf(ids[0]!);
  const left = all.filter((id) => !ids.includes(id));
  change((p) => ids.reduce(deleteSlide, p), { lockExempt: 'slide', tools });
  // Refused (someone else has one of them): the choice stays as it was.
  if (useEditor.getState().draft === draft) return false;
  useSlidePicks.setState({ ids: [], anchor: undefined });
  if (!slideId || ids.includes(slideId))
    selectSlide(all.slice(at).find((id) => left.includes(id)) ?? left.at(-1));
  return true;
}

/** Copies of `ids` after the last of them, each as `dress` makes it; the copies become the picked slides. */
export function duplicateSlides(ids: readonly string[], dress = (s: Slide): Slide => s): void {
  const copies: string[] = [];
  change(
    (p) => {
      copies.length = 0;
      const readings = new Map<string, string>();
      const made = p.sections
        .flatMap((s) => s.slides)
        .filter((s) => ids.includes(s.id))
        .map((s) => dress(cloneSlide(s, readings)));
      const last = ids.at(-1);
      copies.push(...made.map((s) => s.id));
      return {
        ...p,
        sections: p.sections.map((sec) => {
          const at = sec.slides.findIndex((s) => s.id === last);
          return at < 0
            ? sec
            : { ...sec, slides: [...sec.slides.slice(0, at + 1), ...made, ...sec.slides.slice(at + 1)] };
        }),
      };
    },
    { lockExempt: 'slide' },
  );
  if (!copies.length) return;
  selectSlide(copies[0]);
  useSlidePicks.setState({ ids: copies.length > 1 ? copies : [], anchor: undefined });
}

export function skipSlides(ids: readonly string[], hidden: boolean): void {
  change((p) => ids.reduce((q, id) => hideSlide(q, id, hidden), p), { lockExempt: 'slide' });
}

/** Slide `lead` moved to `index` of a section, the other `ids` with it, in the deck's order. */
export function moveSlides(
  p: Presentation,
  ids: readonly string[],
  lead: string,
  sectionId: string,
  index: number,
): Presentation {
  const q = moveSlide(p, lead, sectionId, index);
  if (ids.length < 2 || !ids.includes(lead)) return q;
  const block = p.sections.flatMap((s) => s.slides).filter((s) => ids.includes(s.id));
  return {
    ...q,
    sections: q.sections.map((sec) => {
      const at = sec.slides.findIndex((s) => s.id === lead);
      const rest = sec.slides.filter((s) => !ids.includes(s.id));
      if (at < 0) return rest.length === sec.slides.length ? sec : { ...sec, slides: rest };
      const next = sec.slides.slice(at).find((s) => !ids.includes(s.id));
      const to = next ? rest.indexOf(next) : rest.length;
      return { ...sec, slides: [...rest.slice(0, to), ...block, ...rest.slice(to)] };
    }),
  };
}
