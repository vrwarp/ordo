import { timerTitle } from './countdown.ts';
import { buildOf, buildTimeline } from './build.ts';
import type { Cue, ResolvedMidiCue, ResolvedPlaylist } from './live.ts';
import { withSongTitleSlide } from './lyrics.ts';
import { extraText } from './m9-readers.ts';
import { decksOf } from './playlistDecks.ts';
import { readableText } from './readable.ts';
import { playingObject } from './resolve.ts';
import type {
  Arrangement,
  LoopDeck,
  Media,
  MidiPreset,
  MidiTrigger,
  OnShow,
  PlaylistItem,
  Presentation,
  Section,
  Slide,
  SlideObject,
  TextObject,
} from './schemas.ts';
import { isUnread, sameDeck } from './unreadDecks.ts';

/** Resolve a MidiTrigger against the venue's snapshotted MidiPresets. Missing presets degrade silently to undefined. */
export function resolveMidiTrigger(
  trigger: MidiTrigger | undefined,
  presets: readonly MidiPreset[] | undefined,
): ResolvedMidiCue[] | undefined {
  if (!trigger) return undefined;
  if (trigger.kind === 'cues') {
    return trigger.cues.length ? trigger.cues.map((c) => ({ ...c })) : undefined;
  }
  const preset = presets?.find((p) => p.id === trigger.presetId);
  if (!preset || preset.cues.length === 0) return undefined;
  return preset.cues.map((c) => ({ ...c, presetName: preset.name }));
}

/** The arrangement used by a playlist item: the named one, else the first, else authoring order. */
export function arrangementFor(p: Presentation, arrangementId?: string): Arrangement {
  const found = arrangementId ? p.arrangements.find((a) => a.id === arrangementId) : undefined;
  if (found) return found;
  if (p.arrangements[0] && !arrangementId) return p.arrangements[0];
  return { id: '__authoring', name: 'Authoring order', sectionIds: p.sections.map((s) => s.id) };
}

/** Sections of a presentation in arrangement order (repeats included). Unknown ids are skipped. */
export function arrangedSections(
  p: Presentation,
  arrangementId?: string,
  sectionsOverride?: readonly string[],
): Section[] {
  const sectionIds = sectionsOverride ?? arrangementFor(p, arrangementId).sectionIds;
  const byId = new Map(p.sections.map((s) => [s.id, s]));
  const out: Section[] = [];
  for (const id of sectionIds) {
    const s = byId.get(id);
    if (s) out.push(s);
  }
  return out;
}

/**
 * Flatten a resolved playlist into the operator's position space. `was`: the cues of the version this one was made from.
 * An item that is as it was, with decks nobody has read (unreadDecks.ts), keeps its cues, so they stay unread.
 */
export function expandCues(resolved: Resolved, was?: { resolved: Resolved; cues: readonly Cue[] }): Cue[] {
  const cues: Cue[] = [];
  const kept = was && unreadCues(resolved, was);
  const presets = resolved.midiPresets;
  resolved.playlist.items.forEach((item, itemIndex) => {
    // 0.16.0 SO-1: a header is a divider, never a cue (schema-level safety, whatever PLAYLIST_HEADERS_ON).
    if (item.kind === 'header') return;
    const same = kept?.get(itemIndex);
    if (same) {
      const by = cues.length - same[0]!.index;
      for (const c of same) cues.push(by ? movedCue(c, by) : c);
      return;
    }
    const itemSkipped = item.skipped === true;
    if (item.kind === 'presentation') {
      deckCues(cues, resolved, { item, itemIndex, use: item, clicks: item.clicks });
    } else if (item.kind === 'loop') {
      loopCues(cues, resolved, item, itemIndex);
    } else if (item.kind === 'media') {
      const m = resolved.media[item.mediaId];
      if (!m) return;
      const itemMusic = musicAct(item.onShow, resolved);
      const itemMidi = resolveMidiTrigger(item.midi, presets);
      cues.push({
        index: cues.length,
        itemId: item.id,
        itemIndex,
        kind: 'media',
        label: truncate(m.name ?? '', 80),
        mediaId: m.id,
        mediaKind: m.kind,
        loop: item.loop ?? m.loop,
        onEnd: item.onEnd ?? 'hold',
        audio: item.audio ?? (m.audio ? { pairId: m.audio.pairId, gainDb: m.audio.gainDb } : undefined),
        ...(videoSounds(m, item.audio?.gainDb) ? { holdsMusic: true as const } : {}),
        // A sound file is what plays then.
        ...(itemMusic && m.kind !== 'audio' ? { itemMusic } : {}),
        ...(item.showMedia ? { showMedia: true as const } : {}),
        ...(itemSkipped ? { skipped: true as const } : {}),
        ...(itemMidi?.length ? { itemMidi } : {}),
      });
    } else if (item.kind === 'timer') {
      const itemMidi = resolveMidiTrigger(item.midi, presets);
      const itemMusic = musicAct(item.onShow, resolved);
      cues.push({
        index: cues.length,
        itemId: item.id,
        itemIndex,
        kind: 'timer',
        label: truncate(item.timer.label ?? timerTitle(item.timer), 80),
        timerId: item.id,
        timer: item.timer,
        ...(item.mediaId && resolved.media[item.mediaId]?.countdown
          ? { backgroundMediaId: item.mediaId }
          : {}),
        ...(itemMusic ? { itemMusic } : {}),
        ...(itemSkipped ? { skipped: true as const } : {}),
        ...(itemMidi?.length ? { itemMidi } : {}),
      });
    } else if (item.kind === 'action') {
      cues.push({
        index: cues.length,
        itemId: item.id,
        itemIndex,
        kind: 'action',
        label: truncate(item.action, 80),
        action: item.action,
        ...(itemSkipped ? { skipped: true as const } : {}),
      });
    } else {
      const unknownKind: never = item;
      void unknownKind;
    }
  });
  carryMusic(cues, resolved);
  return cues;
}

type Resolved = Pick<ResolvedPlaylist, 'playlist' | 'presentations' | 'media' | 'midiPresets'>;
type LoopItem = Extract<PlaylistItem, { kind: 'loop' }>;

/** What a slide or an item does to the music, unless the playlist it starts is gone or has no song to play. */
function musicAct(on: OnShow | undefined, resolved: Resolved): OnShow['music'] {
  const act = on?.music;
  if (!act || 'fade' in act) return act;
  const list = resolved.playlist.music?.find((l) => l.id === act.play);
  return list?.songs.some((s) => resolved.media[s.mediaId]) ? act : undefined;
}

/** Whether a video is heard. */
const videoSounds = (m: Media | undefined, gainDb: number | undefined): boolean =>
  m?.kind === 'video' && !!m.audio && (gainDb ?? m.audio.gainDb ?? 0) > SILENT_DB;

/** The cues, by item, of the items that are as they were and whose decks nobody has read. */
function unreadCues(
  now: Resolved,
  was: { resolved: Resolved; cues: readonly Cue[] },
): Map<number, Cue[]> | undefined {
  const old = was.resolved;
  if (now.media !== old.media || now.midiPresets !== old.midiPresets) return undefined;
  if (now.playlist.music !== old.playlist.music) return undefined;
  const as = new Set<number>();
  now.playlist.items.forEach((item, i) => {
    const decks = item === old.playlist.items[i] ? decksOf(item) : [];
    const unread = (id: string) =>
      isUnread(now.presentations, id) && sameDeck(now.presentations, old.presentations, id);
    if (decks.length && decks.every((d) => unread(d.presentationId))) as.add(i);
  });
  const out = new Map<number, Cue[]>();
  if (as.size)
    for (const c of was.cues) {
      if (!as.has(c.itemIndex)) continue;
      const of = out.get(c.itemIndex);
      if (of) of.push(c);
      else out.set(c.itemIndex, [c]);
    }
  return out;
}

/** A cue `by` places further on. */
function movedCue(c: Cue, by: number): Cue {
  const a = c.slideAudio;
  return {
    ...c,
    index: c.index + by,
    ...(a
      ? {
          slideAudio: {
            ...a,
            untilCue: a.untilCue + by,
            ...(a.fromCue !== undefined ? { fromCue: a.fromCue + by } : {}),
          },
        }
      : {}),
  };
}

/** How long a video of a loop may go on past its length before the loop moves on without its report (design/37 §4). */
export const LOOP_VIDEO_GRACE_MS = 2000;
/** The same for a video whose length is not known. */
export const LOOP_VIDEO_UNKNOWN_MS = 600_000;
/** At or below this gain a video is taken as silent. */
const SILENT_DB = -60;

/** The cues of one deck: a presentation item's, or an entry's of a loop (`loop`). */
function deckCues(
  cues: Cue[],
  resolved: Resolved,
  o: {
    item: Extract<PlaylistItem, { kind: 'presentation' }> | LoopItem;
    itemIndex: number;
    use: Omit<LoopDeck, 'kind'>;
    clicks?: boolean;
    loop?: { defaultMs: number; posBase: number; music?: NonNullable<Cue['slideAudio']> };
  },
): number {
  const { item, itemIndex, use, loop } = o;
  const presets = resolved.midiPresets;
  const itemSkipped = item.skipped === true;
  const rawP = resolved.presentations[use.presentationId];
  if (!rawP) return 0;
  const p = withSongTitleSlide(rawP);
  // `kind: 'loop'` is the form from before design/37: a running service, an offline copy, a library not yet moved over.
  const loops = loop !== undefined || p.kind === 'loop';
  const defaultMs = loop?.defaultMs ?? p.loop?.defaultSlideMs;
  const itemMidi = resolveMidiTrigger(item.midi, presets);
  const itemMusic = item.kind === 'presentation' ? musicAct(item.onShow, resolved) : undefined;
  const sections = arrangedSections(p, use.arrangementId, use.sections);
  const hiddenSlideSet = use.hiddenSlides?.length ? new Set(use.hiddenSlides) : undefined;
  const slides = sections.flatMap((section, pos) =>
    section.slides.map((slide, slideIndexInSection) => ({
      section,
      arrangementPos: (loop?.posBase ?? 0) + pos,
      slide,
      slideIndexInSection,
    })),
  );
  // A song's background plays on until a cue replaces or clears it, and nothing after it in its deck may show it.
  const hasSongs = p.kind !== 'song' && slides.some((x) => x.slide.song);
  const first = cues.length;
  const until = soundEnds(
    slides.map((x) => x.slide),
    hiddenSlideSet,
  );
  slides.forEach(({ section, arrangementPos, slide, slideIndexInSection }, k) => {
    const text = firstText(slide);
    const own = slideBackground(slide, resolved.media);
    const bgId = own ?? use.backgroundMediaId ?? p.backgroundMediaId;
    // The item's Background override shows on this slide: the slide's backdrops (an imported colour
    // or gradient under its objects, `withoutBackdrops`) are not drawn over it.
    const backgroundOverride = !own && !!use.backgroundMediaId;
    const clearBackground = (slide.clearBackground && !slide.backgroundMediaId) || (hasSongs && !bgId);
    // Entering the item (by any of its cues: a hidden first slide, a click further in, Prev back into
    // it) clears the running background when this slide has none, unless the item keeps it.
    const clearOnEntry = !bgId && !use.keepBackground;
    const { slideAudio: ownSound, ...mediaCues } = slideCueMedia(
      slide,
      resolved.media,
      first + k,
      first + until(k),
    );
    let itemSlideAudio = ownSound;
    if (!itemSlideAudio && loop) itemSlideAudio = loop.music;
    else if (!itemSlideAudio && item.audioMediaId && resolved.media[item.audioMediaId]) {
      itemSlideAudio = {
        mediaId: item.audioMediaId,
        start: 'auto',
        loop: true,
        untilCue: first + slides.length - 1,
      };
    }
    // A loop with music of its own keeps to it.
    const act = musicAct(slide.onShow, resolved);
    const music = act && 'play' in act && loop?.music ? undefined : act;
    // One thing is heard at a time.
    if (music && 'play' in music) itemSlideAudio = undefined;
    const backgroundMidi = bgId ? resolveMidiTrigger(resolved.media[bgId]?.midi, presets) : undefined;
    const sectionMidi = resolveMidiTrigger(section.midi, presets);
    const slideTrigger: MidiTrigger | undefined =
      slide.midi ?? (slide.midiCues?.length ? { kind: 'cues', cues: slide.midiCues } : undefined);
    const slideMidi = resolveMidiTrigger(slideTrigger, presets);
    const hidden = slide.hidden === true || hiddenSlideSet?.has(slide.id) === true;
    cues.push({
      index: cues.length,
      itemId: item.id,
      itemIndex,
      ...(loop ? { entryId: use.id } : {}),
      kind: 'slide',
      label: truncate(text ? text.replace(/\n/g, ' / ') : `${section.label} ${slideIndexInSection + 1}`, 60),
      presentationId: p.id,
      sectionId: section.id,
      sectionLabel: section.label,
      sectionShort: section.short,
      arrangementPos,
      slideId: slide.id,
      slideIndexInSection,
      ...(slide.hotKey ? { hotKey: slide.hotKey } : {}),
      ...(section.hotKey ? { sectionHotKey: section.hotKey } : {}),
      backgroundMediaId: bgId,
      ...(backgroundOverride ? { backgroundOverride: true } : {}),
      ...(clearBackground ? { clearBackground: true } : {}),
      ...(clearOnEntry ? { clearOnEntry: true } : {}),
      transition: item.transition ?? slide.transition ?? p.transition,
      autoAdvanceMs: loops ? loopDelay(slide.durationMs, defaultMs) : undefined,
      ...(o.clicks && !loops ? slideSteps(slide) : {}),
      // On every cue of the item: the reducer starts it on whichever cue enters the item.
      ...(item.countdownTimer ? { timer: item.countdownTimer, timerId: `${item.id}-timer` } : {}),
      // A hidden PowerPoint slide or per-service hidden slide stays in the service (design/27 §9, ADR 0015):
      // sequential navigation skips its cue (`nextShownCue`), a GO with its index shows it.
      ...(hidden ? { hidden: true } : {}),
      ...(itemSkipped ? { skipped: true as const } : {}),
      ...(backgroundMidi?.length ? { backgroundMidi } : {}),
      ...(itemMidi?.length ? { itemMidi } : {}),
      ...(sectionMidi?.length ? { sectionMidi } : {}),
      ...(slideMidi?.length ? { midiCues: slideMidi } : {}),
      ...(music ? { music } : {}),
      ...(itemMusic ? { itemMusic } : {}),
      ...mediaCues,
      ...(slideVideoSounds(mediaCues, resolved.media) ? { holdsMusic: true as const } : {}),
      ...(itemSlideAudio ? { slideAudio: itemSlideAudio } : {}),
      ...(item.showMedia ? { showMedia: true as const } : {}),
    });
  });
  return sections.length;
}

/** A loop's cues: those of its entries, one after the other, all of one item (design/37 §4). */
function loopCues(cues: Cue[], resolved: Resolved, item: LoopItem, itemIndex: number): void {
  const first = cues.length;
  const songs = item.music?.songs ?? [];
  const track = resolved.media[songs[0]?.mediaId ?? item.audioMediaId ?? ''];
  const music = track
    ? {
        mediaId: track.id,
        start: 'auto' as const,
        loop: songs.length < 2,
        untilCue: first,
        fromCue: first,
        ...(songs.length > 1 ? { list: true as const } : {}),
      }
    : undefined;
  const itemMidi = resolveMidiTrigger(item.midi, resolved.midiPresets);
  let posBase = 0;
  for (const e of item.entries) {
    if (e.kind === 'presentation') {
      posBase += deckCues(cues, resolved, {
        item,
        itemIndex,
        use: e,
        loop: { defaultMs: item.defaultSlideMs, posBase, music },
      });
      continue;
    }
    const m = resolved.media[e.mediaId];
    if (!m || (m.kind !== 'video' && m.kind !== 'image')) continue;
    const video = m.kind === 'video';
    const sounds = videoSounds(m, e.audio?.gainDb);
    const length = m.durationMs && m.durationMs > 0 ? m.durationMs + LOOP_VIDEO_GRACE_MS : undefined;
    cues.push({
      index: cues.length,
      itemId: item.id,
      itemIndex,
      entryId: e.id,
      kind: 'media',
      label: truncate(m.name ?? '', 80),
      mediaId: m.id,
      mediaKind: m.kind,
      loop: false,
      onEnd: video ? 'advance' : 'hold',
      audio: e.audio ?? (m.audio ? { pairId: m.audio.pairId, gainDb: m.audio.gainDb } : undefined),
      autoAdvanceMs: video
        ? Math.round(length ?? LOOP_VIDEO_UNKNOWN_MS)
        : loopDelay(e.durationMs, item.defaultSlideMs),
      ...(item.countdownTimer ? { timer: item.countdownTimer, timerId: `${item.id}-timer` } : {}),
      ...(sounds ? { holdsMusic: true as const } : music ? { slideAudio: music } : {}),
      ...(item.showMedia ? { showMedia: true as const } : {}),
      ...(item.skipped === true ? { skipped: true as const } : {}),
      ...(itemMidi?.length ? { itemMidi } : {}),
    });
  }
  // The music is heard to the end of the loop, which is known only now.
  if (music) music.untilCue = Math.max(first, cues.length - 1);
}

/** Whether a slide's own video is heard as the slide comes up. */
function slideVideoSounds(c: Partial<Cue>, media: Resolved['media']): boolean {
  const m = c.mediaObjectId && c.mediaStart !== 'click' ? media[c.mediaId ?? ''] : undefined;
  return videoSounds(m, c.audio?.gainDb);
}

/**
 * Music that a loop carries on (`LoopItem.musicCarries`) is heard to the end of the next item that is not skipped.
 */
function carryMusic(cues: Cue[], resolved: Resolved): void {
  const { items } = resolved.playlist;
  items.forEach((item, i) => {
    if (item.kind !== 'loop' || !item.musicCarries) return;
    const own = cues.filter((c) => c.itemIndex === i);
    const next = cues.find((c) => c.itemIndex > i && !c.skipped)?.itemIndex;
    const music = own.find((c) => c.slideAudio?.fromCue !== undefined)?.slideAudio;
    if (!music || next === undefined) return;
    const until = cues.filter((c) => c.itemIndex === next).at(-1)!.index;
    for (const c of own)
      if (c.slideAudio?.fromCue !== undefined)
        cues[c.index] = { ...c, slideAudio: { ...c.slideAudio, untilCue: until } };
  });
}

/** A slide's clicks and timing for its cue, when its item plays them (design/36). */
function slideSteps(slide: Slide): Pick<Cue, 'clicks' | 'stepMs' | 'advanceMs'> {
  const out: Pick<Cue, 'clicks' | 'stepMs' | 'advanceMs'> = {};
  if (buildOf(slide).length) {
    const t = buildTimeline(slide);
    out.clicks = t.clicks;
    out.stepMs = t.stepMs;
  }
  const ms = slide.durationMs;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) out.advanceMs = ms;
  return out;
}

/**
 * The slide's own background, unless it is a PowerPoint slide's that goLive left out (a motion background
 * still transcoding or failed, design/27 §8): then the item's or the presentation's shows.
 */
function slideBackground(slide: Slide, media: ResolvedPlaylist['media']): string | undefined {
  const id = slide.backgroundMediaId;
  return id && slide.pptx && !media[id] ? undefined : id;
}

/**
 * A muted clip or sound still plays, so its transport and the stage's remaining time work as usual, at the
 * schema's gain floor, which is silent.
 */
const MUTED_DB = -100;

/**
 * A slide cue's own media (design/27 §8 "Domain"), only for media present in `media`, so the live state never
 * references media the outputs do not have:
 * - the playing object's clip (the first ImageObject with `play`, in z order), a video: mediaId,
 *   mediaKind 'video', loop, onEnd, audio, mediaObjectId, mediaStart, mediaShowWhenStopped;
 * - the slide's sound (an audio file, or a video's soundtrack): slideAudio, playing on until cue `untilCue`;
 * - a playing object whose clip turned out to be a sound (its media job found no picture: an import that took
 *   a sound for a video) is the slide's sound when the slide has none of its own, on this cue (`self`) only.
 */
function slideCueMedia(
  slide: Slide,
  media: ResolvedPlaylist['media'],
  self: number,
  untilCue: number,
): Partial<Cue> {
  const out: Partial<Cue> = {};
  const obj = playingObject(slide);
  const clip = obj ? media[obj.play.mediaId] : undefined;
  if (obj && clip?.kind === 'video') {
    const play = obj.play;
    const gainDb = play.muted ? MUTED_DB : play.gainDb;
    out.mediaId = play.mediaId;
    out.mediaKind = 'video';
    out.loop = play.loop ?? clip.loop;
    out.onEnd = play.onEnd ?? 'hold';
    if (gainDb !== undefined) out.audio = { gainDb };
    out.mediaObjectId = obj.id;
    out.mediaStart = play.start ?? 'auto';
    out.mediaShowWhenStopped = play.showWhenStopped ?? true;
  }
  const sound = slide.audio;
  const track = sound ? media[sound.mediaId] : undefined;
  if (sound && (track?.kind === 'audio' || track?.kind === 'video')) {
    const gainDb = sound.muted ? MUTED_DB : sound.gainDb;
    out.slideAudio = {
      mediaId: sound.mediaId,
      start: sound.start ?? 'auto',
      loop: !!(sound.loop ?? track.loop),
      ...(gainDb !== undefined ? { gainDb } : {}),
      untilCue,
    };
  } else if (obj && clip?.kind === 'audio') {
    const play = obj.play;
    const gainDb = play.muted ? MUTED_DB : play.gainDb;
    out.slideAudio = {
      mediaId: play.mediaId,
      start: play.start ?? 'auto',
      loop: !!(play.loop ?? clip.loop),
      ...(gainDb !== undefined ? { gainDb } : {}),
      untilCue: self,
    };
  }
  return out;
}

/**
 * For each slide of a playlist item, the position of the last slide its sound plays on: the slide reached
 * after `audio.slides` shown slides (the slide itself is the first; hidden slides do not count), else the
 * item's last slide. Without `slides`, a sound plays on its own slide only.
 */
function soundEnds(slides: Slide[], hiddenSlideSet?: ReadonlySet<string>): (k: number) => number {
  const shown: number[] = [];
  slides.forEach((s, k) => {
    if (s.hidden !== true && !hiddenSlideSet?.has(s.id)) shown.push(k);
  });
  return (k) => {
    const n = slides[k]?.audio?.slides;
    const count = typeof n === 'number' && Number.isFinite(n) ? Math.min(999, Math.floor(n)) : 1;
    if (count <= 1) return k;
    // The first shown slide after k, then count - 2 more.
    let lo = 0;
    let hi = shown.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (shown[mid]! <= k) lo = mid + 1;
      else hi = mid;
    }
    return shown[lo + count - 2] ?? slides.length - 1;
  };
}

/**
 * The text a slide is known by (cue labels, lyric-only bands, thumbnails): its lyric object, else its
 * first text box, as people read it (`readableText`: automatic numbers and bullets written as text). A
 * slide without text of its own: the text of its picture (`importedText`), else of its first table or chart
 * (M9, `extraText`).
 */
export function firstText(slide: {
  objects: { type: string; text?: string; id: string; paras?: TextObject['paras'] }[];
  lyricObjectId?: string;
  imported?: ImportedTextSource['imported'];
  pptx?: ImportedTextSource['pptx'];
}): string {
  // A slide whose text is only in a picture: the picture's own text (design/27 §11), never a neighbour's.
  if (!slide.objects.some((x) => x.type === 'text' && x.text)) {
    const t = importedText(slide);
    if (t) return t;
    for (const o of slide.objects) {
      const x = extraText(o as unknown as SlideObject);
      if (x) return x;
    }
  }
  if (slide.lyricObjectId) {
    const o = slide.objects.find((x) => x.id === slide.lyricObjectId);
    if (o && o.type === 'text' && o.text) return readableText({ text: o.text, paras: o.paras });
  }
  const t = slide.objects.find((x) => x.type === 'text');
  return t?.text ? readableText({ text: t.text, paras: t.paras }) : '';
}

/**
 * The text a slide's Bottom-Third strap shows when the operator wrote none (`bottomThirdText`): its
 * `firstText`, but never M9's table or chart text (`extraText`: tab-separated cells and chart labels read as
 * noise on the lobby's and the stream's band). A slide whose only text is in a table or a chart has no strap
 * of its own; the text of its picture (`importedText`) still is one.
 */
export function strapText(slide: Parameters<typeof firstText>[0]): string {
  if (!slide.objects.some((x) => x.type === 'text' && x.text) && !importedText(slide)) return '';
  return firstText(slide);
}

/** Auto-advance delay of a loop slide, bounded to [0.5 s, 1 h] whatever the stored values. */
export const LOOP_SLIDE_MIN_MS = 500;
export const LOOP_SLIDE_MAX_MS = 3_600_000;
function loopDelay(slideMs: number | undefined, defaultMs: number | undefined): number {
  const pick = (v: number | undefined) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
  const ms = pick(slideMs) ?? pick(defaultMs) ?? 8000;
  return Math.round(Math.max(LOOP_SLIDE_MIN_MS, Math.min(LOOP_SLIDE_MAX_MS, ms)));
}

/** Replace lone surrogates (from mis-decoded imports) with U+FFFD so labels are valid text everywhere. */
function wellFormed(s: string): string {
  return s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}

/** Shorten to `n` code units with an ellipsis, never splitting a surrogate pair. */
function truncate(raw: string, n: number): string {
  const s = wellFormed(raw);
  if (s.length <= n) return s;
  let end = n - 1;
  const c = s.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return s.slice(0, end) + '…';
}

/*
 * Hidden cues (design/27 §9) and skipped items (ADR 0015). A hidden slide keeps its cue, flagged `hidden`;
 * a skipped playlist item keeps its cues, flagged `skipped`. Sequential navigation skips both: Next, Prev,
 * the cue a GO arms, a loop's auto-advance, onEnd 'advance', Next item and Previous item. A GO with its
 * index shows it (and auto-unskips the item if it was skipped).
 */

/** Whether sequential navigation skips cue `c` because it is a hidden slide (design/27 §9, ADR 0015). */
export function isHiddenCue(c: Pick<Cue, 'hidden'> | undefined): boolean {
  return c?.hidden === true;
}

/** Whether sequential navigation skips cue `c` because its playlist item is marked skipped (ADR 0015). */
export function isSkippedCue(c: Pick<Cue, 'skipped'> | undefined): boolean {
  return c?.skipped === true;
}

/**
 * The first cue after `from` that is neither hidden nor skipped: what Next goes to and what a GO on `from`
 * arms. `from` -1 gives the first shown cue. Undefined when none follows.
 */
export function nextShownCue(cues: readonly Cue[], from: number): number | undefined {
  for (let i = Math.max(0, Math.floor(from) + 1); i < cues.length; i++)
    if (!isHiddenCue(cues[i]) && !isSkippedCue(cues[i])) return i;
  return undefined;
}

/** The last cue before `from` that is neither hidden nor skipped: what Prev goes to. Undefined when none precedes. */
export function prevShownCue(cues: readonly Cue[], from: number): number | undefined {
  for (let i = Math.min(Math.ceil(from), cues.length) - 1; i >= 0; i--)
    if (!isHiddenCue(cues[i]) && !isSkippedCue(cues[i])) return i;
  return undefined;
}

/**
 * Where a jump to a named group of cues lands (the cues of one section occurrence or one playlist item, in
 * cue order): its first cue that is not hidden; for a group whose slides are all hidden, its first cue, since
 * the operator named the group.
 */
export function entryCue<C extends Pick<Cue, 'hidden'>>(group: readonly C[]): C | undefined {
  return group.find((c) => !isHiddenCue(c)) ?? group[0];
}

/** First cue index of each playlist item. */
export function itemStarts(cues: Cue[]): number[] {
  const starts: number[] = [];
  let last = -1;
  for (const c of cues) {
    if (c.itemIndex !== last) {
      starts.push(c.index);
      last = c.itemIndex;
    }
  }
  return starts;
}

/**
 * Sections (by arrangement position) of the item containing cue `index`, with their first cue and the cue a
 * jump to the section lands on (`entry`: its first cue that is not hidden, else its first cue; `entryCue`).
 */
export function sectionsOfItem(
  cues: Cue[],
  index: number,
): { label: string; short: string; first: number; entry: number; pos: number }[] {
  const c = cues[index];
  if (!c) return [];
  const out: { label: string; short: string; first: number; entry: number; pos: number }[] = [];
  for (const x of cues) {
    if (x.itemIndex !== c.itemIndex || x.arrangementPos === undefined) continue;
    const o = out.find((o) => o.pos === x.arrangementPos);
    if (!o) {
      out.push({
        label: x.sectionLabel ?? '',
        short: x.sectionShort ?? '',
        first: x.index,
        entry: x.index,
        pos: x.arrangementPos,
      });
    } else if (isHiddenCue(cues[o.entry]) && !isHiddenCue(x)) o.entry = x.index;
  }
  return out;
}

/** What `importedText` reads of a slide: structural, so stored, clamped and resolved slides all fit. */
export type ImportedTextSource = {
  imported?: { textBoxes?: readonly { text: string }[]; textAligned?: boolean };
  pptx?: { class?: string; artText?: string };
  /** Q53, Q68: a native slide holding a picture of shapes (an object of origin role 'raster') keeps its words in `pptx.artText`. */
  objects?: readonly { type?: string; origin?: { role?: string } }[];
};

/** Longest fallback text: the schema's bound on one text. */
const MAX_IMPORTED_TEXT = 20_000;

/**
 * The text a slide shows only inside a picture (design/27 §11 "Round trip and migration"), which cue
 * labels, lyric-only bands, the stage and search fall back to when the slide has no text of its own:
 * - an imported page's text boxes, only once they are known to be that page's (`imported.textAligned`).
 *   Legacy boxes were matched by list index and hold another slide's text after a hidden slide;
 * - else the text baked into a hybrid or picture slide's PowerPoint art (`pptx.artText`).
 * Boxes are joined with newlines, bottom first, cut at 20,000 characters; '' when there is none.
 */
export function importedText(slide: ImportedTextSource): string {
  const imp = slide.imported;
  if (imp && imp.textAligned === true && Array.isArray(imp.textBoxes)) {
    let out = '';
    for (const b of imp.textBoxes) {
      const t = typeof b?.text === 'string' ? b.text.trim() : '';
      if (!t) continue;
      out = out ? `${out}\n${t}` : t;
      if (out.length >= MAX_IMPORTED_TEXT) return cutText(out, MAX_IMPORTED_TEXT);
    }
    if (out) return out;
  }
  const p = slide.pptx;
  if (
    p &&
    (p.class === 'hybrid' ||
      p.class === 'picture' ||
      (Array.isArray(slide.objects) && slide.objects.some((o) => o?.origin?.role === 'raster'))) &&
    typeof p.artText === 'string'
  )
    return cutText(p.artText.trim(), MAX_IMPORTED_TEXT);
  return '';
}

/** `s` cut to `n` code units without splitting a surrogate pair. */
function cutText(s: string, n: number): string {
  if (s.length <= n) return s;
  const c = s.charCodeAt(n - 1);
  return s.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 1 : n);
}
