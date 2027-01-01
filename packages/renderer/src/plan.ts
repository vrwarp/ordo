import { mediaShown } from '@ordo/domain/serviceOrder.ts';
import {
  type CountdownSpec,
  type GeneratedSpec,
  type LiveState,
  type Look,
  type Media,
  type MediaContent,
  type MediaOnEnd,
  type Presentation,
  type Rgba,
  type Slide,
  type Transition,
  animates,
  isTitleSlideId,
  nextShownCue,
  passageView,
  playableFile,
  songTitleSlide,
  withoutBackdrops,
  shownPresentations,
} from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { CLAMP, clampLook, clampSlide, clampText } from './clamp.ts';
import { drawableContent } from './content.ts';
import { lyricTextFor, stagePreview } from './text2d.ts';
import { fxCode } from './transition-fx.ts';

/**
 * What each layer of an output shows for a live state under a look. Pure: the output's main thread runs
 * it for the live state and for the state that a GO to the armed cue would produce, and arms the keys.
 * A key identifies prepared content; '' means the layer is empty.
 */

export type BackgroundDesc = {
  layer: 'background';
  key: string;
  mediaId: string;
  hash: string;
  mime: string;
  kind: 'image' | 'video';
  holding: boolean;
  /** The recipe of a generated background (design/32): the still is its picture, the motion is drawn from this. */
  generated?: GeneratedSpec;
  /** The recipe of a drawn countdown (design/38), which counts from the layer's `at`; held at its start where that is 0. */
  countdown?: CountdownSpec;
};

export type SlideDesc = {
  layer: 'slide';
  key: string;
  cueIndex: number;
  presentationId: string;
  slideId: string;
  slide: Slide;
  /**
   * The slide before the live clamp's cut (`clampSlide(.., 'bake')`), set only for a slide the live clamp cuts
   * (more than `CLAMP.maxObjects` objects or `CLAMP.maxImagesPerSlide` distinct images): the asset worker splits
   * it into the part drawn at once and the underlay frame (`frame.ts`). `slide` stays the cut one, which every
   * other reader of the descriptor takes.
   */
  full?: Slide;
  nextSlide?: Slide;
  /** Its objects come and go by its `build`, a click at a time (design/36). */
  moves?: true;
  isSong: boolean;
  presentationKind?: 'song' | 'slides' | 'loop';
  /**
   * The slide's video plays in place, in the box of ImageObject `objectId` (design/27 §7.2): set when the
   * media layer's desc is `inSlide` for this slide. `w` x `h` is the clip's delivered size (Media.width,
   * height) when known: the plane fits the video with it, never with the poster's. The hub delivers square
   * pixels (anamorphic sources resampled at ingest), so it is the shape on screen.
   */
  video?: { objectId: string; mediaId: string; hash: string; w?: number; h?: number };
};

/** The words on the same screen, which the banner stays clear of (banner.ts). */
export type BannerWords = Pick<SlideDesc, 'slide' | 'nextSlide' | 'isSong' | 'presentationKind'>;

export type LowerThirdDesc = {
  layer: 'lowerThird';
  key: string;
  text: string;
  /** Set while words are up on a look whose words and banner share a band: the banner is drawn above them. */
  words?: BannerWords;
};

/** Whether the look's banner and words have the same place, so the banner gives way (the lobby and the stream). */
const bannerGivesWay = (look: Look): boolean =>
  look.kind !== 'stage' && look.layers.slide.mode === 'lyricOnly';

export type MediaDesc = {
  layer: 'media';
  key: string;
  cueIndex: number;
  mediaId: string;
  hash: string;
  mime: string;
  kind: 'image' | 'video';
  loop: boolean;
  onEnd: MediaOnEnd;
  state: 'playing' | 'paused' | 'ended';
  startedAt: number;
  positionMs: number;
  durationMs?: number;
  audio: { pairId?: string; gainDb?: number; loudnessLufs?: number };
  /**
   * The video plays inside the live slide, in ImageObject `objectId` (design/27 §7.2). The media layer's
   * key is then '' (the slide layer draws it as a scene) and this desc is kept for arming, transport,
   * audio and `media.ended`. `showWhenStopped: false` is the object's "Hide while not playing": no frame
   * of the clip shows while the reducer's state is not 'playing' (and its poster is not in the base).
   */
  inSlide?: { objectId: string; showWhenStopped?: false };
};

export type AudioDesc = {
  key: string;
  cueIndex: number;
  mediaId: string;
  hash: string;
  mime: string;
  loop: boolean;
  state: 'playing' | 'paused' | 'ended';
  startedAt: number;
  positionMs: number;
  audio: { pairId?: string; gainDb?: number; loudnessLufs?: number };
};

export type LayerPlan<D> = {
  /** Render key ('' when the layer draws nothing on this output). */
  key: string;
  /** The content, kept even when invisible (the audio master still plays a hidden media video). */
  desc: D | null;
  /** Hub ms at which the content takes effect. */
  at: number;
  /** Crossfade duration, 0 for a cut. */
  fadeMs: number;
  /** How it goes (`fxCode`): the slide's and its background's, when their transition has a style. */
  fx?: number;
};

export type FramePlan = {
  idle: boolean;
  black: boolean;
  clearColor: Rgba;
  background: LayerPlan<BackgroundDesc>;
  slide: LayerPlan<SlideDesc>;
  lowerThird: LayerPlan<LowerThirdDesc>;
  media: LayerPlan<MediaDesc>;
  audio: LayerPlan<AudioDesc>;
  /** Cue index of the slide on the slide layer (even if this look hides it), -1 if none. */
  slideCue: number;
};

export type PlanOptions = {
  /** Changes whenever the look's content changes, so keys (and cached rasters) follow look edits. */
  lookSig?: string;
  /** Extra media not in the resolved playlist (e.g. the logo or a holding slide from the output config). */
  media?: (id: string) => Media | undefined;
};

/** `fx` of a layer's plan: nothing for a crossfade. */
function styled(look: Look, transition?: Transition): { fx?: number } {
  const t = look.transition.kind === 'cut' ? undefined : (transition ?? look.transition);
  const fx = fxCode(t);
  return fx ? { fx } : {};
}

/** The crossfade duration a look uses for a layer change; looks with a cut transition always cut. */
export function fadeMsFor(look: Look, transition?: Transition): number {
  if (look.transition.kind === 'cut') return 0;
  const t = transition ?? look.transition;
  return t.kind === 'crossfade' ? t.ms : 0;
}

export function findSlide(
  presentations: Record<string, Presentation> | undefined,
  presentationId: string,
  slideId: string,
): { slide: Slide; presentation: Presentation } | undefined {
  const p = presentations?.[presentationId];
  if (!p || !Array.isArray(p.sections)) return undefined;
  for (const sec of p.sections) {
    if (!sec || !Array.isArray(sec.slides)) continue;
    for (const slide of sec.slides) if (slide && slide.id === slideId) return { slide, presentation: p };
  }
  if (p.kind === 'song' && p.meta?.titleSlide && isTitleSlideId(slideId)) {
    return { slide: songTitleSlide(p), presentation: p };
  }
  return undefined;
}

/** A stable signature of a look's rendering-relevant content. */
export function lookSignature(look: Look, width = 0, height = 0): string {
  const s = JSON.stringify(look);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${look.id}.${(h >>> 0).toString(36)}.${width}x${height}`;
}

/**
 * Whether the look draws anything on the slide layer for this slide: as authored, its picture or objects
 * (`slideContent`, design/27 §5).
 */
export function slideVisible(
  look: Look,
  slide: Slide,
  kindOrIsSong: boolean | 'song' | 'slides' | 'loop',
  nextSlide?: Slide,
): boolean {
  const rule = look.layers.slide;
  if (rule.mode === 'hidden') return false;
  if (rule.mode === 'authored') {
    const drawn = drawableContent(slide);
    return drawn.objects.length > 0 || !!drawn.pictureMediaId;
  }
  if (lyricTextFor(slide, look, kindOrIsSong) !== null) return true;
  if (rule.nextSlide && nextSlide && lyricTextFor(nextSlide, look, kindOrIsSong) !== null) return true;
  // A stage look's preview (PR #28, `stagePreview`) draws a slide's notes in their box though the slide has no
  // text of its own (a picture or an empty slide). The planner's own slides carry no notes (`clampSlide`
  // keeps none), so for them this adds nothing; it holds for a slide given with its notes.
  return !!stagePreview(slide, slide, nextSlide, look, kindOrIsSong)?.notes;
}

const EMPTY = <D>(at = 0): LayerPlan<D> => ({ key: '', desc: null, at, fadeMs: 0 });

/**
 * Whether a slide's own clip (media content with `objectId`) plays inside the slide this output draws
 * (design/27 §7.2 "Arming and slot ownership"): the look draws authored slides, the slide layer shows the
 * clip's own cue, and that slide still draws the playing ImageObject. Otherwise (lyric-only or hidden slide
 * modes, another slide on the slide layer, an imported object under the slide's PowerPoint picture) nothing
 * draws the clip.
 */
function inSlideFor(
  c: MediaContent,
  m: Media,
  slide: SlideDesc | null,
  look: Look,
): MediaDesc['inSlide'] | undefined {
  if (!c.objectId || look.layers.slide.mode !== 'authored') return undefined;
  if (c.mediaKind !== 'video' || m.kind !== 'video') return undefined;
  if (!slide || slide.cueIndex !== c.cueIndex) return undefined;
  const o = drawableContent(slide.slide).objects.find((x) => x.id === c.objectId);
  if (o?.type !== 'image' || !o.play || o.play.mediaId !== c.mediaId) return undefined;
  return o.play.showWhenStopped === false ? { objectId: o.id, showWhenStopped: false } : { objectId: o.id };
}

/** Whether `slide` holds more objects, or more distinct images, than the live clamp keeps (a cheap scan). */
function passesCount(slide: unknown): boolean {
  const objects = (slide as { objects?: unknown } | null | undefined)?.objects;
  if (!Array.isArray(objects)) return false;
  if (objects.length > CLAMP.maxObjects) return true;
  const images = new Set<unknown>();
  for (const o of objects) {
    const x = o as { type?: unknown; mediaId?: unknown } | null | undefined;
    if (x?.type === 'image' && typeof x.mediaId === 'string') images.add(x.mediaId);
    if (images.size > CLAMP.maxImagesPerSlide) return true;
  }
  return false;
}

const uncutMemo = new WeakMap<object, Slide | null>();

/**
 * The slide the live clamp cut, whole (`SlideDesc.full`): `clampSlide(source, 'bake')` when `source` passes a count
 * and the live clamp (`live`) really kept less of it, else undefined (every ordinary slide: its descriptor is
 * the one it always was).
 */
function uncutSlide(source: Slide, live: Slide): Slide | undefined {
  if (!source || typeof source !== 'object') return undefined;
  const hit = uncutMemo.get(source);
  if (hit !== undefined) return hit ?? undefined;
  let out: Slide | null = null;
  if (passesCount(source)) {
    const bake = clampSlide(source, 'bake');
    if (bake.objects.length > live.objects.length) out = bake;
  }
  uncutMemo.set(source, out);
  return out ?? undefined;
}

const wordsMemo = new WeakMap<object, string>();

/**
 * A signature of the words of a slide's text objects. It is part of the slide key because a live text fix
 * (`slide.editText`, ADR 0015) changes a slide whose cue, id and manifest stay the same: without it a screen that
 * had already prepared the slide (the live one, or the armed next one) kept showing the old words until its
 * window was reloaded. Made once per slide object (the reducer's fix makes a new one).
 */
function wordsSig(slide: Slide | undefined): string {
  if (!slide || typeof slide !== 'object') return '';
  const hit = wordsMemo.get(slide);
  if (hit !== undefined) return hit;
  let h = 2166136261;
  const mix = (t: string) => {
    for (let i = 0; i < t.length; i++) {
      h ^= t.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    // a separator no text holds, so moving a letter between two objects changes the signature
    h ^= 0x110000;
    h = Math.imul(h, 16777619);
  };
  const objects = Array.isArray(slide.objects) ? slide.objects : [];
  for (const o of objects) {
    if (o?.type !== 'text' || typeof o.text !== 'string') continue;
    mix(String(o.id));
    mix(o.text);
  }
  const sig = (h >>> 0).toString(36);
  wordsMemo.set(slide, sig);
  return sig;
}

/** What moves a picture the screens draw themselves, for its desc (an image only: any other kind plays as itself). */
const drawnOf = (m: Media): Pick<BackgroundDesc, 'generated' | 'countdown'> =>
  m.kind !== 'image'
    ? {}
    : m.countdown
      ? { countdown: m.countdown }
      : m.generated
        ? { generated: m.generated }
        : {};

/**
 * Plan every layer of `state` under `look`. Slides and looks are clamped on the way in (design/25): the
 * descriptors carry clamped copies, so nothing unbounded reaches the rasterizer. Never throws.
 */
/**
 * A rehearsal as the audience's screens have it (prd/16 REH-1): the service has begun and nothing was put on yet. The logo,
 * the black and the band's music are the booth's own doing.
 */
function untouched(s: LiveState): LiveState {
  const none = { content: null, at: 0, seq: 0 };
  const { passage: _, ...rest } = s;
  return {
    ...rest,
    live: undefined,
    layers: { background: none, slide: none, lowerThird: none, media: none },
  };
}

export function planFrame(service: LiveState, rawLook: Look, opts: PlanOptions = {}): FramePlan {
  const look = clampLook(rawLook);
  const hides = service.rehearsal && !service.rehearsal.audience && look.kind !== 'stage';
  const state = hides ? untouched(service) : service;
  const sig = opts.lookSig ?? look.id;
  const resolved = state.resolved;
  const mediaById = (id: string | undefined): Media | undefined =>
    id ? (resolved?.media[id] ?? opts.media?.(id)) : undefined;
  const plan: FramePlan = {
    idle: state.mode !== 'live',
    black: state.black,
    clearColor: look.clearColor,
    background: EMPTY(state.layers.background.at),
    slide: EMPTY(state.layers.slide.at),
    lowerThird: EMPTY(state.layers.lowerThird.at),
    media: EMPTY(state.layers.media.at),
    audio: EMPTY(state.audio.at),
    slideCue: -1,
  };
  if (plan.idle) return plan;

  // Background: the cue's background when the look shows backgrounds, else the look's holding slide.
  {
    const ls = state.layers.background;
    const fadeMs = fadeMsFor(look, ls.transition);
    const fx = styled(look, ls.transition);
    let mediaId: string | undefined;
    let holding = false;
    if (look.layers.background.visible) mediaId = ls.content?.mediaId;
    else if (look.holdingMediaId && !state.black) {
      mediaId = look.holdingMediaId;
      holding = true;
    }
    const m = mediaById(mediaId);
    const f = m ? playableFile(m) : undefined;
    if (m && f && (m.kind === 'image' || m.kind === 'video')) {
      plan.background = {
        key: `bg|${m.id}|${f.hash}`,
        desc: {
          layer: 'background',
          key: `bg|${m.id}|${f.hash}`,
          mediaId: m.id,
          hash: f.hash,
          mime: f.mime,
          kind: m.kind,
          holding,
          ...drawnOf(m),
        },
        at: holding ? 0 : ls.at,
        fadeMs,
        ...fx,
      };
    } else plan.background = { key: '', desc: null, at: ls.at, fadeMs, ...fx };
  }

  // Slide, or the passage over it (design/49)
  {
    const up = passageView(state);
    const ls = up.layers.slide;
    const fadeMs = fadeMsFor(look, ls.transition);
    const fx = look.layers.slide.mode === 'authored' ? styled(look, ls.transition) : {};
    plan.slide = { key: '', desc: null, at: ls.at, fadeMs, ...fx };
    const c = ls.content;
    // Update show: the slide on air keeps the keys it was drawn with, so that it is not drawn again.
    const held = c && c.cueIndex === up.live ? up.held : undefined;
    const raw = c ? findSlide(shownPresentations(up, c.cueIndex), c.presentationId, c.slideId) : undefined;
    // Over a playlist item's Background override (on a look that shows backgrounds), the slide is drawn
    // without its backdrops, the colour or gradient it was imported on (`withoutBackdrops`).
    const over = !!c && up.cues[c.cueIndex]?.backgroundOverride === true && look.layers.background.visible;
    const source = raw ? (over ? withoutBackdrops(raw.slide) : raw.slide) : undefined;
    const found = raw ? { slide: clampSlide(source), presentation: raw.presentation } : undefined;
    const full = source && found ? uncutSlide(source, found.slide) : undefined;
    if (c && found) {
      // The cue that is live, whatever lies over it: health and the pictures of the deck are of that.
      plan.slideCue = state.passage ? (state.layers.slide.content?.cueIndex ?? -1) : c.cueIndex;
      // Whether it plays in a loop is the cue's to say (design/37): the same deck may be shown by hand elsewhere.
      const presKind = up.cues[c.cueIndex]?.autoAdvanceMs !== undefined ? 'loop' : found.presentation.kind;
      const isSong = presKind === 'song';
      // After a service nothing is about to start: the stage is told nothing (design/41).
      const item = up.resolved?.playlist.items[up.cues[c.cueIndex]?.itemIndex ?? -1];
      const quiet =
        presKind === 'loop' && look.kind === 'stage' && item?.kind === 'loop' && item.part === 'after';
      let nextSlide: Slide | undefined;
      let rawNext: Slide | undefined;
      if (look.layers.slide.mode === 'lyricOnly' && look.layers.slide.nextSlide) {
        // The slide Next goes to: hidden slides are skipped (design/27 §9).
        const ni = nextShownCue(up.cues, c.cueIndex);
        const nc = ni === undefined ? undefined : up.cues[ni];
        if (nc?.kind === 'slide' && nc.presentationId && nc.slideId) {
          const ns = findSlide(up.resolved?.presentations, nc.presentationId, nc.slideId)?.slide;
          nextSlide = ns ? clampSlide(ns) : undefined;
          rawNext = ns;
        }
      }
      if (!quiet && slideVisible(look, found.slide, presKind, nextSlide)) {
        // Past the live counts a slide is drawn from pictures of its own: it comes up complete.
        const moves =
          up.cues[c.cueIndex]?.clicks !== undefined &&
          look.layers.slide.mode === 'authored' &&
          !full &&
          animates(found.slide);
        // The words are part of the key (`wordsSig`): the slide's own, and the next slide's when this look draws it.
        const words = `${wordsSig(raw?.slide)}${rawNext ? `.${wordsSig(rawNext)}` : ''}`;
        const key = `sl|${held?.manifestId ?? resolved?.manifestId ?? ''}|${sig}|${held?.cueIndex ?? c.cueIndex}|${c.slideId}|${nextSlide?.id ?? ''}|${words}${moves ? '|m' : ''}`;
        plan.slide = {
          key,
          desc: {
            layer: 'slide',
            key,
            cueIndex: c.cueIndex,
            presentationId: c.presentationId,
            slideId: c.slideId,
            slide: found.slide,
            ...(full ? { full } : {}),
            nextSlide,
            isSong,
            presentationKind: presKind,
            ...(moves ? { moves: true as const } : {}),
          },
          at: ls.at,
          fadeMs,
          ...fx,
        };
      }
    }
  }

  // Lower third
  {
    const ls = state.layers.lowerThird;
    const fadeMs = fadeMsFor(look, ls.transition);
    const text = clampText(ls.content?.text);
    if (look.layers.lowerThird.visible && text.trim()) {
      // Words up: the banner goes above them. It moves with the slide's own change, not before it.
      const gives = bannerGivesWay(look);
      const d = gives ? plan.slide.desc : null;
      const words = d && {
        slide: d.slide,
        nextSlide: d.nextSlide,
        isSong: d.isSong,
        presentationKind: d.presentationKind,
      };
      const key = `lt|${sig}|${text}${d ? `|${d.key}` : ''}`;
      const moves = gives && plan.slide.at > ls.at;
      plan.lowerThird = {
        key,
        desc: { layer: 'lowerThird', key, text, ...(words ? { words } : {}) },
        at: moves ? plan.slide.at : ls.at,
        fadeMs: moves ? plan.slide.fadeMs : fadeMs,
      };
    } else plan.lowerThird = { key: '', desc: null, at: ls.at, fadeMs };
  }

  // Media (kept for audio even when the look hides it)
  {
    const ls = state.layers.media;
    const fadeMs = fadeMsFor(look, ls.transition);
    const c = ls.content;
    const m = mediaById(c?.mediaId);
    const f = m ? playableFile(m) : undefined;
    plan.media = { key: '', desc: null, at: ls.at, fadeMs };
    if (c && m && f) {
      const cue = state.cues[c.cueIndex];
      const was = state.held && c.cueIndex === state.live ? state.held.cueIndex : c.cueIndex;
      const key = `md|${c.keyCue ?? was}|${m.id}|${f.hash}`;
      const inSlide = c.objectId ? inSlideFor(c, m, plan.slide.desc, look) : undefined;
      if (inSlide && plan.slide.desc) {
        const size = (m.width ?? 0) > 0 && (m.height ?? 0) > 0 ? { w: m.width, h: m.height } : {};
        plan.slide.desc.video = { objectId: inSlide.objectId, mediaId: m.id, hash: f.hash, ...size };
      }
      plan.media = {
        // A slide's own clip never draws full-frame on the media layer: the slide layer plays it in its box
        // (inSlide), or, in lyric-only and hidden slide modes, nothing draws it and the audio master plays
        // its sound as for a media layer this look hides.
        // 0.16.0 SO-2: a look that hides media may show an item's own (`mediaShown`; off: `visible`).
        // A passage is read: what plays under it is heard, not seen.
        key: mediaShown(look, cue) && !c.objectId && !state.passage ? key : '',
        desc: {
          layer: 'media',
          key,
          cueIndex: c.cueIndex,
          mediaId: m.id,
          hash: f.hash,
          mime: f.mime,
          kind: c.mediaKind,
          loop: c.loop,
          onEnd: c.onEnd,
          state: c.state,
          startedAt: c.startedAt,
          positionMs: c.positionMs,
          durationMs: m.durationMs,
          audio: {
            pairId: cue?.audio?.pairId ?? m.audio?.pairId,
            gainDb: cue?.audio?.gainDb ?? m.audio?.gainDb,
            loudnessLufs: m.audio?.loudnessLufs,
          },
          ...(inSlide ? { inSlide } : {}),
        },
        at: ls.at,
        fadeMs,
      };
    }
  }

  // Audio cue (rendered by nothing; the audio master plays it)
  {
    const a = state.audio.content;
    const m = mediaById(a?.mediaId);
    const f = m ? playableFile(m) : undefined;
    if (a && m && f) {
      const key = `au|${a.keyCue ?? a.cueIndex}|${m.id}|${f.hash}`;
      plan.audio = {
        key,
        desc: {
          key,
          cueIndex: a.cueIndex,
          mediaId: m.id,
          hash: f.hash,
          mime: f.mime,
          loop: a.loop,
          state: a.state,
          startedAt: a.startedAt,
          positionMs: a.positionMs,
          audio: {
            pairId: a.pairId ?? m.audio?.pairId,
            gainDb: a.gainDb ?? m.audio?.gainDb,
            loudnessLufs: m.audio?.loudnessLufs,
          },
        },
        at: state.audio.at,
        fadeMs: 0,
      };
    }
  }
  return plan;
}

/**
 * The frame an idle output shows for "Send to preview" (prd/03): the presentation's slide (the first one
 * when `slideId` is not given) under this output's look, with the presentation's background when the
 * look shows backgrounds and the media is known, else the look's holding slide. Takes effect at once.
 */
export function planPreview(
  presentation: Presentation,
  slideId: string | undefined,
  rawLook: Look,
  opts: PlanOptions = {},
): FramePlan {
  const look = clampLook(rawLook);
  const sig = opts.lookSig ?? look.id;
  const slides: Slide[] = [];
  const sections = Array.isArray(presentation?.sections) ? presentation.sections : [];
  for (const sec of sections)
    if (Array.isArray(sec?.slides)) for (const s of sec.slides) if (s) slides.push(s);
  const idx = slideId ? slides.findIndex((s) => s.id === slideId) : 0;
  const rawSlide = idx >= 0 ? slides[idx] : undefined;
  const slide = rawSlide ? clampSlide(rawSlide) : undefined;
  const fadeMs = fadeMsFor(look);
  const plan: FramePlan = {
    idle: false,
    black: false,
    clearColor: look.clearColor,
    background: EMPTY(0),
    slide: EMPTY(0),
    lowerThird: EMPTY(0),
    media: EMPTY(0),
    audio: EMPTY(0),
    slideCue: -1,
  };
  if (!slide) return { ...plan, idle: true };
  const isSong = presentation.kind === 'song';
  // The next slide as Next goes: hidden slides are skipped (design/27 §9).
  const rawNext =
    look.layers.slide.mode === 'lyricOnly' && look.layers.slide.nextSlide
      ? slides.slice(idx + 1).find((s) => s.hidden !== true)
      : undefined;
  const nextSlide = rawNext ? clampSlide(rawNext) : undefined;
  if (slideVisible(look, slide, presentation.kind, nextSlide)) {
    const key = `pv|${presentation.id}|${presentation.rev}|${sig}|${slide.id}|${nextSlide?.id ?? ''}`;
    plan.slide = {
      key,
      desc: {
        layer: 'slide',
        key,
        cueIndex: -1,
        presentationId: presentation.id,
        slideId: slide.id,
        slide,
        nextSlide,
        isSong,
        presentationKind: presentation.kind,
      },
      at: 0,
      fadeMs,
    };
  }
  // The slide's own background wins over the presentation's, as expandCues does for live cues; one that shows the
  // next slide's takes it from the deck's own order.
  const bgId = look.layers.background.visible
    ? shownBackground({ sections: [{ slides }], backgroundMediaId: presentation.backgroundMediaId }, slide)
    : look.holdingMediaId;
  const m = bgId ? opts.media?.(bgId) : undefined;
  const f = m ? playableFile(m) : undefined;
  if (m && f && (m.kind === 'image' || m.kind === 'video')) {
    const key = `bg|${m.id}|${f.hash}`;
    plan.background = {
      key,
      desc: {
        layer: 'background',
        key,
        mediaId: m.id,
        hash: f.hash,
        mime: f.mime,
        kind: m.kind,
        holding: !look.layers.background.visible,
        ...drawnOf(m),
      },
      at: 0,
      fadeMs,
    };
  }
  return plan;
}

/** The look an output uses: by id from the first list that has it (a running service's own before the settings'). */
export function resolveLook(lookId: string | undefined, looks: Look[][], fallback: Look): Look {
  for (const list of looks) {
    const l = lookId ? list.find((x) => x.id === lookId) : undefined;
    if (l) return l;
  }
  return fallback;
}

/** Hash of every file a plan needs (for arm prerequisites). */
export function planFiles(p: FramePlan): string[] {
  const out: string[] = [];
  if (p.background.desc) out.push(p.background.desc.hash);
  if (p.media.desc) out.push(p.media.desc.hash);
  if (p.audio.desc) out.push(p.audio.desc.hash);
  return out;
}
