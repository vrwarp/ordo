import {
  isPictureFrame,
  type Presentation,
  type ShapeObject,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { ORDO_SRC } from '@ordo/domain/objectOrigin.ts';
import { type EditorTools018, tools018Of } from '../editorTools018.ts';

/*
 * The user's object lock (follow-up 0.17.0, docs/design/followup-0.17.0.md "Data change", items 1 and 2): Lock
 * (`lock: 'all'`) and Lock position only (`'position'`), stored on the object. Not the live lock of a presentation on
 * air (`lockedWrite.ts`), and not `locked`, the content mark on imported art (move, resize, delete and z-order only),
 * which stays separate: an object can carry both. Pure: every reader takes its switches as an injected default.
 */

/** The effective user lock of an object: Lock, Lock position only, or none (undefined). */
export type UserLock = 'all' | 'position';

/** What a `change()` may pass by a lock: the Background controls, whole-slide operations, deck-wide commands. */
export type LockExempt = 'background' | 'slide' | 'deck';

/** The guard's words (the toast), one place. */
export const LOCK_REFUSAL = 'Locked. Unlock it to change it.';

type LockFields = Pick<SlideObject, 'lock' | 'origin'>;

/**
 * The effective lock of `o`: its stored `lock`, and an imported background (`origin.role 'bg'`) with none is locked
 * (`'all'`), so decks imported before 0.17.0 are covered and no importer writes the field. `'none'` is an unlocked
 * background. With OBJECT_LOCK_ON off: none for every object (no `lock` is read).
 */
export function userLockOf(
  o: LockFields,
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): UserLock | undefined {
  if (!tools.objectLock) return undefined;
  if (o.lock === 'all' || o.lock === 'position') return o.lock;
  if (o.lock === undefined && o.origin?.role === 'bg') return 'all';
  return undefined;
}

/**
 * Whether `o` is a fixed background (item 1, BG_FIXED_ON): an imported background the canvas does not hit and no path
 * selects, changed only through the Background controls. Every role 'bg' object counts, whatever its type and
 * whatever `locked` says; with OBJECT_LOCK_ON on, only while its effective lock is `'all'` (an unlocked background,
 * `'none'`, or a position-only one behaves as an ordinary object). With BG_FIXED_ON off: never (0.16.1).
 */
export function fixedBackground(
  o: LockFields,
  tools: Pick<EditorTools018, 'bgFixed' | 'objectLock'> = tools018Of(),
): boolean {
  if (!tools.bgFixed || o.origin?.role !== 'bg') return false;
  return tools.objectLock ? userLockOf(o, tools) === 'all' : true;
}

type LockTools = Pick<EditorTools018, 'objectLock'>;
type Member = Pick<SlideObject, 'id' | 'type' | 'lock' | 'origin'>;

/**
 * An object copy as stored (item 2, "Copies", owner Q1): Copy, Paste and Duplicate of objects (not of slides) drop the
 * lock on the copy, so it can be moved off its original. An imported background's copy keeps its role and is stored
 * `'none'` (unlocked), since a role 'bg' object with no `lock` reads as locked. A copy without a lock is `o` itself.
 * With OBJECT_LOCK_ON off: `o` itself (the copy keeps whatever `lock` it holds, as in 0.16.1).
 */
export function unlockedCopy<T extends SlideObject>(o: T, tools: LockTools = tools018Of()): T {
  if (!tools.objectLock) return o;
  if (o.origin?.role === 'bg') return o.lock === 'none' ? o : { ...o, lock: 'none' };
  if (!('lock' in o)) return o;
  const { lock: _lock, ...rest } = o;
  return rest as T;
}

/**
 * The ids of `ids` a lock keeps in place (item 2, "Selection"): every user-locked object (Lock or Lock position only),
 * and every member of a group (`origin.group`) of which any member of the slide is user-locked: such a group does not
 * move or resize as a whole. Empty with OBJECT_LOCK_ON off.
 */
export function heldIds(
  objects: readonly Member[],
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): Set<string> {
  const out = new Set<string>();
  if (!tools.objectLock) return out;
  const lockedGroups = new Set<number>();
  for (const o of objects) {
    if (userLockOf(o, tools) && o.origin?.group !== undefined) lockedGroups.add(o.origin.group);
  }
  const want = new Set(ids);
  for (const o of objects) {
    if (!want.has(o.id)) continue;
    const g = o.origin?.group;
    if (userLockOf(o, tools) || (g !== undefined && lockedGroups.has(g))) out.add(o.id);
  }
  return out;
}

/**
 * What of a selection moves, resizes, aligns, distributes and is placed, and what the canvas's Transformer spans:
 * `ids` without `heldIds`, in the order given. `ids` itself with OBJECT_LOCK_ON off.
 */
export function placeableIds(
  objects: readonly Member[],
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): string[] {
  const held = heldIds(objects, ids, tools);
  return held.size ? ids.filter((id) => !held.has(id)) : [...ids];
}

/** The ids of `objects` with an effective user lock, or with Lock (`'all'`) only. */
function lockedSet(objects: readonly Member[], tools: LockTools, only?: 'all'): Set<string> {
  const out = new Set<string>();
  if (!tools.objectLock) return out;
  for (const o of objects) {
    const l = userLockOf(o, tools);
    if (l && (!only || l === only)) out.add(o.id);
  }
  return out;
}

/** What of a selection Delete (and Cut) takes: neither Lock nor Lock position only ("stays put", Q5). */
export function deletableIds(
  objects: readonly Member[],
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): string[] {
  const locked = lockedSet(objects, tools);
  return locked.size ? ids.filter((id) => !locked.has(id)) : [...ids];
}

/** What of a selection Arrange moves in the stack: not Lock (Q4); Lock position only moves. */
export function reorderableIds(
  objects: readonly Member[],
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): string[] {
  const pinned = lockedSet(objects, tools, 'all');
  return pinned.size ? ids.filter((id) => !pinned.has(id)) : [...ids];
}

/**
 * The stretches of the stack between the Lock (`'all'`) objects of `objects`: a Lock keeps its place in the stack
 * among the others (`lockGuard`), so Arrange and Group move objects within their stretch and never across a Lock.
 * `pinned`: whether `objects[i]` is a Lock. One stretch of every object (no pins) with OBJECT_LOCK_ON off.
 */
export function lockPins(objects: readonly Member[], tools: LockTools = tools018Of()): boolean[] {
  return objects.map((o) => !!tools.objectLock && userLockOf(o, tools) === 'all');
}

/** What a selection's locks refuse of the editor's object edits: content, move (and resize, align, spread), delete, z-order. */
export interface LockRefusals {
  readonly content: boolean;
  readonly move: boolean;
  readonly delete: boolean;
  readonly reorder: boolean;
}

/**
 * What the menus disable for `selected` (item 2, "The UI disables what the guard would refuse"): when every member is
 * a Lock, every edit (content, move, delete, z-order); when every member is locked (some Lock position only), move and
 * delete, as content and z-order are free under Lock position only. A mixed selection's commands act on its unlocked
 * members, so nothing is refused. Nothing with OBJECT_LOCK_ON off or for no object.
 */
export function lockRefusals(selected: readonly Member[], tools: LockTools = tools018Of()): LockRefusals {
  const locks = tools.objectLock ? selected.map((o) => userLockOf(o, tools)) : [];
  const all = locks.length > 0 && locks.every((l) => l === 'all');
  const held = locks.length > 0 && locks.every((l) => l);
  return { content: all, move: held, delete: held, reorder: all };
}

/** The one toast of a mixed selection: what of it a lock kept as it was. */
export function lockedStayed(n: number): string {
  return `${n} locked object${n === 1 ? '' : 's'} stayed`;
}

/**
 * `o` without its group number: grouping and ungrouping are not edits of a locked object (Ungroup still works). An
 * origin made only for the group (`{ src: 'ordo' }` left, as `ungroup` drops it) counts as none.
 */
function ungrouped(o: SlideObject): SlideObject {
  if (o.origin?.group === undefined) return o;
  const { group: _g, ...origin } = o.origin;
  if (origin.src === ORDO_SRC && Object.keys(origin).length === 1) {
    const { origin: _o, ...rest } = o;
    return rest as SlideObject;
  }
  return { ...o, origin } as SlideObject;
}

/** Structural equality of two JSON-like values; a key whose value is undefined counts as absent, and `skip` is ignored at the top. */
function same(a: unknown, b: unknown, skip?: string): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = (r: Record<string, unknown>) => Object.keys(r).filter((k) => k !== skip && r[k] !== undefined);
  const ka = keys(ra);
  if (ka.length !== keys(rb).length) return false;
  return ka.every((k) => same(ra[k], rb[k]));
}

const flips = (o: SlideObject): [boolean, boolean] =>
  'flipH' in o || 'flipV' in o
    ? [!!(o as { flipH?: boolean }).flipH, !!(o as { flipV?: boolean }).flipV]
    : [false, false];

/** Whether `o`'s box, rotation (in the box) and flips are as they were in `prev`. */
function samePlace(prev: SlideObject, o: SlideObject): boolean {
  const [h0, v0] = flips(prev);
  const [h1, v1] = flips(o);
  return same(prev.box, o.box) && h0 === h1 && v0 === v1;
}

/** The ids below `id` in `objects` that are also in `common`: its place in the stack among the objects kept. */
function below(objects: readonly SlideObject[], id: string, common: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const o of objects) {
    if (o.id === id) break;
    if (common.has(o.id)) out.add(o.id);
  }
  return out;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((x) => b.has(x));

function slidesById(p: Presentation): Map<string, Slide> {
  const out = new Map<string, Slide>();
  for (const sec of p.sections) for (const s of sec.slides) if (!out.has(s.id)) out.set(s.id, s);
  return out;
}

/** Whether a change of `prev` to `next` (a slide, by id; undefined when it is gone) breaks a lock of `prev`. */
function slideBreaks(
  prev: Slide,
  next: Slide | undefined,
  exempt: LockExempt | undefined,
  tools: Pick<EditorTools018, 'objectLock'>,
): boolean {
  if (prev === next) return false;
  const after = new Map<string, SlideObject>();
  for (const o of next?.objects ?? []) if (!after.has(o.id)) after.set(o.id, o);
  let common: Set<string> | undefined;
  for (const o of prev.objects) {
    const lock = userLockOf(o, tools);
    if (!lock) continue;
    // The Background controls change, replace and remove an imported background; nothing else they pass.
    if (exempt === 'background' && o.origin?.role === 'bg') continue;
    const now = after.get(o.id);
    if (!now) return true; // deleted (or its slide)
    if (lock === 'position') {
      if (!samePlace(o, now)) return true;
      continue;
    }
    // 'all': the object as it was, `lock` itself and its group number aside (locking, unlocking and Ungroup change
    // only those) ...
    if (!same(ungrouped(o), ungrouped(now), 'lock')) return true;
    // ... and in the same place in the stack among the objects there before and after (no Bring forward or Send
    // backward; objects added or removed around it do not move it).
    common ??= new Set(prev.objects.filter((x) => after.has(x.id)).map((x) => x.id));
    if (!sameSet(below(prev.objects, o.id, common), below(next?.objects ?? [], o.id, common))) return true;
  }
  return false;
}

/**
 * The change guard (item 2), the single backstop `change()` runs after `fileFormGuard`: LOCK_REFUSAL when `next`
 * changes a locked object of `prev`, else undefined. Per slide (by id; object ids repeat across slides), for every
 * object with an effective lock before the change:
 * - `'all'`: still present, deep-equal (`lock` and `origin.group` aside: Ungroup works) and in the same place in the
 *   stack among the kept objects;
 * - `'position'`: still present, with the same box (rotation included) and flips; content and z-order are free.
 *
 * The lock before the change governs, so a lock or an unlock alone (only `lock` changes) always passes, and an
 * unlock with a move in one change does not. `exempt`: `'background'` passes role 'bg' objects (the Background
 * controls), `'slide'` (whole-slide operations) and `'deck'` (deck-wide commands) pass everything. Slides added,
 * duplicated or reordered break nothing; a slide removed with a locked object needs `'slide'`. Costs one walk of
 * the changed slides; nothing with OBJECT_LOCK_ON off.
 */
export function lockGuard(
  prev: Presentation | undefined,
  next: Presentation,
  exempt?: LockExempt,
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): string | undefined {
  if (!tools.objectLock || !prev || prev === next || exempt === 'slide' || exempt === 'deck')
    return undefined;
  const after = slidesById(next);
  for (const [id, slide] of slidesById(prev)) {
    if (slideBreaks(slide, after.get(id), exempt, tools)) return LOCK_REFUSAL;
  }
  return undefined;
}

/**
 * The guard for what the repeats of a song's section take over (main's `followSongs`, #91): `next` is `prev` with
 * the singings that follow an edit showing what the edited one shows, objects and all, under the edited singing's
 * object ids (a song pasted into a deck has its own ids on every slide). Per such slide, an object of `next` whose id
 * `prev` does not have takes the id of `prev`'s object at its place, so each is checked against what stood there
 * before (`lockGuard`, the same `exempt` as the edit). That can only refuse more: a lock passes only where an object
 * deep-equal to the locked one (or, for Lock position only, in its place) stands where it stood.
 */
export function songFollowGuard(
  prev: Presentation,
  next: Presentation,
  exempt?: LockExempt,
  tools: Pick<EditorTools018, 'objectLock'> = tools018Of(),
): string | undefined {
  if (!tools.objectLock || prev === next) return undefined;
  const before = slidesById(prev);
  const aligned: Presentation = {
    ...next,
    sections: next.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((s) => {
        const was = before.get(s.id);
        if (!was || was.objects === s.objects || was.objects.length !== s.objects.length) return s;
        const had = new Set(was.objects.map((o) => o.id));
        return {
          ...s,
          objects: s.objects.map((o, i) => (had.has(o.id) ? o : { ...o, id: was.objects[i]!.id })),
        };
      }),
    })),
  };
  return lockGuard(prev, aligned, exempt, tools);
}

/** What a Lock control does to a selection: Lock, Lock position only, or Unlock. */
export type LockAction = UserLock | 'unlock';

/**
 * What Alt+Shift+L and the panel's Lock button do with the objects `ids` of `objects` (item 2, "Shortcut"): Unlock
 * when every one of them is locked (either kind), else Lock (the unlocked ones; `withLock`). Undefined for no object
 * or with OBJECT_LOCK_ON off.
 */
export function lockToggleOf(
  objects: readonly Member[],
  ids: readonly string[],
  tools: LockTools = tools018Of(),
): LockAction | undefined {
  if (!tools.objectLock) return undefined;
  const want = new Set(ids);
  const sel = objects.filter((o) => want.has(o.id));
  if (!sel.length) return undefined;
  return sel.every((o) => userLockOf(o, tools)) ? 'unlock' : 'all';
}

/**
 * `objects` with `action` applied to those of `ids` (one write, so one undo step; it changes only `lock`, which the
 * guard passes):
 * - Lock and Lock position only lock the members that have no lock; a locked one keeps its kind (a mixed selection
 *   locks its unlocked members);
 * - Unlock frees every locked member: an imported background is stored `'none'` (it would be locked again without the
 *   field), any other object loses the field.
 *
 * `objects` itself when nothing changes, and always with OBJECT_LOCK_ON off (no `lock` is written).
 */
export function withLock<T extends Member>(
  objects: readonly T[],
  ids: readonly string[],
  action: LockAction,
  tools: LockTools = tools018Of(),
): readonly T[] {
  if (!tools.objectLock) return objects;
  const want = new Set(ids);
  let changed = false;
  const out = objects.map((o) => {
    if (!want.has(o.id)) return o;
    const now = userLockOf(o, tools);
    if (action === 'unlock') {
      if (!now) return o;
      changed = true;
      if (o.origin?.role === 'bg') return { ...o, lock: 'none' as const };
      const { lock: _l, ...rest } = o;
      return rest as T;
    }
    if (now) return o;
    changed = true;
    return { ...o, lock: action };
  });
  return changed ? out : objects;
}

/**
 * Whether a picture goes into the empty picture place `o` (a layout's, design/31): not a `locked` one, nor (OBJECT_LOCK_ON)
 * a Lock, which stays as it is. Lock position only takes one, as it takes Replace: the picture keeps the place's box.
 * "Add a picture", its double-click and a dropped or inserted picture (`fillPictureFrame`) skip the others, so the
 * picture is added on its own instead of refused; the right-click "Add a picture…" is disabled on a Lock.
 */
export function fillableFrame(o: SlideObject, tools: LockTools = tools018Of()): o is ShapeObject {
  return isPictureFrame(o) && !o.locked && userLockOf(o, tools) !== 'all';
}

/**
 * The imported background pictures of a slide that are locked (role 'bg' with an effective lock), bottom first: what
 * "Unlock background" frees (item 1). A plain colour or gradient is not one: resized, it would only leave black around
 * it, and its colour is set in the Background section. Empty with OBJECT_LOCK_ON off.
 */
export function lockedBackgroundIds(objects: readonly Member[], tools: LockTools = tools018Of()): string[] {
  if (!tools.objectLock) return [];
  return objects
    .filter((o) => {
      const lock = o.origin?.role === 'bg' ? userLockOf(o, tools) : undefined;
      return !!lock && !(lock === 'all' && o.type === 'shape');
    })
    .map((o) => o.id);
}

/** A padlock badge on the canvas (item 2, "Padlock badge"): where it sits (slide px) and what a click on it frees. */
export interface LockBadge {
  /** The object it frees; for `background`, the bottom locked background. */
  readonly id: string;
  readonly lock: UserLock;
  /** The object's top-left corner as drawn (its box turned about its centre). */
  readonly x: number;
  readonly y: number;
  /** The slide's locked imported backgrounds, as one badge ("Unlock background"). */
  readonly background: boolean;
}

/**
 * The badges of a slide's user-locked objects, in z order: one per locked object at its top-left corner as drawn, and
 * one for all its locked imported backgrounds together (a full-bleed frame pair or a white rect with its picture is
 * one background); a colour alone has none, as nothing unlocks it. A fixed background (`fixedBackground`, BG_FIXED_ON) has none: it is not a hit target (item 1), so a
 * press anywhere on it, its top-left corner included, is a press on empty space (a click clears, a drag box-selects),
 * and nothing is drawn over its corner; it is unlocked through "Unlock background" in the empty-canvas menu and the
 * Background section. Empty with OBJECT_LOCK_ON off.
 */
export function lockBadges(
  objects: readonly Pick<SlideObject, 'id' | 'type' | 'lock' | 'origin' | 'box'>[],
  tools: Pick<EditorTools018, 'objectLock' | 'bgFixed'> = tools018Of(),
): LockBadge[] {
  if (!tools.objectLock) return [];
  const out: LockBadge[] = [];
  let bg = !lockedBackgroundIds(objects, tools).length;
  for (const o of objects) {
    const lock = userLockOf(o, tools);
    if (!lock || fixedBackground(o, tools)) continue;
    const background = o.origin?.role === 'bg';
    if (background && bg) continue;
    bg ||= background;
    const b = o.box;
    const t = ((b.rotation ?? 0) * Math.PI) / 180;
    const [cx, cy, hw, hh] = [b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2];
    out.push({
      id: o.id,
      lock,
      x: cx - hw * Math.cos(t) + hh * Math.sin(t),
      y: cy - hw * Math.sin(t) - hh * Math.cos(t),
      background,
    });
  }
  return out;
}
