import type { Transition } from '@ordo/domain';

/**
 * What Decks and the page on a TV say to each other over Google Cast (design/46). Kept apart from index.ts: the TV's
 * page begins in old browsers, before it knows whether the renderer runs there.
 */
export const CAST_NAMESPACE = 'urn:x-cast:ordo.show';
/** With what is only known to the laptop that began it, it may change the pass of a TV. */
export const HEADER_CAST = 'x-ordo-cast';
/** Photos of one slide, decoded: the laptop makes them so that they fit together (design/46 §7). */
export const CAST_PHOTOS_BYTES = 24 * 1024 * 1024;
/** Over a video a TV fades from slide to slide this long, and does no more (design/46 §6). */
export const CAST_PLAIN_MS = 150;
/** The dots of a glimpse (`CastShot.glimpse`). */
export const CAST_GLIMPSE = { w: 32, h: 18 } as const;
/** The TV says this often that it is there. */
export const CAST_ALIVE_MS = 5000;
/** The largest picture the hub takes for a TV. */
export const CAST_PICTURE_MAX = 12 * 1024 * 1024;
/** The largest generated background as a video that it takes. */
export const CAST_LOOP_MAX = 16 * 1024 * 1024;

/** The hub's answer to a deck being shown on a TV: `secret` is for the TV, `key` stays with the laptop. */
export type CastPass = { id: string; secret: string; key: string };

/** What plays on the TV: a TV has one player, so there is one of these at a time. */
export type CastClip = {
  /** The same clip goes on while this stays the same. */
  key: string;
  hash: string;
  /** A generated background that the laptop made a video of: `hash` is its name among those left at the hub. */
  made?: true;
  /** Where it lies on the slide, as shares of it; absent: it is only heard. `turn`: degrees. */
  box?: { x: number; y: number; w: number; h: number; turn: number };
  fit: 'contain' | 'cover' | 'fill';
  opacity: number;
  loop: boolean;
  /** 0 to 1; 0 is silent. */
  volume: number;
  playing: boolean;
  /** Where it was, in ms, as this was sent. */
  at: number;
};

/** A drawn countdown (design/38), which the TV draws itself, under all of the slide. */
export type CastTimer = {
  /** The same countdown goes on while this stays the same. */
  key: string;
  scene: string;
  seed: number;
  /** All it counts, and what was left as this was sent, in ms; below 0: how long it is over. */
  total: number;
  left: number;
};

/** A picture left at the hub: its name there and its size. */
export type CastPicture = readonly [name: string, w: number, h: number];

/** What the TV shows: a slide of the deck, and where the show is on it. */
export type CastShot = {
  /** The deck as it was at this revision. */
  rev: number;
  /** Changes when the fonts may have. */
  fonts: number;
  slide: string;
  /** Only the background: the words are hidden. */
  bare?: true;
  /** The clicks of its build made, and how long ago the last was, in ms; without `ago` all of it is done. Absent: the slide is shown complete. */
  step?: { n: number; ago?: number };
  /** The media that lies under the slide. */
  bg?: string;
  /** Media id to its picture at the size of the screen. */
  photos: Record<string, CastPicture>;
  /** The slide as the laptop drew it, for what the TV cannot draw (design/46 §8): below what plays, and above it. */
  drawn?: { under: CastPicture; over?: CastPicture };
  clip?: CastClip;
  /** The object of the slide that the clip plays in; absent: a clip with a box lies under all of the slide. */
  clipOf?: string;
  timer?: CastTimer;
  /**
   * All of this slide in a few dots (`CAST_GLIMPSE`), three bytes each, as base64: what a TV that has a countdown up shows
   * until it has drawn the slide.
   */
  glimpse?: string;
  black: boolean;
  /** How this slide comes in. */
  move: Transition;
};

type Pass = { id: string; secret: string };
export type ToTv =
  | { t: 'show'; n: number; pass: Pass; shot: CastShot }
  /** What comes next: drawn now, so that Next is at once. */
  | { t: 'soon'; pass: Pass; shot: CastShot };

export type FromTv =
  /** The page is there and wants to know what to show. */
  | { t: 'ready' }
  | { t: 'alive' }
  | { t: 'shown'; n: number }
  /** A clip came to its end. */
  | { t: 'ended'; key: string }
  /**
   * `pass`: the hub does not know the pass any more. `file`: something of shot `n` could not be had. `browser`: this TV
   * cannot run the renderer. `timer`: it cannot draw this countdown.
   */
  | { t: 'failed'; n: number; why: 'pass' | 'file' | 'clip' | 'timer' | 'browser' }
  /** The TV cannot draw this slide, or not in time: the laptop is to send a picture of it. */
  | { t: 'cannot'; slide: string; rev: number };
