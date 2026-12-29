import {
  type AudioContent,
  type Cue,
  expandCues,
  type HeldSlide,
  type LiveState,
  type Presentation,
  referencedMediaIds,
  type ResolvedPlaylist,
} from '@ordo/domain';

/**
 * **Update show** (design/31 W7): a newer version of the deck taken while it is shown. What plays goes on, and the slide
 * on air stays as it is until somebody goes to a slide; everything after it is the newer version at once, so the
 * screens get it ready.
 */

/** Where each old cue is among the new ones: the same slide (or item) of the same item, a repeat by its count. */
export function follower(old: readonly Cue[], now: readonly Cue[]): (index: number) => number | undefined {
  const names = (cues: readonly Cue[]) => {
    const seen = new Map<string, number>();
    return cues.map((c) => {
      const id = `${c.itemId}|${c.entryId ?? ''}|${c.kind}|${c.slideId ?? ''}`;
      const n = seen.get(id) ?? 0;
      seen.set(id, n + 1);
      return `${id}|${n}`;
    });
  };
  const at = new Map(names(now).map((name, i) => [name, i]));
  const was = names(old);
  return (i) => {
    const name = was[i];
    return name === undefined ? undefined : at.get(name);
  };
}

/** The deck of the slide on air with that slide alone. */
function slideAlone(s: LiveState, cue: Cue): Presentation | undefined {
  if (s.held) return s.held.deck;
  const p = s.resolved?.presentations[cue.presentationId ?? ''];
  for (const section of p?.sections ?? []) {
    const slide = section.slides.find((x) => x.id === cue.slideId);
    if (p && slide) return { ...p, sections: [{ ...section, slides: [slide] }] };
  }
  return undefined;
}

const textOf = (p: Presentation | undefined, slideId: string | undefined): string | undefined => {
  const slide = p?.sections.flatMap((x) => x.slides).find((x) => x.id === slideId);
  const text = slide?.objects.flatMap((o) => (o.type === 'text' ? [o.text.trim()] : [])).join('\n');
  return text?.trim() || undefined;
};

/**
 * Where the slide on air is when another deck has taken the place of its own (design/42 step 7): the slide with the same
 * words, or else the one with the same number, so that Next goes on from there.
 */
function inOtherDeck(
  s: LiveState,
  cue: Cue,
  deck: Presentation,
  next: ResolvedPlaylist,
  fresh: readonly Cue[],
) {
  const there = fresh.filter((c) => c.itemId === cue.itemId && c.kind === 'slide');
  if (!there.length || there.some((c) => c.presentationId === cue.presentationId)) return undefined;
  const text = textOf(deck, cue.slideId);
  const same = text && there.find((c) => textOf(next.presentations[c.presentationId!], c.slideId) === text);
  if (same) return same.index;
  const first = s.cues.findIndex((c) => c.itemId === cue.itemId);
  return there[Math.min(there.length - 1, Math.max(0, s.live! - first))]!.index;
}

/** What the newer copy lacks and the slide on air, or what plays, still needs. */
function withNeeded(s: LiveState, next: ResolvedPlaylist, deck: Presentation): ResolvedPlaylist {
  const was = s.resolved!;
  const item = { id: 'held', kind: 'presentation' as const, presentationId: deck.id };
  const need = referencedMediaIds({ ...next.playlist, items: [item] }, { [deck.id]: deck });
  for (const c of [s.layers.background.content, s.layers.media.content, s.audio.content])
    if (c) need.add(c.mediaId);
  const media = { ...next.media };
  for (const id of need) if (!media[id] && was.media[id]) media[id] = was.media[id];
  const ids = new Set(next.fonts.map((f) => f.id));
  return { ...next, media, fonts: [...next.fonts, ...was.fonts.filter((f) => !ids.has(f.id))] };
}

/**
 * `s` with `next` for what is live; `armed` is the caller's to set. Undefined where there is nothing to carry: nothing
 * is on air, or its item is gone.
 */
export function carry(s: LiveState, next: ResolvedPlaylist, at: number): LiveState | undefined {
  if (s.mode !== 'live' || s.live === undefined) return undefined;
  const cue = s.cues[s.live];
  const itemIndex = next.playlist.items.findIndex((x) => x.id === cue?.itemId);
  if (!cue || itemIndex < 0) return undefined;
  if (cue.kind !== 'slide') return carryFile(s, next, s.live, at);
  const deck = slideAlone(s, cue);
  if (!deck) return undefined;

  const fresh = expandCues(next, s.held ? undefined : { resolved: s.resolved!, cues: s.cues });
  const to = follower(s.cues, fresh);
  const found = to(s.live) ?? inOtherDeck(s, cue, deck, next, fresh);
  const live = found ?? fresh.length;
  let gone: number | undefined;
  if (found === undefined) {
    gone = fresh.length;
    for (let i = s.held?.gone ?? s.live + 1; i < s.cues.length; i++) {
      const n = i === s.live ? undefined : to(i);
      if (n === undefined) continue;
      gone = n;
      break;
    }
  }
  const sound = cue.slideAudio;
  const same = found !== undefined && fresh[found]!.slideAudio;
  const cues = [...fresh];
  cues[live] = {
    ...cue,
    index: live,
    itemIndex,
    ...(gone !== undefined ? { hidden: true } : {}),
    ...(sound
      ? {
          slideAudio:
            same && (same.mediaId === sound.mediaId || (same.list && sound.list))
              ? {
                  ...sound,
                  untilCue: same.untilCue,
                  ...(same.fromCue !== undefined ? { fromCue: same.fromCue } : {}),
                }
              : { ...sound, untilCue: live, ...(sound.fromCue !== undefined ? { fromCue: live } : {}) },
        }
      : {}),
  };

  const empty = { content: null, at, seq: s.seq };
  const a = s.audio.content;
  const audio = a && movedSound(a, s.live, live, gone, cues, to);
  const m = s.layers.media.content;
  const video = m?.cueIndex === s.live ? live : m ? to(m.cueIndex) : undefined;
  const c = s.layers.slide.content;
  return {
    ...s,
    resolved: withNeeded(s, next, deck),
    cues,
    live,
    layers: {
      ...s.layers,
      slide: c ? { ...s.layers.slide, content: { ...c, cueIndex: live } } : s.layers.slide,
      media: !m
        ? s.layers.media
        : video === undefined
          ? empty
          : { ...s.layers.media, content: { ...m, cueIndex: video, keyCue: m.keyCue ?? m.cueIndex } },
    },
    audio: !a ? s.audio : audio ? { ...s.audio, content: audio } : empty,
    held: {
      deck,
      cueIndex: s.held?.cueIndex ?? s.live,
      manifestId: s.held?.manifestId ?? s.resolved!.manifestId,
      ...(gone !== undefined ? { gone } : {}),
    } satisfies HeldSlide,
  };
}

/** The same while a video, a picture, a timer or an action is the live cue: it plays on, wherever it is now. */
function carryFile(s: LiveState, next: ResolvedPlaylist, was: number, at: number): LiveState | undefined {
  const cues = expandCues(next, { resolved: s.resolved!, cues: s.cues });
  const to = follower(s.cues, cues);
  const live = to(was);
  if (live === undefined) return undefined;
  const empty = { content: null, at, seq: s.seq };
  const { slide, media } = s.layers;
  const m = media.content;
  const c = slide.content;
  const video = m ? to(m.cueIndex) : undefined;
  const shown = c ? to(c.cueIndex) : undefined;
  const a = s.audio.content;
  const audio = a && movedSound(a, was, live, undefined, cues, to);
  const files = { ...next.media };
  for (const x of [s.layers.background.content, m, a])
    if (x && !files[x.mediaId] && s.resolved!.media[x.mediaId])
      files[x.mediaId] = s.resolved!.media[x.mediaId]!;
  return {
    ...s,
    resolved: { ...next, media: files },
    cues,
    live,
    layers: {
      ...s.layers,
      slide: !c ? slide : shown === undefined ? empty : { ...slide, content: { ...c, cueIndex: shown } },
      media: !m
        ? media
        : video === undefined
          ? empty
          : { ...media, content: { ...m, cueIndex: video, keyCue: m.keyCue ?? m.cueIndex } },
    },
    audio: !a ? s.audio : audio ? { ...s.audio, content: audio } : empty,
  };
}

/** What sounds, at its slide's new place; undefined where the newer version does not have it there. */
function movedSound(
  a: AudioContent,
  was: number,
  live: number,
  gone: number | undefined,
  cues: readonly Cue[],
  to: (index: number) => number | undefined,
): AudioContent | undefined {
  // Music that a slide started goes on whatever becomes of the slide.
  const cueIndex = a.cueIndex === was ? live : (to(a.cueIndex) ?? (a.list ? live : undefined));
  if (cueIndex === undefined) return undefined;
  const moved = { ...a, cueIndex, keyCue: a.keyCue ?? a.cueIndex };
  if (!a.slideOwned) return moved;
  const own = cues[cueIndex]!.slideAudio;
  // A song goes on also when the newer version has it in another place, or not at all.
  if (!own || (a.song !== undefined ? !own.list : own.mediaId !== a.mediaId)) return undefined;
  const untilCue = Math.max(cueIndex, own.untilCue);
  const fromCue = own.fromCue;
  return soundReaches({ live, gone }, fromCue ?? cueIndex, untilCue)
    ? { ...moved, untilCue, ...(fromCue !== undefined ? { fromCue } : {}) }
    : undefined;
}

/** Whether a slide's sound, from its cue to its last, is heard on the live slide; one that is gone was between two. */
export function soundReaches(
  s: { live?: number | undefined; gone?: number | undefined },
  from: number,
  until: number,
): boolean {
  if (s.live === undefined) return false;
  if (s.gone === undefined || from === s.live) return s.live >= from && s.live <= until;
  return s.gone >= from && s.gone - 1 <= until;
}

/** The held slide let go, as somebody goes to a slide: the newer version, everywhere. */
export function letGo(s: LiveState, at: number): LiveState {
  if (!s.held || !s.resolved) return s;
  const { held, ...rest } = s;
  const cues = expandCues(s.resolved);
  const empty = { content: null, at, seq: s.seq };
  const a = s.audio.content;
  const own = a && cues[a.cueIndex]?.slideAudio;
  const kept = !a?.slideOwned || (a.song !== undefined ? !!own?.list : own?.mediaId === a.mediaId);
  return {
    ...rest,
    cues,
    ...(!kept
      ? { audio: empty }
      : a && a.cueIndex >= cues.length
        ? {
            audio: {
              ...s.audio,
              content: { ...a, cueIndex: cues.length - 1, keyCue: a.keyCue ?? a.cueIndex },
            },
          }
        : {}),
    ...(held.gone !== undefined ? { layers: { ...s.layers, slide: empty, media: empty } } : {}),
  };
}
