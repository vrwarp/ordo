import {
  changeDeck,
  findDeck,
  type ItemBand,
  type LiveEvent,
  type LiveState,
  manifestFiles,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { changedCues, defaultArmed, isItemActive, rearm, shownCues } from './cues.ts';

/*
 * Changes of the running service to one of its items (part of the reducer, reduce.ts).
 */

/** What the plan says of a song for the band; the screens and their cues have nothing to do with it. */
export function applyItemBand(s: LiveState, itemId: string, band: ItemBand | null): LiveState {
  const r = s.resolved;
  if (s.mode !== 'live' || !r) return s;
  const items = r.playlist.items.map((it) => {
    if (it.id !== itemId || it.kind !== 'presentation') return it;
    const { band: _b, ...rest } = it;
    return band ? { ...rest, band } : rest;
  });
  return { ...s, resolved: { ...r, playlist: { ...r.playlist, items } } };
}

/** The running service takes newer looks; the slides and their cues stay as they are. */
export function showLooks(s: LiveState, e: Extract<LiveEvent, { k: 'looks.show' }>): LiveState {
  const r = s.resolved;
  if (s.mode !== 'live' || !r) return s;
  const newer = new Map(e.looks.map((l) => [l.id, l]));
  const looks = r.looks.map((l) => newer.get(l.id) ?? l);
  looks.push(...e.looks.filter((l) => !r.looks.some((x) => x.id === l.id)));
  const media = (e.media ?? []).filter((m) => !r.media[m.id]);
  const fonts = (e.fonts ?? []).filter((f) => !r.fonts.some((x) => x.id === f.id));
  const files = new Map(r.files.map((f) => [f.hash, f]));
  for (const f of manifestFiles(media, fonts)) files.set(f.hash, f);
  return {
    ...s,
    resolved: {
      ...r,
      looks,
      ...(media.length ? { media: { ...r.media, ...Object.fromEntries(media.map((m) => [m.id, m])) } } : {}),
      ...(fonts.length ? { fonts: [...r.fonts, ...fonts] } : {}),
      ...(files.size > r.files.length ? { files: [...files.values()] } : {}),
    },
  };
}

export function applyItemSkip(s: LiveState, itemId: string, skipped: boolean): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const items = s.resolved.playlist.items;
  const itemIndex = items.findIndex((it) => it.id === itemId);
  if (itemIndex < 0) return s;
  if (skipped && isItemActive(s, itemIndex)) return s;
  const cur = items[itemIndex]!;
  // 0.16.0 SO-1: a header has no cue to skip.
  if (cur.kind === 'header') return s;
  if (Boolean(cur.skipped) === skipped) return s;
  const nextItem = skipped ? { ...cur, skipped: true } : { ...cur, skipped: undefined };
  if (!skipped) delete nextItem.skipped;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    playlist: {
      ...s.resolved.playlist,
      items: items.map((it, i) => (i === itemIndex ? nextItem : it)),
    },
  };
  const cues = changedCues(s, nextResolved);
  return { ...s, resolved: nextResolved, cues, armed: rearm(s, cues, s.live) };
}

export function applyItemArrange(s: LiveState, itemId: string, sections: string[] | null): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const items = s.resolved.playlist.items;
  // The deck of an item, or by its entry's id one of a loop (design/37).
  const found = findDeck(items, itemId);
  if (!found || !s.resolved.presentations[found.deck.presentationId]) return s;
  const itemIndex = found.index;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    playlist: {
      ...s.resolved.playlist,
      items: changeDeck(items, itemId, (d) => {
        const { sections: _s, ...rest } = d;
        return (sections === null ? rest : { ...rest, sections: [...sections] }) as typeof d;
      }),
    },
  };
  const newCues = changedCues(s, nextResolved);
  const oldCount = s.cues.filter((c) => c.itemIndex === itemIndex).length;
  const newCount = newCues.filter((c) => c.itemIndex === itemIndex).length;
  const delta = newCount - oldCount;
  // The song that is on (LIVE-3): what is up stays up, at its place in the new order, and what comes next is the new
  // order's. One that leaves out what is up is refused.
  const active = isItemActive(s, itemIndex);
  const place = (idx: number): number | undefined => {
    const cue = s.cues[idx]!;
    let best: number | undefined;
    const off = (i: number) => Math.abs((newCues[i]!.arrangementPos ?? 0) - (cue.arrangementPos ?? 0));
    newCues.forEach((c, i) => {
      if (c.itemIndex !== itemIndex || c.sectionId !== cue.sectionId || c.slideId !== cue.slideId) return;
      if (best === undefined || off(i) < off(best)) best = i;
    });
    return best;
  };
  if (active && shownCues(s).some((i) => s.cues[i]?.itemIndex === itemIndex && place(i) === undefined))
    return s;
  const remap = (idx: number): number => {
    const oldItem = s.cues[idx]?.itemIndex;
    if (active && oldItem === itemIndex) return place(idx) ?? idx;
    if (oldItem === undefined || oldItem < itemIndex) return idx;
    return idx + delta;
  };
  const live = s.live !== undefined ? remap(s.live) : undefined;
  const back = s.back && { ...s.back, cueIndex: remap(s.back.cueIndex) };
  // A picked cue of the arranged item itself has no place in the new list: the default is armed.
  const armed =
    s.armed !== undefined && s.cues[s.armed]?.itemIndex !== itemIndex
      ? rearm(s, newCues, live, remap(s.armed))
      : defaultArmed(newCues, live, back);
  const slideContent = s.layers.slide.content
    ? { ...s.layers.slide.content, cueIndex: remap(s.layers.slide.content.cueIndex) }
    : null;
  const mediaContent = s.layers.media.content
    ? { ...s.layers.media.content, cueIndex: remap(s.layers.media.content.cueIndex) }
    : null;
  const audioContent = s.audio.content
    ? {
        ...s.audio.content,
        cueIndex: remap(s.audio.content.cueIndex),
        ...(s.audio.content.untilCue !== undefined ? { untilCue: remap(s.audio.content.untilCue) } : {}),
        ...(s.audio.content.fromCue !== undefined ? { fromCue: remap(s.audio.content.fromCue) } : {}),
      }
    : null;
  return {
    ...s,
    resolved: nextResolved,
    cues: newCues,
    live,
    armed,
    layers: {
      ...s.layers,
      slide: slideContent ? { ...s.layers.slide, content: slideContent } : s.layers.slide,
      media: mediaContent ? { ...s.layers.media, content: mediaContent } : s.layers.media,
    },
    audio: audioContent ? { ...s.audio, content: audioContent } : s.audio,
  };
}

export function applyItemHideSlides(s: LiveState, itemId: string, hiddenSlides: string[]): LiveState {
  if (s.mode !== 'live' || !s.resolved) return s;
  const items = s.resolved.playlist.items;
  const itemIndex = findDeck(items, itemId)?.index;
  if (itemIndex === undefined) return s;
  // Avoid shifting slide-owned audio untilCue while that item's slide sound is playing. A loop's music lasts to the end
  // of the loop whatever is hidden.
  const a = s.audio.content;
  if (a?.slideOwned && a.fromCue === undefined && s.cues[a.cueIndex]?.itemIndex === itemIndex) return s;
  const nextResolved: ResolvedPlaylist = {
    ...s.resolved,
    playlist: {
      ...s.resolved.playlist,
      items: changeDeck(items, itemId, (d) => {
        const { hiddenSlides: _h, ...rest } = d;
        return (hiddenSlides.length ? { ...rest, hiddenSlides: [...hiddenSlides] } : rest) as typeof d;
      }),
    },
  };
  const cues = changedCues(s, nextResolved);
  return { ...s, resolved: nextResolved, cues, armed: rearm(s, cues, s.live) };
}
