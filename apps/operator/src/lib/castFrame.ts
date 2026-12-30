import {
  buildTimeline,
  countdownRun,
  drawnMediaIds,
  type ImageObject,
  type LiveState,
  type Media,
  playableFile,
  type Presentation,
  shownPresentations,
  type Slide,
  slideAtStep,
  type Transition,
} from '@ordo/domain';
import { castPlanes } from '@ordo/domain/castPlanes.ts';
import { CAST_PHOTOS_BYTES, type CastClip, type CastTimer } from '@ordo/protocol/cast.ts';

/**
 * What a TV shows of a show's live state (design/46): which slide and which step of it, and what plays. The TV draws the
 * slide itself; the laptop makes its photos the size of the screen, and draws the few slides that the TV cannot. Pure:
 * `services/castShow.ts` makes and sends it.
 */

export type CastPlan = {
  deckId: string;
  rev: number;
  /** The slide as the deck has it, whatever step it is at. */
  slide: Slide;
  /** The words are hidden: only the background shows. */
  bare: boolean;
  /** Where it is in its build, by the hub's clock; without `at` all of it is done. Absent: the slide is shown complete. */
  step?: { n: number; at?: number };
  bg?: string;
  /** The object the clip plays in. Absent, with a clip that has a place: it lies under all of the slide. */
  clipOf?: string;
  clip?: CastClip;
  /** A drawn countdown as the background; not where a video plays, which is what the TV shows then. */
  timer?: CastTimer;
  black: boolean;
  move: Transition;
  /** The TV shows less movement than the deck asks for, because of what plays (design/46 §6). */
  plainer: boolean;
  /** What the clip is, to know its end by. */
  ends?: { k: 'media.ended' | 'audio.ended'; cueIndex: number; startedAt: number };
  /** Changes with whatever the TV has to hear of; not with the time. */
  key: string;
};

const FADE: Transition = { kind: 'crossfade', ms: 300 };

/** The slide's own volume counts in place of the file's, as on the venue's screens; the floor of both is silence. */
const volumeOf = (db = 0): number => (db <= -100 ? 0 : Math.min(1, 10 ** (db / 20)));

const FITS = { contain: 'contain', cover: 'cover', stretch: 'fill' } as const;

export function castPlan(
  s: LiveState,
  media: (id: string) => Media | undefined,
  now: number,
  timeZone = 'UTC',
  /** The video at the hub that stands for a generated background, once there is one. */
  loop: (m: Media) => string | undefined = () => undefined,
): CastPlan | undefined {
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  if (s.mode !== 'live' || !cue?.presentationId) return undefined;
  const deck: Presentation | undefined = shownPresentations(s, s.live!)?.[cue.presentationId];
  const slide = deck?.sections.flatMap((x) => x.slides).find((x) => x.id === cue.slideId);
  if (!deck || !slide) return undefined;

  const words = s.layers.slide.content !== null;
  const bg = s.layers.background.content?.mediaId;
  const step =
    cue.clicks === undefined || !words
      ? undefined
      : { n: s.step?.n ?? 0, ...(s.step?.at ? { at: s.step.at } : {}) };

  let clip: CastClip | undefined;
  let clipOf: string | undefined;
  let ends: CastPlan['ends'];
  const m = s.layers.media.content;
  const sound = s.audio.content;
  const file = (id: string) => {
    const x = media(id);
    return x && x.kind !== 'image' && !x.countdown ? playableFile(x)?.hash : undefined;
  };
  const place = (c: { state: string; startedAt: number; positionMs: number }) =>
    c.state === 'playing' ? Math.max(0, now - c.startedAt) : c.positionMs;

  if (m?.mediaKind === 'video' && file(m.mediaId)) {
    const o = slide.objects.find((x): x is ImageObject => x.type === 'image' && x.id === m.objectId);
    clipOf = words ? o?.id : undefined;
    const box = o?.box ?? { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
    clip = {
      key: `video:${m.keyCue ?? m.cueIndex}:${m.mediaId}`,
      hash: file(m.mediaId)!,
      box: { x: box.x / 1920, y: box.y / 1080, w: box.w / 1920, h: box.h / 1080, turn: box.rotation ?? 0 },
      fit: FITS[o?.fit ?? 'contain'],
      opacity: o?.opacity ?? 1,
      loop: m.loop,
      volume: volumeOf(s.cues[m.cueIndex]?.audio?.gainDb ?? media(m.mediaId)?.audio?.gainDb),
      playing: m.state === 'playing',
      at: place(m),
    };
    ends = { k: 'media.ended', cueIndex: m.cueIndex, startedAt: m.startedAt };
  } else if (sound && file(sound.mediaId)) {
    clip = {
      key: `sound:${sound.keyCue ?? sound.cueIndex}:${sound.mediaId}`,
      hash: file(sound.mediaId)!,
      fit: 'contain',
      opacity: 1,
      loop: sound.loop,
      volume: volumeOf(sound.gainDb ?? media(sound.mediaId)?.audio?.gainDb),
      playing: sound.state === 'playing',
      at: place(sound),
    };
    ends = { k: 'audio.ended', cueIndex: sound.cueIndex, startedAt: sound.startedAt };
  } else if (bg && file(bg)) {
    // It goes on from slide to slide, as on the venue's screens.
    clip = {
      key: `background:${bg}`,
      hash: file(bg)!,
      box: { x: 0, y: 0, w: 1, h: 1, turn: 0 },
      fit: 'cover',
      opacity: 1,
      loop: true,
      volume: 0,
      playing: true,
      at: Math.max(0, now - s.layers.background.at),
    };
  }

  const drawn = bg && !clip ? media(bg) : undefined;
  const made = drawn?.generated && loop(drawn);
  if (bg && made)
    clip = {
      key: `background:${bg}:${made}`,
      hash: made,
      made: true,
      box: { x: 0, y: 0, w: 1, h: 1, turn: 0 },
      fit: 'cover',
      opacity: 1,
      loop: true,
      volume: 0,
      playing: true,
      at: 0,
    };

  const count = bg && !clip?.box ? media(bg)?.countdown : undefined;
  let timer: CastTimer | undefined;
  if (count) {
    const { at } = s.layers.background;
    const { targetMs, totalMs } = countdownRun(count, at, timeZone);
    // Each showing has a drawing of its own, as on the venue's screens.
    const seed = s.countdownTurn ?? count.seed;
    timer = {
      key: `${bg}:${at}:${count.scene}:${seed}:${targetMs}`,
      scene: count.scene,
      seed,
      total: totalMs,
      left: targetMs - now,
    };
  }

  const move = s.layers.slide.transition ?? FADE;
  const timed = m?.mediaKind === 'video' ? m : sound;
  const black = s.black || s.blackout === true;
  return {
    deckId: deck.id,
    rev: deck.rev,
    slide,
    bare: !words,
    ...(step ? { step } : {}),
    ...(bg ? { bg } : {}),
    ...(clipOf ? { clipOf } : {}),
    ...(clip ? { clip } : {}),
    ...(timer ? { timer } : {}),
    black,
    move,
    plainer:
      !!clip?.box &&
      ((move.kind === 'crossfade' && move.ms > 0) || (!!step && buildTimeline(slide).effects.length > 0)),
    ...(ends ? { ends } : {}),
    key: JSON.stringify([
      deck.id,
      deck.rev,
      slide.id,
      step ?? 0,
      words,
      bg,
      black,
      timer?.key,
      clip && { ...clip, at: 0 },
      clip && timed ? [timed.state, timed.startedAt, timed.positionMs] : 0,
      // Something that was not ready is now.
      bg ? (media(bg)?.rev ?? 0) : 0,
    ]),
  };
}

/** A slide to draw on the laptop. `clear`: on nothing, to lie over a video; else on the still of its background. */
export type CastDrawing = { slide: Slide; bg?: string; clear?: true };

/**
 * The slide of a plan as pictures, for a TV that cannot draw it: one, or where a clip shows, what is under it and what is
 * over it. `slide`: the plan's, or as it is in its file where it is a heavy one.
 */
export function castDrawings(
  p: CastPlan,
  slide: Slide = p.slide,
): { under: CastDrawing; over?: CastDrawing } {
  const now: Slide = p.bare ? { id: slide.id, objects: [] } : p.step ? slideAtStep(slide, p.step.n) : slide;
  const { under, over } = castPlanes(
    now,
    p.clip?.box || p.timer ? (p.clipOf ? { of: p.clipOf } : {}) : undefined,
  );
  return {
    under: { slide: under, ...(p.bg ? { bg: p.bg } : {}) },
    ...(over ? { over: { slide: over, clear: true } } : {}),
  };
}

const FRAME = { w: 1920, h: 1080 };

/**
 * How large each photo of a slide has to be on a TV of 1920 x 1080, by media id: as large as it is shown, no larger than
 * it is, and all of them together within what the TV keeps for photos. `sizes`: the photos' own.
 */
export function photoSizes(
  slide: Slide | undefined,
  bg: string | undefined,
  sizes: Record<string, { w: number; h: number }>,
): Record<string, { w: number; h: number }> {
  /** The largest share of each photo's own size that some use of it asks for. */
  const share = new Map<string, number>();
  const want = (id: string, k: number) => share.set(id, Math.max(share.get(id) ?? 0, k));
  const covering = (id: string, w: number, h: number) => {
    const own = sizes[id];
    if (own) want(id, Math.max(w / own.w, h / own.h));
  };
  if (bg) covering(bg, FRAME.w, FRAME.h);
  const seen = new Set<string>();
  for (const o of slide?.objects ?? []) {
    if (o.type !== 'image') continue;
    seen.add(o.mediaId);
    const { l = 0, t = 0, r = 0, b = 0 } = o.crop ?? {};
    // Only what the crop leaves fills the box.
    covering(o.mediaId, o.box.w / Math.max(0.01, 1 - l - r), o.box.h / Math.max(0.01, 1 - t - b));
  }
  // The page of an imported slide, the filling of a shape: as large as the screen.
  for (const id of slide ? drawnMediaIds(slide) : []) if (!seen.has(id)) covering(id, FRAME.w, FRAME.h);

  const out: Record<string, { w: number; h: number }> = {};
  for (const [id, k] of share) {
    const own = sizes[id]!;
    const to = Math.min(1, k);
    out[id] = { w: Math.max(1, Math.ceil(own.w * to)), h: Math.max(1, Math.ceil(own.h * to)) };
  }
  const all = () => Object.values(out).reduce((n, v) => n + v.w * v.h * 4, 0);
  // Again where a side is one pixel already: it gets no smaller, so the others have to.
  for (let bytes = all(); bytes > CAST_PHOTOS_BYTES; bytes = all()) {
    const k = Math.sqrt(CAST_PHOTOS_BYTES / bytes);
    for (const v of Object.values(out)) {
      v.w = Math.max(1, Math.floor(v.w * k));
      v.h = Math.max(1, Math.floor(v.h * k));
    }
  }
  return out;
}
