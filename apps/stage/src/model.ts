/**
 * Pure stage-display logic (design/16): layout from the Stage look, slide text, timers, message fades and
 * frame statistics. No DOM access here so it is unit-tested in Node.
 */
import {
  type Box,
  type Cue,
  formatDuration,
  type GeneralSettings,
  importedText,
  isHiddenCue,
  isSkippedCue,
  isTitleSlideId,
  LOOK_STAGE,
  loopTitle,
  type LiveState,
  type Look,
  liveCountdown,
  type PropBox,
  readableText,
  type Rgba,
  type Slide,
  type SlideContent,
  songTitleSlide,
  type StageMessage,
  type StageNotesScale,
  type StageTimerTone,
  stageTimerView,
  stageNotesEnabled,
  type StagePreset,
  type TextObject,
  type TextStyle,
  timerRun,
  type Timer,
  scriptureOf,
} from '@ordo/domain';
import { STAGE_RTL_ON } from '@ordo/domain/serviceOrder.ts';
import type { LecternSlide } from './protocol.ts';

export type Region = { box: Box; style: TextStyle };

export type StageLayout = {
  current: Region | null;
  next: Region | null;
  clock: PropBox | null;
  countdown: PropBox | null;
  elapsed: PropBox | null;
  /** Remaining time of the live video (prd/04: the stage shows nothing of the media layer but this). */
  mediaRemaining: PropBox | null;
  messages: PropBox | null;
  /** Section label shown as a kicker above the current lyrics. */
  section: TextStyle | null;
  /**
   * The live slide's notes for the preacher (`PropsRule.notes`, design/27 §11 item 13): the look's
   * `style['notes']`, else `defaultNotes` under the next-slide band, always cut clear of the current lyrics
   * (`clearOf`). Null when the look shows no notes or not one line of them fits beside the lyrics.
   */
  notes: PropBox | null;
  /** Adaptive layout preset and scale from `PropsRule` (used when `hasCustomNotesStyle` is false). */
  stagePreset?: StagePreset;
  notesScale?: StageNotesScale;
  hasCustomNotesStyle?: boolean;
  /** Neither timer has a box of its own in the look. */
  timersOnDefaults: boolean;
  clearColor: Rgba;
  nonSong: 'text' | 'none';
};

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

function base(style: Partial<TextStyle>): TextStyle {
  return {
    fontFamily: 'Inter',
    fontWeight: 700,
    fontStyle: 'normal',
    fontSizePx: 56,
    color: WHITE,
    align: 'left',
    valign: 'middle',
    lineHeight: 1.15,
    letterSpacing: 0,
    padding: 0,
    transform: 'none',
    ...style,
  };
}

/** Defaults for prop boxes the look does not style. The top band (y < 140) holds clock and timers. */
export type PropKey = 'clock' | 'countdown' | 'elapsed' | 'mediaRemaining' | 'messages';

export function defaultPropBoxes(fontFamily: string): Record<PropKey, PropBox> {
  return {
    clock: {
      ...base({ fontFamily, fontSizePx: 84, fontWeight: 700 }),
      box: { x: 60, y: 16, w: 700, h: 110, rotation: 0 },
    },
    countdown: {
      ...base({ fontFamily, fontSizePx: 64, align: 'right', color: { r: 255, g: 214, b: 10, a: 1 } }),
      box: { x: 1060, y: 16, w: 800, h: 110, rotation: 0 },
    },
    elapsed: {
      ...base({ fontFamily, fontSizePx: 64, align: 'right', color: { r: 120, g: 220, b: 255, a: 1 } }),
      box: { x: 1060, y: 16, w: 800, h: 110, rotation: 0 },
    },
    mediaRemaining: {
      ...base({ fontFamily, fontSizePx: 56, align: 'center', color: { r: 255, g: 140, b: 120, a: 1 } }),
      box: { x: 770, y: 16, w: 280, h: 110, rotation: 0 },
    },
    messages: {
      ...base({
        fontFamily,
        fontSizePx: 64,
        align: 'center',
        color: { r: 0, g: 0, b: 0, a: 1 },
        padding: 18,
        fill: { color: { r: 255, g: 214, b: 10, a: 1 }, radius: 14 },
      }),
      box: { x: 60, y: 820, w: 1800, h: 240, rotation: 0 },
    },
  };
}

/** The logical stage the layout is in (the host scales it to the screen). */
export const STAGE_W = 1920;
export const STAGE_H = 1080;
/** Between the band above the default notes box and the box, and between the box and the stage's bottom. */
const NOTES_GAP = 12;
const NOTES_MARGIN = 16;

/** The notes' text when the look styles none: smaller than the lyrics, light, on a faint card. */
export function defaultNotesStyle(fontFamily: string): TextStyle {
  return base({
    fontFamily,
    fontSizePx: 32,
    fontWeight: 400,
    align: 'left',
    valign: 'top',
    lineHeight: 1.2,
    padding: 8,
    color: { r: 235, g: 235, b: 235, a: 1 },
    fill: { color: { r: 255, g: 255, b: 255, a: 0.1 }, radius: 10 },
  });
}

/** Height of `lines` lines of `style` with its padding (the notes box's least useful height). */
export function linesHeight(style: TextStyle, lines: number): number {
  return Math.ceil(lines * style.fontSizePx * style.lineHeight + 2 * style.padding);
}

/**
 * The notes region when the look gives no `style['notes']`: under the lower of the lyric bands (the
 * next-slide band in the stage look), as wide as it, down to the stage's bottom margin, and at least two
 * lines high (it then rises over that band's bottom; `notesRegion` keeps it off the current lyrics).
 */
export function defaultNotes(fontFamily: string, current: Box | undefined, next: Box | undefined): PropBox {
  const style = defaultNotesStyle(fontFamily);
  const above =
    current && next ? (next.y + next.h >= current.y + current.h ? next : current) : (next ?? current);
  const top = above ? above.y + above.h + NOTES_GAP : 140;
  const bottom = STAGE_H - NOTES_MARGIN;
  const y = Math.max(0, Math.min(top, bottom - linesHeight(style, 2)));
  return {
    ...style,
    box: { x: above?.x ?? 60, y, w: above?.w ?? STAGE_W - 120, h: bottom - y, rotation: 0 },
  };
}

/** Whether two boxes overlap (boxes that only touch do not). Stage boxes are not rotated. */
export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * `box` cut clear of `avoid`: itself when they do not overlap, else the largest of its parts below, above,
 * left and right of `avoid` that is at least `minW` x `minH` (null when none is).
 */
export function clearOf(box: Box, avoid: Box | undefined, minW: number, minH: number): Box | null {
  if (!avoid || !overlaps(box, avoid)) return box;
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  const parts: Box[] = [
    { ...box, y: avoid.y + avoid.h, h: bottom - (avoid.y + avoid.h) },
    { ...box, h: avoid.y - box.y },
    { ...box, w: avoid.x - box.x },
    { ...box, x: avoid.x + avoid.w, w: right - (avoid.x + avoid.w) },
  ];
  let best: Box | null = null;
  for (const p of parts) if (p.w >= minW && p.h >= minH && (!best || p.w * p.h > best.w * best.h)) best = p;
  return best;
}

/**
 * The notes region of a look (`StageLayout.notes`): its `style['notes']` or `defaultNotes`, cut clear of
 * the current lyrics so the notes never cover them; null when off or when not one line fits.
 */
export function notesRegion(look: Look, current: Region | null, next: Region | null): PropBox | null {
  const props = look.layers.props;
  if (!stageNotesEnabled(look)) return null;
  const family = current?.style.fontFamily ?? 'Inter';
  const n = props.style.notes ?? defaultNotes(family, current?.box, next?.box);
  const box = clearOf(n.box, current?.box, Math.max(1, n.fontSizePx * 4), linesHeight(n, 1));
  return box ? { ...n, box } : null;
}

/**
 * The layout while there is a stage timer: on default boxes its digits get the big row of the top right, to be read from
 * the pulpit, and a countdown the small one under it. A look with boxes of its own keeps them.
 */
export function withStageTimer(layout: StageLayout): StageLayout {
  const { elapsed, countdown } = layout;
  if (!elapsed || !layout.timersOnDefaults) return layout;
  return {
    ...layout,
    elapsed: { ...elapsed, fontSizePx: 84, box: { ...elapsed.box, y: 6, h: 92 } },
    countdown: countdown && { ...countdown, fontSizePx: 32, box: { ...countdown.box, y: 98, h: 40 } },
  };
}

/** Compute the stage layout from a look; props without a style box use the defaults above. */
export function stageLayout(look: Look | undefined): StageLayout {
  const l = look ?? LOOK_STAGE;
  const rule = l.layers.slide;
  const props = l.layers.props;
  let current: Region | null = null;
  let next: Region | null = null;
  let nonSong: 'text' | 'none' = 'text';
  if (rule.mode === 'lyricOnly') {
    current = { box: rule.band, style: rule.style };
    next = rule.nextSlide ? { box: rule.nextSlide.band, style: rule.nextSlide.style } : null;
    nonSong = rule.nonSong ?? 'text';
  } else if (rule.mode === 'authored') {
    // A non-stage look on the stage screen: still show lyrics in a sensible band.
    const s = LOOK_STAGE.layers.slide;
    if (s.mode === 'lyricOnly') {
      current = { box: s.band, style: s.style };
      next = s.nextSlide ? { box: s.nextSlide.band, style: s.nextSlide.style } : null;
    }
  }
  const family = current?.style.fontFamily ?? 'Inter';
  const d = defaultPropBoxes(family);
  const pick = (k: PropKey, on: boolean) => (on ? (props.style[k] ?? d[k]) : null);
  let countdown = pick('countdown', props.countdown);
  let elapsed = pick('elapsed', props.elapsed);
  // Both timers top right on default boxes: stack them in two half-height rows.
  if (countdown && elapsed && !props.style.countdown && !props.style.elapsed) {
    elapsed = { ...elapsed, fontSizePx: 44, box: { ...elapsed.box, y: 72, h: 60 } };
    countdown = { ...countdown, fontSizePx: 44, box: { ...countdown.box, y: 10, h: 60 } };
  }
  const section = current
    ? {
        ...current.style,
        fontSizePx: Math.round(current.style.fontSizePx * 0.5),
        fontWeight: 600,
        color: { r: 255, g: 214, b: 10, a: 1 },
        outline: undefined,
        shadow: undefined,
        fill: undefined,
      }
    : null;
  return {
    current,
    next,
    clock: pick('clock', props.clock),
    countdown,
    elapsed,
    timersOnDefaults: !props.style.countdown && !props.style.elapsed,
    // Looks saved before the flag existed follow `elapsed`.
    mediaRemaining: pick('mediaRemaining', props.mediaRemaining ?? props.elapsed),
    messages: pick('messages', props.messages),
    section: props.style.section ?? section,
    notes: notesRegion(l, current, next),
    stagePreset: props.stagePreset,
    notesScale: props.notesScale,
    hasCustomNotesStyle: Boolean(props.style.notes),
    clearColor: l.clearColor,
    nonSong,
  };
}

/** The look a stage window uses: its output's look from config, then the live playlist's looks, then default. */
export function resolveStageLook(lookId: string | undefined, ...sources: (Look[] | undefined)[]): Look {
  if (lookId) {
    for (const list of sources) {
      const hit = list?.find((x) => x.id === lookId);
      if (hit) return hit;
    }
  }
  for (const list of sources) {
    const stage = list?.find((x) => x.kind === 'stage');
    if (stage) return stage;
  }
  return LOOK_STAGE;
}

/**
 * The lyric text of a slide: its lyric object, else its first text box, as people read it (automatic
 * numbers and bullets written as text, so verse numbers show on the stage too).
 */
export function slideText(slide: Slide | undefined): string {
  return readSlideText(slide).text;
}

/**
 * 0.16.0 SO-4: the explicit right-to-left flags of the text `slideText` reads, per paragraph (its '\n' pieces are
 * `paras[i]`'s). Undefined when the switch is off, the text is not a text box's, or no paragraph is marked.
 */
export function slideRtl(slide: Slide | undefined, on: boolean = STAGE_RTL_ON): boolean[] | undefined {
  if (!on) return undefined;
  const o = readSlideText(slide).object;
  if (!o?.paras?.some((p) => p?.rtl === true)) return undefined;
  const n = readableText(o).split('\n').length;
  return Array.from({ length: n }, (_, i) => o.paras?.[i]?.rtl === true);
}

function readSlideText(slide: Slide | undefined): { text: string; object?: TextObject } {
  if (!slide) return { text: '' };
  const lyric = slide.lyricObjectId ? slide.objects.find((o) => o.id === slide.lyricObjectId) : undefined;
  if (lyric?.type === 'text' && lyric.text.trim()) return { text: readableText(lyric), object: lyric };
  for (const o of slide.objects)
    if (o.type === 'text' && o.text.trim()) return { text: readableText(o), object: o };
  const scripture = scriptureOf(slide);
  if (scripture) return { text: scripture.text };
  // A picture slide: the picture's own text, once it is known to be this slide's (design/27 §11).
  return { text: importedText(slide) };
}

function findSlide(
  s: LiveState,
  presentationId: string | undefined,
  slideId: string | undefined,
): Slide | undefined {
  if (!presentationId || !slideId) return undefined;
  const p = s.resolved?.presentations[presentationId];
  if (!p) return undefined;
  for (const sec of p.sections) for (const sl of sec.slides) if (sl.id === slideId) return sl;
  if (p.kind === 'song' && p.meta?.titleSlide && isTitleSlideId(slideId)) {
    return songTitleSlide(p);
  }
  return undefined;
}

export type StageText = {
  text: string;
  /**
   * 0.16.0 SO-4 (`STAGE_RTL_ON`): per paragraph of `text`, whether the slide marks it right-to-left
   * (`TextObject.paras[i].rtl`); absent when no paragraph is (or the switch is off).
   */
  rtl?: boolean[];
  /** Section label (song) or presentation title (non-song). */
  label?: string;
  /** Position within the section, e.g. "2/3". */
  position?: string;
};

function sectionCount(s: LiveState, cue: Cue): number {
  let n = 0;
  for (const c of s.cues)
    if (c.itemIndex === cue.itemIndex && c.arrangementPos === cue.arrangementPos && c.kind === 'slide') n++;
  return n;
}

/**
 * What the Stage says while a loop is on (prd/04, design/37): never the loop's own words. By the cue and not the deck,
 * which may be shown by hand in the same service. After the service nothing is about to start, so it says nothing. A video of the loop has no slide, so there the live cue is asked.
 */
function loopTextOf(s: LiveState, content: SlideContent | null): StageText | 'nothing' | null {
  const live = s.live === undefined || s.black ? undefined : s.cues[s.live];
  const cue = content
    ? s.cues[content.cueIndex]
    : live?.kind === 'media' && s.layers.media.content
      ? live
      : undefined;
  if (cue?.autoAdvanceMs === undefined) return null;
  const item = s.resolved?.playlist.items[cue.itemIndex];
  if (item?.kind === 'loop' && item.part === 'after') return 'nothing';
  const deck = s.resolved?.presentations[cue.presentationId ?? '']?.title;
  const label =
    item?.kind === 'loop'
      ? loopTitle(item, (e) =>
          e.kind === 'presentation'
            ? s.resolved?.presentations[e.presentationId]?.title
            : s.resolved?.media[e.mediaId]?.name,
        )
      : deck;
  return { text: 'Service starting soon', ...(label ? { label } : {}) };
}

/** What the current lyrics region shows for the displayed slide content (null: nothing). */
export function currentText(
  s: LiveState,
  content: SlideContent | null,
  layout: StageLayout,
): StageText | null {
  const loop = loopTextOf(s, content);
  if (loop) return loop === 'nothing' || layout.nonSong === 'none' ? null : loop;
  if (!content) return null;
  const cue = s.cues[content.cueIndex];
  const p = s.resolved?.presentations[content.presentationId];
  const isSong = p?.kind === 'song';
  if (!isSong && layout.nonSong === 'none') return null;
  const slide = findSlide(s, content.presentationId, content.slideId);
  let text = slideText(slide);
  const rtl = text ? slideRtl(slide) : undefined;
  if (!text && !isSong) text = p?.title ?? '';
  if (!text) return null;
  const out: StageText = rtl ? { text, rtl } : { text };
  if (isSong && cue?.sectionLabel) {
    out.label = cue.sectionLabel;
    const total = sectionCount(s, cue);
    if (total > 1 && cue.slideIndexInSection !== undefined)
      out.position = `${cue.slideIndexInSection + 1}/${total}`;
  } else if (!isSong && p?.title && p.title !== text) out.label = p.title;
  return out;
}

/**
 * The cue Next shows after the displayed one, as Next goes: the following slide cue of the same item, else the
 * first cue of the next item (`from` is the cue it follows). Hidden and skipped cues are skipped (design/27 §9).
 * When the audience Slide layer is cleared (but not blacked out), it counts from `s.live` (or gives the armed cue
 * before the first GO) so the worship band retains look-ahead during transitions.
 */
function upNext(s: LiveState, content: SlideContent | null): { cue: Cue; from?: Cue } | null {
  if (s.black) return null;
  // A video or image item on the media layer is the cue on screen: Next is what follows it, never the item itself
  // (the reducer clears the slide under it; a slide still there is from a state saved before it did).
  const m = s.layers.media.content;
  const mediaLive = s.live !== undefined && m?.cueIndex === s.live && m.objectId === undefined;
  const refIndex = mediaLive ? s.live : (content?.cueIndex ?? s.live);
  if (refIndex === undefined) {
    const first = s.mode === 'live' && s.armed !== undefined ? s.cues[s.armed] : undefined;
    return first && !isHiddenCue(first) && !isSkippedCue(first) ? { cue: first } : null;
  }
  const from = s.cues[refIndex];
  if (!from) return null;
  for (let i = refIndex + 1; i < s.cues.length; i++) {
    const cue = s.cues[i]!;
    if (isHiddenCue(cue) || isSkippedCue(cue)) continue;
    // An announcement loop stays within its own item; stage should look ahead to the next item
    if (cue.itemIndex === from.itemIndex && (from.autoAdvanceMs !== undefined || cue.kind !== 'slide'))
      continue;
    return { cue, from };
  }
  return null;
}

/** What the next region shows: the text of `upNext`'s slide, labelled with its title when another item begins. */
export function nextText(s: LiveState, content: SlideContent | null, layout: StageLayout): StageText | null {
  const up = layout.next ? upNext(s, content) : null;
  if (!up) return null;
  const { cue: c, from } = up;
  if (c.kind !== 'slide') return { text: '', label: c.label ? `Next: ${c.label}` : undefined };
  const p = c.presentationId ? s.resolved?.presentations[c.presentationId] : undefined;
  const slide = findSlide(s, c.presentationId, c.slideId);
  let text = slideText(slide);
  const rtl = text ? slideRtl(slide) : undefined;
  if (!text && p?.kind !== 'song') text = p?.title ?? '';
  const out: StageText = rtl ? { text, rtl } : { text };
  if (c.itemIndex !== from?.itemIndex) return { ...out, label: `Next: ${p?.title ?? c.label}` };
  if (c.sectionLabel && c.arrangementPos !== from.arrangementPos) out.label = c.sectionLabel;
  return out;
}

/** The most notes the stage view carries; the box cuts what does not fit (`Slide.notes` holds up to 200,000). */
export const NOTES_MAX = 4000;

/**
 * Notes as the stage shows them: line ends made '\n', spaces at line ends and runs of blank lines removed,
 * trimmed, and cut to `max` characters at a word (with '…'). Null when there is nothing to show. Only the
 * first `4 × max` characters are read, so a huge note costs the same as a long one on every view.
 */
export function cutNotes(notes: unknown, max = NOTES_MAX): string | null {
  if (typeof notes !== 'string') return null;
  const head = notes.length > max * 4 ? notes.slice(0, max * 4) : notes;
  const t = head
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u{a0}]+$/gmu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!t) return null;
  if (t.length <= max && head.length === notes.length) return t;
  let end = Math.min(max, t.length);
  // At a word when one ends in the last fifth; never inside a surrogate pair.
  const space = t.slice(0, end + 1).search(/\s\S*$/);
  if (space >= max * 0.8) end = space;
  const c = t.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return `${t.slice(0, end).trimEnd()}…`;
}

/** The notes of the displayed slide (`Slide.notes`), as `cutNotes` shows them; null when there are none. */
export function notesText(s: LiveState, content: SlideContent | null): string | null {
  if (!content) return null;
  return cutNotes(findSlide(s, content.presentationId, content.slideId)?.notes);
}

/** The speaker notes of the slide `nextText` shows, for the lectern's look-ahead. */
export function nextNotesText(s: LiveState, content: SlideContent | null): string | null {
  const c = upNext(s, content)?.cue;
  return c?.kind === 'slide' ? cutNotes(findSlide(s, c.presentationId, c.slideId)?.notes, 600) : null;
}

/**
 * The live item's slides in the order they are shown, for the lectern: a section that comes back is there again
 * under its own cue index. Hidden slides are left out, except one that is on screen now.
 */
export function buildLecternSlides(s: LiveState, content: SlideContent | null): LecternSlide[] {
  const cur = content ? s.cues[content.cueIndex] : undefined;
  if (!cur) return [];
  const out: LecternSlide[] = [];
  for (const c of s.cues) {
    if (c.itemIndex !== cur.itemIndex || c.kind !== 'slide' || !c.slideId) continue;
    if (isHiddenCue(c) && c.index !== cur.index) continue;
    const sl = findSlide(s, c.presentationId, c.slideId);
    out.push({
      slideId: c.slideId,
      cueIndex: c.index,
      number: out.length + 1,
      section: c.sectionLabel,
      text: slideText(sl),
      notes: cutNotes(sl?.notes, 12_000),
    });
  }
  return out;
}

/**
 * The paragraphs of stage text: its '\n' pieces, as `readableText` keeps them (paragraph i is
 * `TextObject.paras[i]`'s, a soft line included). The host draws each as its own block with `dir="auto"`
 * and `unicode-bidi: plaintext`, so each takes its direction from its own first strong character,
 * whatever the look's style says (design/27 §6 "Bands, stage and readable text"): a Hebrew line reads right
 * to left, its punctuation at its left end, beside an English line that reads left to right.
 */
export function stageParagraphs(text: string): string[] {
  return text.split('\n');
}

/**
 * 0.16.0 SO-4: each paragraph's `dir`: 'rtl' for one the slide marks right-to-left (`StageText.rtl`), else 'auto'
 * (an explicit `false` is not explicit RTL: auto, as 0.15.0). No flags: all 'auto'.
 */
export function paragraphDirs(text: string, rtl?: readonly boolean[]): ('auto' | 'rtl')[] {
  return stageParagraphs(text).map((_, i) => (rtl?.[i] === true ? 'rtl' : 'auto'));
}

export type TimerDisplay = {
  label: string;
  value: string;
  running: boolean;
  overdue?: boolean;
  tone?: StageTimerTone;
};

/** The countdown to service from `props.countdownTimerId`, else the drawn one on the screens (design/38). */
export function countdownDisplay(s: LiveState, now: number, timeZone: string): TimerDisplay | null {
  const id = s.props.countdownTimerId;
  const t = id ? s.timers[id] : undefined;
  const spec = t?.running && t.spec.kind !== 'elapsed' ? t.spec : undefined;
  const drawn = spec ? undefined : liveCountdown(s, timeZone);
  if (!spec && !drawn) return null;
  // A time of day is asked anew each time, so a countdown left on goes on to the next day's.
  const target =
    drawn?.targetMs ??
    timerRun(spec!, spec!.kind === 'countdownFor' ? (t!.startedAt ?? now) : now, timeZone)!.targetMs;
  const remaining = target - now;
  return {
    label: drawn ? 'Countdown' : (spec?.label ?? 'Service in'),
    value: formatDuration(Math.max(0, remaining + 999)),
    running: true,
    overdue: remaining <= 0,
  };
}

/** The speaker's timer. It takes the place of the elapsed time while there is one. */
export function stageTimerDisplay(s: LiveState, now: number): TimerDisplay | null {
  if (!s.stageTimer) return null;
  const { text, tone, running } = stageTimerView(s.stageTimer, now);
  return { label: '', value: text, running, tone };
}

/** The elapsed timer to show: the most recently started running one, else a stopped one with time on it. */
export function elapsedDisplay(s: LiveState, now: number): TimerDisplay | null {
  let best: Timer | undefined;
  for (const t of Object.values(s.timers)) {
    if (t.spec.kind !== 'elapsed') continue;
    if (t.running && t.startedAt !== undefined) {
      if (!best?.running || (best.startedAt ?? 0) < t.startedAt) best = t;
    } else if (!best && (t.elapsedMs ?? 0) > 0) best = t;
  }
  if (!best) return null;
  const ms = best.running ? now - (best.startedAt ?? now) : (best.elapsedMs ?? 0);
  return { label: best.spec.label ?? 'Elapsed', value: formatDuration(ms), running: best.running };
}

/**
 * Remaining time of the live video on the media layer, from the reducer's transport state and the media's
 * duration. Null when nothing is playing, the layer holds an image, or the duration is unknown (a video
 * still transcoding). Looping videos count down each pass.
 */
export function mediaRemainingDisplay(s: LiveState, now: number): TimerDisplay | null {
  const m = s.layers.media.content;
  if (!m || m.mediaKind !== 'video') return null;
  const media = s.resolved?.media[m.mediaId];
  const duration = media?.durationMs;
  if (!duration || !Number.isFinite(duration) || duration <= 0) return null;
  let position = m.state === 'playing' ? now - m.startedAt : m.positionMs;
  if (!Number.isFinite(position) || position < 0) position = 0;
  if (m.loop && position >= duration) position %= duration;
  const remaining = Math.max(0, duration - position);
  return {
    label: media?.name ?? 'Video',
    // Round up so the last second reads 00:01, not 00:00 while frames still play.
    value: formatDuration(Math.ceil(remaining / 1000) * 1000),
    running: m.state === 'playing',
    overdue: m.state === 'ended' || (remaining <= 0 && !m.loop),
  };
}

/** Messages to show now, newest first, without expired ones. */
export function activeMessages(messages: StageMessage[], now: number): StageMessage[] {
  return messages.filter((m) => m.expiresAt === undefined || m.expiresAt > now);
}

/** Next time (hub ms) a message expires, for scheduling a re-render. */
export function nextExpiry(messages: StageMessage[], now: number): number | undefined {
  let t: number | undefined;
  for (const m of messages)
    if (m.expiresAt !== undefined && m.expiresAt > now && (t === undefined || m.expiresAt < t))
      t = m.expiresAt;
  return t;
}

export const MESSAGE_FADE_MS = 1000;

export type ShownMessage = { id: string; text: string; phase: 'in' | 'out'; since: number };

/**
 * Reconcile displayed messages with the active list: new ones fade in (newest first), removed ones fade
 * out for 1 s and are then dropped. Order follows the active list; leaving messages keep their slot.
 */
export function reconcileMessages(
  shown: ShownMessage[],
  active: Pick<StageMessage, 'id' | 'text'>[],
  now: number,
): ShownMessage[] {
  const activeIds = new Set(active.map((m) => m.id));
  const byId = new Map(shown.map((m) => [m.id, m]));
  const out: ShownMessage[] = [];
  for (const m of active) {
    const prev = byId.get(m.id);
    if (prev && prev.phase === 'in') out.push(prev.text === m.text ? prev : { ...prev, text: m.text });
    else out.push({ id: m.id, text: m.text, phase: 'in', since: now });
  }
  // Keep leaving messages at their previous position.
  shown.forEach((m, i) => {
    if (activeIds.has(m.id)) return;
    const leaving: ShownMessage = m.phase === 'out' ? m : { ...m, phase: 'out', since: now };
    if (now - leaving.since >= MESSAGE_FADE_MS) return;
    out.splice(Math.min(i, out.length), 0, leaving);
  });
  return out;
}

/** Delay before flipping to content scheduled at hub time `at`; 0 when due. */
export function flipDelay(at: number, now: number): number {
  return Math.max(0, at - now);
}

/**
 * Frame statistics from rAF timestamps: presented frames, missed vsyncs (a gap of n intervals counts n-1
 * misses, gaps over 1 s are ignored as the page was hidden) and fps over the last second.
 */
export class FrameStats {
  presented = 0;
  missed = 0;
  private last = 0;
  private interval = 1000 / 60;
  private window: number[] = [];

  frame(t: number): void {
    this.presented++;
    if (this.last > 0) {
      const dt = t - this.last;
      if (dt > 0 && dt < 1000) {
        // Track the display's frame interval (fast down, slow up) so 30/50/120 Hz screens work.
        this.interval =
          dt < this.interval ? this.interval * 0.8 + dt * 0.2 : this.interval * 0.995 + dt * 0.005;
        const n = Math.round(dt / this.interval);
        if (n > 1) this.missed += n - 1;
      }
    }
    this.last = t;
    this.window.push(t);
    while (this.window.length > 0 && t - this.window[0]! > 1000) this.window.shift();
  }

  get fps(): number {
    return this.window.length;
  }

  get frameMs(): number {
    return this.interval;
  }
}

export type ClockSettings = Pick<GeneralSettings, 'timeZone' | 'clock24h'>;

/** CSS for a text style at 1 logical px = 1 CSS px (the stage scales the 1920x1080 canvas). */
export function textCss(style: TextStyle): Record<string, string | number> {
  const c = style.color;
  const css: Record<string, string | number> = {
    fontFamily: `"${style.fontFamily}", Inter, system-ui, sans-serif`,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    fontSize: `${style.fontSizePx}px`,
    textTransform: style.transform === 'uppercase' ? 'uppercase' : 'none',
    color: `rgba(${c.r},${c.g},${c.b},${c.a})`,
    textAlign: style.align,
    lineHeight: style.lineHeight,
    letterSpacing: `${style.letterSpacing}px`,
    padding: `${style.padding}px`,
    justifyContent: style.valign === 'top' ? 'flex-start' : style.valign === 'bottom' ? 'flex-end' : 'center',
  };
  if (style.outline && style.outline.width > 0) {
    const o = style.outline.color;
    css.WebkitTextStroke = `${style.outline.width * 2}px rgba(${o.r},${o.g},${o.b},${o.a})`;
    css.paintOrder = 'stroke fill';
  }
  if (style.shadow) {
    const s = style.shadow;
    css.textShadow = `${s.dx}px ${s.dy}px ${s.blur}px rgba(${s.color.r},${s.color.g},${s.color.b},${s.color.a})`;
  }
  if (style.fill) {
    const f = style.fill.color;
    css.background = `rgba(${f.r},${f.g},${f.b},${f.a})`;
    css.borderRadius = `${style.fill.radius}px`;
  }
  return css;
}

export function boxCss(b: Box): Record<string, string> {
  return {
    left: `${b.x}px`,
    top: `${b.y}px`,
    width: `${b.w}px`,
    height: `${b.h}px`,
    ...(b.rotation ? { transform: `rotate(${b.rotation}deg)` } : {}),
  };
}

/** Font families the stage needs (its look's styles). */
export function stageFontFamilies(layout: StageLayout): Set<string> {
  const fams = new Set<string>();
  for (const r of [layout.current, layout.next]) if (r) fams.add(r.style.fontFamily);
  for (const p of [
    layout.clock,
    layout.countdown,
    layout.elapsed,
    layout.mediaRemaining,
    layout.messages,
    layout.notes,
  ])
    if (p) fams.add(p.fontFamily);
  if (layout.section) fams.add(layout.section.fontFamily);
  return fams;
}
