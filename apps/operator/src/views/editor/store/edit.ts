import { type Presentation, releaseFitHolds, type Theme } from '@ordo/domain';
import { heldBy, setAlsoChanged, touchSlide } from '../../../state/slideLocks.ts';
import { NO_PREVIEW, useEditor, withBegun } from './state.ts';
import { followSongs, makeDifferent, makeSame, repeatSlides } from '../ops/deckSongs.ts';
import { toast } from '../../../state/toasts.ts';
import { type LockExempt, lockGuard, songFollowGuard } from '../ops/userLock.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';
import { closedNow, sayClosed } from './closed.ts';
import { followLayouts } from '../ops/layouts.ts';
import { followBuilds } from '../ops/followBuilds.ts';
import { fileFormGuard } from '../fileForm.ts';
import { newSlideNote, picturesGuard } from '../ops/slides.ts';
import { picturesAsk } from '../picturesAsk.ts';
import { applyTheme } from '../ops.ts';
import { history, syncActiveToSessions } from './sessions.ts';
import { isDraftDirty } from './sent.ts';
import { closeStaleChartGrid } from './chartGrid.ts';
import { same } from '../merge.ts';
import { fixSelection, type SelectTools } from './select.ts';

/*
 * Changes of the draft, undo and redo (part of the editor's store, editorStore.ts).
 */

/** The slides `next` changes that `prev` had, by id. */
function changedSlides(prev: Presentation, next: Presentation): string[] {
  if (prev.sections === next.sections) return [];
  const was = new Map(prev.sections.flatMap((s) => s.slides).map((s) => [s.id, s]));
  const out: string[] = [];
  const kept = new Set<string>();
  for (const s of next.sections.flatMap((x) => x.slides)) {
    kept.add(s.id);
    const w = was.get(s.id);
    if (w && w !== s) out.push(s.id);
  }
  for (const id of was.keys()) if (!kept.has(id)) out.push(id);
  return out;
}

setAlsoChanged((id) => {
  const { draft } = useEditor.getState();
  return draft ? repeatSlides(draft, id) : [];
});

/** Slide locks: an edit of the open slide takes it; one of a slide someone else holds is refused. */
function locksAllow(
  prev: Presentation,
  next: Presentation,
  slideId: string | undefined,
  whole: boolean,
): boolean {
  const ids = changedSlides(prev, next);
  if (!whole) {
    const other = ids.map((id) => heldBy(id)).find(Boolean);
    if (other) {
      toast(`${other.name || 'Someone else'} is editing this slide.`, 'warn');
      return false;
    }
  }
  if (slideId && ids.includes(slideId) && !heldBy(slideId)) touchSlide(prev.id, slideId);
  return true;
}

/**
 * How a `change()` is made: `key` coalesces rapid edits (typing, nudges); `lockExempt` (follow-up 0.17.0 item 2) is
 * what the lock guard passes it by: the Background controls (`'background'`), whole-slide operations (`'slide'`) and
 * deck-wide commands (`'deck'`); `tools` the switch the guard reads (OBJECT_LOCK_ON), an injected default; `whole`
 * (Decks): a change of the whole deck its maker was warned about, applied to slides others hold too.
 */
export type ChangeOpts = {
  key?: string;
  lockExempt?: LockExempt;
  tools?: Pick<EditorTools018, 'objectLock'>;
  whole?: boolean;
};

/** What else follows an edit: the words of a shape (store/shapeWords.ts, with the canvas; a phone reshapes nothing). */
let follow: ((was: Presentation, next: Presentation) => Presentation) | undefined;
export function setFollow(fn: NonNullable<typeof follow>): void {
  follow = fn;
}

/** What an edit brings with it: `made` is `was` as the command left it, `next` what the draft becomes. */
function settled(
  was: Presentation,
  made: Presentation,
  slideId: string | undefined,
  tools: Pick<EditorTools018, 'objectLock'>,
) {
  // An edited layout takes its slides with it, those others have open too.
  const laidOut = followLayouts(was, made, tools);
  // A song's section is the same wherever the song repeats it.
  const { p: followed, synced } = followSongs(was, laidOut, slideId);
  // 0.16.0 N4: a box the edit changed loses its import mark (`fitHold`) and is fitted again (design/27 §11).
  // What moves on a slide stays with the words and objects it was on (design/36).
  const next = releaseFitHolds(was, followBuilds(was, follow ? follow(was, followed) : followed));
  return { laidOut, followed, synced, next };
}

/**
 * What Apply theme makes of a presentation that is not open (Library, Themes: "Update songs"). Undefined when the
 * editor would refuse it.
 */
export function withTheme(p: Presentation, theme: Theme): Presentation | undefined {
  const { next } = settled(p, applyTheme(p, theme), undefined, tools018Of());
  return fileFormGuard(p, next) ? undefined : next;
}

/**
 * Apply an edit to the draft and record undo. The second argument is the coalescing key (typing, nudges) or the
 * change's options (`ChangeOpts`); `whole` as `ChangeOpts.whole`.
 */
export function change(
  fn: (p: Presentation) => Presentation,
  keyOrOpts?: string | ChangeOpts,
  whole = false,
): void {
  const opts: ChangeOpts = typeof keyOrOpts === 'string' ? { key: keyOrOpts } : (keyOrOpts ?? {});
  const key = opts.key;
  const wholeDeck = whole || !!opts.whole;
  const s = useEditor.getState();
  if (!s.draft) return;
  const begun = withBegun(s.draft, s.shapeWords);
  const made = fn(begun);
  if (made === begun) return;
  // Whatever asked (a menu, a key, a drop): a deck that is only to be looked at stays as it is.
  const closed = closedNow(s.draft.id);
  if (closed) {
    sayClosed(closed);
    return;
  }
  const tools = opts.tools ?? tools018Of();
  const { laidOut, followed, synced, next } = settled(s.draft, made, s.slideId, tools);
  if (!locksAllow(s.draft, followed, s.slideId, wholeDeck || laidOut !== made)) return;
  // A slide kept as a file on the hub is not edited shape by shape: its simple copy would then differ from its file.
  const refusal = fileFormGuard(s.draft, next);
  if (refusal) {
    toast(refusal, 'warn');
    return;
  }
  const ask = picturesAsk(next.kind);
  const pictures = picturesGuard(s.draft, next, ask);
  if (pictures) {
    toast(pictures, 'warn', 8000);
    return;
  }
  // Follow-up 0.17.0 item 2 (OBJECT_LOCK_ON): a write that breaks a lock is refused the same way, the single backstop
  // behind the controls that the editor disables (ops/userLock.ts `lockGuard`). Off: nothing is read.
  // An edited layout's slides follow it and skip what a lock holds (`followLayouts`); what they take is checked as
  // the Background controls' writes are (the backdrop follows the layout's background), the edit itself as any other.
  // The repeats of a song's section take over the edit of one singing (`followSongs`) under its object ids: what each
  // takes is checked against what stood there before, with the edit's own exemption (`songFollowGuard`).
  const locked =
    followed === made
      ? lockGuard(s.draft, next, opts.lockExempt, tools)
      : (lockGuard(s.draft, made, opts.lockExempt, tools) ??
        (laidOut === made
          ? undefined
          : lockGuard(made, followed === laidOut ? next : laidOut, 'background', tools)) ??
        (followed === laidOut ? undefined : songFollowGuard(laidOut, followed, opts.lockExempt, tools)));
  if (locked) {
    toast(locked, 'warn');
    return;
  }
  const note = newSlideNote(s.draft, next, ask);
  if (note) toast(note, 'warn', 10_000);
  // A key coalesces on the open slide only: object ids repeat across slides (the steps of a split reveal share
  // them, plan §4.2 fix 3), so typing on one step and then on the next is two undo steps, not one.
  history.push(s.draft, key === undefined ? undefined : `${s.slideId ?? ''}\u0000${key}`);
  const dirty = isDraftDirty(s.base, next);
  useEditor.setState({
    draft: next,
    dirty,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    ...(s.shapeWords ? { shapeWords: undefined } : {}),
    ...NO_PREVIEW(s),
    ...(synced && !wholeDeck && (s.songEdit?.part !== synced.part || s.songEdit.alone)
      ? { songEdit: { use: synced.use, part: synced.part, before: s.draft } }
      : {}),
  });
  closeStaleChartGrid();
  syncActiveToSessions();
}

/** "Only this one": the repeats get back what they had before this edit, and this one is a section of its own. */
export function onlyThisOne(): void {
  const { songEdit: e, draft: was } = useEditor.getState();
  if (!e || e.alone) return;
  // A whole-slide write (follow-up 0.17.0 item 2): the repeats get back their slides as they were, objects and all.
  change((p) => makeDifferent(p, e.before, e.use, e.part), { lockExempt: 'slide' });
  // Refused when someone else has one of them.
  if (useEditor.getState().draft !== was) useEditor.setState({ songEdit: { ...e, alone: true } });
}

/** "Make it match again": the open slide's part shows what its section shows elsewhere. */
export function matchAgain(use: string, part: string): void {
  change((p) => makeSame(p, use, part), { lockExempt: 'slide' });
  useEditor.setState({ songEdit: undefined });
}

/** Undo and redo leave a slide someone else has as it is: what would change it is refused, and nothing moves. */
function stepBlocked(from: Presentation, to: Presentation): boolean {
  const slides = (p: Presentation) => new Map(p.sections.flatMap((s) => s.slides).map((s) => [s.id, s]));
  const [was, will] = [slides(from), slides(to)];
  // By content: a snapshot moved onto someone's save holds equal slides, not the same ones.
  const other = changedSlides(from, to)
    .filter((id) => !same(was.get(id), will.get(id)))
    .map((id) => heldBy(id))
    .find(Boolean);
  if (other) toast(`${other.name || 'Someone else'} is editing a slide this would change.`, 'warn');
  return !!other;
}

export function undo(tools: SelectTools = tools018Of()): void {
  const s = useEditor.getState();
  if (!s.draft || closedNow(s.draft.id)) return;
  const prev = history.undo(s.draft);
  if (prev && stepBlocked(s.draft, prev)) {
    history.redo(prev);
    return;
  }
  if (prev) {
    const dirty = isDraftDirty(s.base, prev);
    useEditor.setState({
      draft: prev,
      dirty,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      songEdit: undefined,
      ...NO_PREVIEW(s),
    });
  }
  fixSelection(tools);
  closeStaleChartGrid();
  syncActiveToSessions();
}

export function redo(tools: SelectTools = tools018Of()): void {
  const s = useEditor.getState();
  if (!s.draft || closedNow(s.draft.id)) return;
  const next = history.redo(s.draft);
  if (next && stepBlocked(s.draft, next)) {
    history.undo(next);
    return;
  }
  if (next) {
    const dirty = isDraftDirty(s.base, next);
    useEditor.setState({
      draft: next,
      dirty,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      songEdit: undefined,
      ...NO_PREVIEW(s),
    });
  }
  fixSelection(tools);
  closeStaleChartGrid();
  syncActiveToSessions();
}
