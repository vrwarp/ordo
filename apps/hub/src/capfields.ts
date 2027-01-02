/**
 * Per-field caps on whole-document saves (design/28 §3.2 "Refused for `light`, per field"; §10 items 6 and 11).
 * A presentation or playlist save sends the whole document, so the hub compares a capped session's body with
 * the stored one, by slide id and by item id, and refuses (403 `cap` naming the field) a change to what a phone
 * may never change: a slide's sound and its auto-advance time (playback, as a plan
 * item's), its PowerPoint data and the presentation's source (a phone can never set `pptx.pending` and queue a
 * LibreOffice follow-up), the presentation's loop timing, and a plan item's show-control and playback fields.
 * Pure; O(size of the body), which the schemas already bound.
 */
import { isDeepStrictEqual } from 'node:util';
import type { Media, Playlist, PlaylistItem, Presentation, Slide } from '@ordo/domain';
import { pictureCount } from '@ordo/domain/manyPictures.ts';
import { PICTURE_COUNTS } from '@ordo/domain/prerender.ts';
import { HttpError } from './errors.ts';

export type CapField =
  | 'slide.audio'
  | 'durationMs'
  | 'pptx'
  | 'source'
  | 'loopTiming'
  | 'audioMediaId'
  | 'countdownTimer'
  | 'stageTimer'
  | 'item.trigger'
  | 'trigger'
  | 'item.timer'
  | 'item.header'
  | 'item.loop'
  | 'showMedia'
  | 'loop'
  | 'onEnd'
  | 'audio'
  | 'isBackground'
  | 'prerender';

export type FieldRefusal = { field: CapField; slideId?: string; itemId?: string };

/** What the phone shows when a save is refused for a field (the client shows the hub's message). */
export const FIELD_MESSAGES: Record<CapField, string> = {
  'slide.audio': "A phone cannot change a slide's sound.",
  durationMs: 'A phone cannot change how long a slide shows before the next one.',
  pptx: "A phone cannot change a slide's PowerPoint data.",
  source: 'A phone cannot change where a presentation was imported from.',
  loopTiming: 'A phone cannot change how long a loop shows each slide.',
  audioMediaId: "A phone cannot change an item's music.",
  countdownTimer: "A phone cannot change an item's countdown.",
  stageTimer: "A phone cannot change an item's stage timer.",
  'item.trigger': 'A phone cannot add, change, or remove a trigger.',
  trigger: 'A phone cannot change what happens when an item starts.',
  'item.timer': 'A phone cannot add, change, or remove a timer item.',
  'item.header': 'A phone cannot add, change, or remove a header.',
  'item.loop':
    'A phone cannot change what a loop plays, its times, its music, or its countdown. It can order it and hide slides.',
  showMedia: "A phone cannot change whether an item's video shows on lower thirds.",
  loop: 'A phone cannot change whether a video loops.',
  onEnd: 'A phone cannot change what happens when a video ends.',
  audio: "A phone cannot change a video's sound settings.",
  isBackground: 'A phone cannot change whether media is a background.',
  prerender: 'A phone cannot change how a detailed slide is drawn.',
};

/** The 403 `cap` for a field refusal: `{ code: 'cap', message, field, slideId? | itemId? }`. */
export function fieldRefusalError(r: FieldRefusal): HttpError {
  return new HttpError(403, 'cap', FIELD_MESSAGES[r.field], { ...r });
}

/** Equal as stored: keys whose value is undefined do not count (a stored document is JSON). */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
}

function slidesById(p: Presentation | undefined): Map<string, Slide[]> {
  const out = new Map<string, Slide[]>();
  for (const sec of p?.sections ?? [])
    for (const s of sec.slides) {
      const list = out.get(s.id);
      if (list) list.push(s);
      else out.set(s.id, [s]);
    }
  return out;
}

/** The sources a phone may give a new presentation: typed or pasted words, no file (P2's "New song from text"). */
const TYPED_SOURCES: ReadonlySet<string> = new Set(['manual', 'paste', 'songselect']);

/** A new presentation's source a capped session may set: a typed kind with nothing that names a file. */
function typedSource(src: Presentation['source']): boolean {
  if (!src) return true;
  return TYPED_SOURCES.has(src.kind) && src.fileId === undefined && !src.renderer && src.native === undefined;
}

/**
 * Why a capped save of `next` over `stored` (undefined: a new presentation) is refused, or undefined. A new
 * slide carries no sound, no auto-advance time and no PowerPoint data; a kept slide keeps them as
 * they are; the source and the loop timing stay as stored (a new
 * presentation has no loop timing, and a source only of a typed kind without a file); slides sharing an id must
 * agree.
 */
export function presentationRefusal(
  stored: Presentation | undefined,
  next: Presentation,
): FieldRefusal | undefined {
  if (stored ? !same(stored.source, next.source) : !typedSource(next.source)) return { field: 'source' };
  if (!same(stored?.loop, next.loop)) return { field: 'loopTiming' };
  const before = slidesById(stored);
  const after = slidesById(next);
  for (const [id, list] of after) {
    const old = before.get(id)?.[0];
    for (const s of list) {
      if (!same(old?.audio, s.audio)) return { field: 'slide.audio', slideId: id };
      if (!same(old?.durationMs, s.durationMs)) return { field: 'durationMs', slideId: id };
      if (!same(old?.pptx, s.pptx)) return { field: 'pptx', slideId: id };
      // A slide's pre-render record and its Draw as (design/29 §1.8): a phone can neither forge nor orphan a slide
      // file's reference, nor change how a detailed slide is drawn.
      if ((!same(old?.prerender, s.prerender) && !picturesRecord(old, s)) || !same(old?.draw, s.draw))
        return { field: 'prerender', slideId: id };
    }
  }
  return undefined;
}

/**
 * Whether the record the two differ in is the one the hub itself gives a slide past 16 pictures at a save and takes off
 * again (`planPictures`): an Undo on the phone, or words typed while a save was under way, send the slide without it.
 */
function picturesRecord(old: Slide | undefined, s: Slide): boolean {
  const plain = (r: Slide['prerender']) => !r || (!r.file && !r.uses && r.why.every((w) => w === 'count'));
  const many = (x: Slide | undefined) => !!x && pictureCount(x) > PICTURE_COUNTS.pictures;
  return plain(old?.prerender) && plain(s.prerender) && (many(old) || many(s));
}

type Item = PlaylistItem;

/**
 * What of a loop a phone leaves as it is (design/37 §5): all but its name, whether it is skipped, the order of its
 * entries, and each deck's order, hidden slides and background.
 */
function loopKept(it: Extract<Item, { kind: 'loop' }>): unknown {
  const { title: _t, skipped: _s, entries, ...rest } = it;
  const kept = entries.map((e) => {
    if (e.kind === 'media') return e;
    const { arrangementId: _a, sections: _o, hiddenSlides: _h, backgroundMediaId: _b, ...deck } = e;
    return deck;
  });
  return { ...rest, entries: kept.sort((a, b) => (a.id < b.id ? -1 : 1)) };
}

/** The fields of an item a phone may never change, by kind (owner question 4's default). */
function itemRefusal(old: Item | undefined, it: Item): FieldRefusal | undefined {
  const itemId = it.id;
  if (it.kind === 'trigger' || old?.kind === 'trigger') {
    if (!same(old, it)) return { field: 'item.trigger', itemId };
    return undefined;
  }
  if (it.kind === 'timer' || old?.kind === 'timer') {
    if (!same(old, it)) return { field: 'item.timer', itemId };
    return undefined;
  }
  // 0.16.0 SO-1: a header is added, renamed, coloured or removed on the operator only (fail closed).
  if (it.kind === 'header' || old?.kind === 'header') {
    if (!same(old, it)) return { field: 'item.header', itemId };
    return undefined;
  }
  if (it.kind === 'loop' || old?.kind === 'loop') {
    if (it.kind !== 'loop' || old?.kind !== 'loop' || !same(loopKept(old), loopKept(it)))
      return { field: 'item.loop', itemId };
    return undefined;
  }
  if (it.kind === 'presentation') {
    const o = old?.kind === 'presentation' ? old : undefined;
    if (!same(o?.audioMediaId, it.audioMediaId)) return { field: 'audioMediaId', itemId };
    if (!same(o?.countdownTimer, it.countdownTimer)) return { field: 'countdownTimer', itemId };
    if (!same(o?.stageTimer, it.stageTimer)) return { field: 'stageTimer', itemId };
    if (!same(o?.trigger, it.trigger)) return { field: 'trigger', itemId };
    if (!same(o?.showMedia, it.showMedia)) return { field: 'showMedia', itemId };
    return undefined;
  }
  const o = old?.kind === 'media' ? old : undefined;
  if (!same(o?.stageTimer, it.stageTimer)) return { field: 'stageTimer', itemId };
  if (!same(o?.trigger, it.trigger)) return { field: 'trigger', itemId };
  if (!same(o?.showMedia, it.showMedia)) return { field: 'showMedia', itemId };
  if (!same(o?.loop, it.loop)) return { field: 'loop', itemId };
  if (!same(o?.onEnd, it.onEnd)) return { field: 'onEnd', itemId };
  if (!same(o?.audio, it.audio)) return { field: 'audio', itemId };
  return undefined;
}

/**
 * Why a capped save of a playlist is refused, or undefined: per item id, a presentation item keeps its
 * `audioMediaId`, `countdownTimer`, `stageTimer` and `trigger` (a new one has none), a media item its `loop`,
 * `onEnd`, `audio` and `trigger`; trigger, timer and loop items are not added or removed, and of a loop only what `loopKept` lets change.
 */
export function playlistRefusal(stored: Playlist | undefined, next: Playlist): FieldRefusal | undefined {
  const before = new Map<string, Item>();
  for (const it of stored?.items ?? []) if (!before.has(it.id)) before.set(it.id, it);
  const ids = new Set<string>();
  for (const it of next.items) {
    ids.add(it.id);
    const r = itemRefusal(before.get(it.id), it);
    if (r) return r;
  }
  for (const [id, it] of before) {
    if (ids.has(id)) continue;
    if (it.kind === 'trigger') return { field: 'item.trigger', itemId: id };
    if (it.kind === 'timer') return { field: 'item.timer', itemId: id };
    if (it.kind === 'header') return { field: 'item.header', itemId: id };
    if (it.kind === 'loop') return { field: 'item.loop', itemId: id };
  }
  return undefined;
}

/** `PUT /media/:id` from a capped session: name and tags only; the playback fields stay as stored. */
export function mediaPatchRefusal(cur: Media, next: Media): FieldRefusal | undefined {
  if (!same(cur.loop, next.loop)) return { field: 'loop' };
  if (!same(cur.isBackground, next.isBackground)) return { field: 'isBackground' };
  if (!same(cur.audio, next.audio)) return { field: 'audio' };
  return undefined;
}
