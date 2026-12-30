import {
  editText,
  FIXED_TEXTS_MAX,
  isTitleSlideId,
  type LiveState,
  PENDING_TEXT_EDITS_MAX,
  type ResolvedPlaylist,
  STALE_PICTURES_MAX,
  withDeck,
  withoutFitHold,
} from '@ordo/domain';
import { changedCues, isStale } from './cues.ts';

/*
 * Words corrected while the service runs (part of the reducer, reduce.ts).
 */

type TextEdit = NonNullable<LiveState['pendingTextEdits']>[number];

/** Whether the slide is on the screens, or is the live cue's (which a GO shows again after a Clear slide). */
function slideOnAir(s: LiveState, presentationId: string, slideId: string): boolean {
  const on = s.layers.slide.content;
  if (on?.presentationId === presentationId && on.slideId === slideId) return true;
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  return cue?.presentationId === presentationId && cue.slideId === slideId;
}

/** The native text object a live text fix names, or undefined (no such slide or object, a title or picture slide). */
function textEditTarget(s: LiveState, e: TextEdit) {
  const pres = s.resolved?.presentations[e.presentationId];
  if (!pres || isTitleSlideId(e.slideId)) return undefined;
  for (const sec of pres.sections)
    for (const sl of sec.slides) {
      if (sl.id !== e.slideId) continue;
      if (sl.pptx?.class === 'picture') return undefined;
      const o = sl.objects.find((x) => x.id === e.objectId);
      return o?.type === 'text' ? o : undefined;
    }
  return undefined;
}

/**
 * The typo hotfix (ADR 0015). The words of a slide the congregation is reading never change under them, so a fix
 * for the slide on air (the same slide repeated later in the service, a chorus, is that slide) waits in
 * `pendingTextEdits` until the slide has left (`settleTextEdits`); any other is made at once. A newer fix of the
 * same text replaces the waiting one; past `PENDING_TEXT_EDITS_MAX` waiting fixes a new one is refused.
 */
export function applySlideEditText(s: LiveState, e: TextEdit & { k?: unknown }): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const edit: TextEdit = {
    presentationId: e.presentationId,
    slideId: e.slideId,
    objectId: e.objectId,
    text: e.text,
  };
  if (!textEditTarget(s, edit)) return s;
  const same = (x: TextEdit) =>
    x.presentationId === edit.presentationId && x.slideId === edit.slideId && x.objectId === edit.objectId;
  const others = (s.pendingTextEdits ?? []).filter((x) => !same(x));
  if (!slideOnAir(s, edit.presentationId, edit.slideId)) {
    // made now: an older fix of the same text that was still waiting is superseded
    const made = editTextNow(s, edit);
    if (others.length === (s.pendingTextEdits?.length ?? 0)) return made;
    return withPending(made, others);
  }
  if (others.length >= PENDING_TEXT_EDITS_MAX) return s;
  return withPending(s, [...others, edit]);
}

function withPending(s: LiveState, pending: TextEdit[]): LiveState {
  const out: LiveState = { ...s, pendingTextEdits: pending };
  if (!pending.length) delete out.pendingTextEdits;
  return out;
}

/**
 * `s` with every waiting text fix made whose slide is off air (`all`: every one, wherever its slide is, which is
 * what End service saves to the library). A fix that can no longer be made is dropped, never kept waiting.
 */
export function settleTextEdits(s: LiveState, all = false): LiveState {
  const pending = s.pendingTextEdits;
  if (!pending?.length) return s;
  let out = s;
  const waiting: TextEdit[] = [];
  for (const e of pending) {
    if (!all && slideOnAir(out, e.presentationId, e.slideId)) waiting.push(e);
    else out = editTextNow(out, e);
  }
  return waiting.length === pending.length ? s : withPending(out, waiting);
}

/**
 * The text of `e`'s object set to `e.text` as typing the change would (`editText`: the runs and paragraph styles
 * follow it, so a fix beside a coloured word or in a numbered list keeps both).
 */
function editTextNow(s: LiveState, e: TextEdit): LiveState {
  const { presentationId, slideId, objectId, text } = e;
  if (s.mode !== 'live' || !s.resolved) return s;
  const pres = s.resolved.presentations[presentationId];
  if (!pres || isTitleSlideId(slideId)) return s;
  let found = false;
  const sections = pres.sections.map((sec) => {
    let secChanged = false;
    const slides = sec.slides.map((sl) => {
      if (sl.id !== slideId) return sl;
      if (sl.pptx?.class === 'picture') return sl;
      const objIdx = sl.objects.findIndex((o) => o.id === objectId && o.type === 'text');
      if (objIdx < 0) return sl;
      const objects = sl.objects.map((o, idx) => {
        if (idx !== objIdx || o.type !== 'text') return o;
        const next = editText(o, text);
        if (next === o) return o;
        found = true;
        // 0.16.0 N4: an edited box loses its import mark (`fitHold`) and is fitted again (design/27 §11).
        return withoutFitHold(next);
      });
      if (!found) return sl;
      secChanged = true;
      return { ...sl, objects };
    });
    return secChanged ? { ...sec, slides } : sec;
  });
  if (!found) return s;
  // Q152: the slide's picture rows (the go-live ones, stand-bys and those baked during the service) show the words
  // the fix replaced: they go stale, so a screen draws the slide live until it is rendered again. A fix that would
  // pass the bound is refused (a stale row must never fit again).
  const stale = [...(s.stalePictures ?? [])];
  for (const r of [...(s.resolved.prerenders ?? []), ...(s.prerendered ?? [])])
    if (r.presentationId === presentationId && r.slideId === slideId && !isStale({ stalePictures: stale }, r))
      stale.push({ presentationId, slideId, key: r.key });
  if (stale.length > STALE_PICTURES_MAX) return s;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    presentations: withDeck(s.resolved.presentations, presentationId, { ...pres, sections }),
  };
  const cues = changedCues(s, nextResolved);
  const others = (s.fixedTexts ?? []).filter(
    (x) => x.presentationId !== presentationId || x.slideId !== slideId || x.objectId !== objectId,
  );
  return {
    ...s,
    resolved: nextResolved,
    cues,
    fixedTexts: [...others, { presentationId, slideId, objectId }].slice(-FIXED_TEXTS_MAX),
    ...(stale.length !== (s.stalePictures?.length ?? 0) ? { stalePictures: stale } : {}),
  };
}
