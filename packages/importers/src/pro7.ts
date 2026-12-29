import {
  type Arrangement,
  type Gradient,
  type ImageCrop,
  type ImageObject,
  type LineDash,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  newId,
  parseSectionLabel,
  type MidiCue,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type Rgba,
  type Section,
  type ShapeGeom,
  type ShapeObject,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { sha256Hex } from './sha256.ts';
import { pro7KeyCombo, usableHotKey } from '@ordo/domain/hotkeys.ts';
import { DEFAULT_KEYMAP } from '@ordo/domain/defaults.ts';
import {
  MIDI_CUES_MAX,
  macroOf,
  timerOf,
  midiCueOf,
  type Pro7Config,
  type Pro7MacroUse,
  type Pro7Timer,
  type Pro7TimerUse,
  readPro7Config,
} from './pro7-config.ts';
import {
  clearsMusic,
  isPro7AudioFile,
  musicOf,
  type Pro7Music,
  type Pro7MusicRef,
  type Pro7MusicUse,
  readPro7Music,
} from './pro7-music.ts';
import { PLAYLIST_HEADERS_ON, PRO7_KEEP_ON } from '@ordo/domain/serviceOrder.ts';
import { FontUsage, type Pro7FontUse } from './font-usage.ts';
import { approx, type Ctx, type ImportLogEntry, note, skip } from './pro7-context.ts';
import { scaleBox, shapeGeomFromPath, type SlideSize, slideScale } from './pro7-geometry.ts';
import { backdropColorOf, colorOf, gradientFrom, shadowOf } from './pro7-paint.ts';
import { cutNote } from './pro7-overflow.ts';
import { opacityOf, textObjectFrom } from './pro7-text.ts';
import { type LinkedText, LinkSources } from './pro7-textsource.ts';
import { decodeAs, type Msg, PRO7_PROTO_VERSION } from './proto.ts';
import { parseRtf } from './rtf.ts';
import { clipText, IMPORT_LIMITS, sanitizePresentation } from './sanitize.ts';

export type { Pro7FontUse } from './font-usage.ts';
export type { ImportLogEntry, ImportLogLevel } from './pro7-context.ts';

/** Playlist folders nest at most this deep (deeper nodes are logged and skipped). */
const PLAYLIST_MAX_DEPTH = 32;
/** Path suffixes tried when locating a media file (the longest real library paths are far shorter). */
const MEDIA_SUFFIX_SEGMENTS = 12;

export type Pro7PlaylistFolder = { id: string; name: string; parentId?: string };

export type Pro7ImportResult = {
  presentations: Presentation[];
  playlists: Playlist[];
  /** The folders these playlists are in (`Playlist.folderId`), an outer one before what is in it. */
  playlistFolders: Pro7PlaylistFolder[];
  /** Media files referenced by the imported entities, keyed by the placeholder id used inside them. */
  media: { key: string; path: string; background?: boolean }[];
  log: ImportLogEntry[];
  protoVersion: string;
  /**
   * Every `.pro` document seen so far (`opts.refs` plus this call's): what a later batch needs to skip a
   * copy of a document already imported and what the playlist pass needs to resolve its items.
   */
  refs: Pro7PresRef[];
  /**
   * The font families the text of this call's documents uses, most used first, at most 200. The importer does
   * not know which of them the library has. Batches are summed with `mergePro7Fonts`.
   */
  fonts: Pro7FontUse[];
  /** The slides of this call's documents that fire a macro. */
  macroUses: Pro7MacroUse[];
  /** Those that start or stop music without one. */
  musicUses: Pro7MusicUse[];
  /** Those that start a timer without one. */
  timerUses: Pro7TimerUse[];
  /** The playlists of the audio bin, when the import has it. */
  music?: Pro7Music[];
  /** The Configuration files of the import, when it has any. */
  config?: Pro7Config;
};

/**
 * A decoded document as later batches and the playlist pass see it: structured-cloneable (a worker
 * message), without the presentation itself.
 */
export type Pro7PresRef = {
  /** File path inside the import (playlists reference documents by path or name). */
  path: string;
  /** The ordo presentation id. */
  id: string;
  title: string;
  pro7Uuid?: string;
  /** Document name and cue count as stored, for telling a copy from a second reference to one document. */
  name: string;
  cueCount: number;
  /** ProPresenter arrangement name (lower case) to ordo arrangement id. */
  arrangementNames: Map<string, string>;
  /** ProPresenter arrangement UUID to ordo arrangement id. */
  arrangementIds: Map<string, string>;
};

/**
 * A large library is decoded in batches of `.pro` documents, each a separate call (the hub runs each on a
 * worker with a bounded heap): `phase: 'documents'` decodes the `.pro` files in `files` against the
 * documents of earlier batches (`refs`), `phase: 'playlists'` reads only the playlist documents against
 * every document decoded before. The media placeholders of all batches are keyed by path, so their union
 * is the library's media list. Without options one call does everything.
 */
export type Pro7ImportOptions = {
  refs?: Pro7PresRef[];
  phase?: 'all' | 'documents' | 'playlists';
  exportCompat?: boolean;
  /** 0.16.0 SO-3: keep slide labels, hot keys and group colours. Absent: `PRO7_KEEP_ON`. */
  keep?: boolean;
  /** 0.16.0 SO-1/SO-3: a playlist header becomes a header item (with `keep`). Absent: `PLAYLIST_HEADERS_ON`. */
  headers?: boolean;
};

/** Prefix of placeholder media ids inside imported entities; see `remapMediaIds`. */
export const PRO7_MEDIA_PREFIX = 'pro7media:';

const MEDIA_EXT =
  /\.(mp4|m4v|mov|webm|mkv|avi|mpg|mpeg|jpe?g|png|gif|bmp|tiff?|heic|webp|wav|mp3|aac|m4a|flac|ogg|aiff?)$/i;

/** The directory part of an import path ('' at the root). */
function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

function basename(p: string): string {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(i + 1) : p;
}

function stripExt(p: string): string {
  return p.replace(/\.[^./]+$/, '');
}

function uuidOf(u: Msg | undefined): string | undefined {
  const s = u?.string;
  return typeof s === 'string' && s ? s.toUpperCase() : undefined;
}

function normalizeUrlPath(raw: string): string {
  let p = raw.replace(/^file:\/\/(localhost)?/i, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    // keep as-is
  }
  // Windows: `C:\Users\...` and `file:///C:/Users/...` both become `/Users/...`.
  return p.replace(/\\/g, '/').replace(/^\/?[a-zA-Z]:\//, '/');
}

/**
 * Every path a ProPresenter URL may point at, best first: the absolute path of the exporting machine,
 * then `local.path` (relative to a well-known root: the bundle itself for ROOT_CURRENT_RESOURCE, the user's
 * home or Downloads otherwise; what ProPresenter itself resolves by), then a relative path. A bundle
 * exported on another Mac keeps an absolute path that no longer exists while `local.path` still does.
 */
export function pro7UrlPaths(url: Msg | undefined): string[] {
  if (!url) return [];
  const local = url.local as Msg | undefined;
  const out: string[] = [];
  for (const raw of [url.absoluteString, local?.path, url.relativePath]) {
    if (typeof raw !== 'string' || !raw) continue;
    const p = normalizeUrlPath(raw);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/** The file path a ProPresenter URL points at (the first of `pro7UrlPaths`). */
export function pro7UrlPath(url: Msg | undefined): string | undefined {
  return pro7UrlPaths(url)[0];
}

/** Locates media files in the import file map: exact relative path, then path suffix, then basename. */
class MediaResolver {
  private byLower = new Map<string, string>();
  private byBase = new Map<string, string[]>();
  readonly found = new Map<string, string>();
  constructor(files: Map<string, Uint8Array>) {
    for (const path of files.keys()) {
      this.byLower.set(path.toLowerCase(), path);
      const b = basename(path).toLowerCase();
      const list = this.byBase.get(b) ?? [];
      list.push(path);
      this.byBase.set(b, list);
    }
  }
  /**
   * Returns a placeholder id for the media, or undefined if the file is not in the import. `paths` are the
   * candidates from `pro7UrlPaths`, tried in order: exact entry, then the longest path suffix, then (for
   * every candidate) the bare file name. A file name that several entries share is taken only when one of
   * them sits next to the referencing document (`near`); otherwise it is left unresolved rather than
   * guessed, since every song folder of a library tends to have its own `background.jpg`.
   */
  resolve(paths: string | string[] | undefined, log: (m: string) => void, near?: string): string | undefined {
    const cands = (Array.isArray(paths) ? paths : paths ? [paths] : [])
      .map((p) => p.replace(/^\/+/, ''))
      .filter(Boolean);
    if (cands.length === 0) return undefined;
    for (const norm of cands) {
      const key = PRO7_MEDIA_PREFIX + norm;
      if (this.found.has(key)) return key;
    }
    let hit: string | undefined;
    let chosen = cands[0]!;
    for (const norm of cands) {
      const lower = norm.toLowerCase();
      hit = this.byLower.get(lower);
      if (!hit) {
        // Longest relative suffix that matches an entry ("Media/Assets/x.mp4" inside "Library/Media/Assets/x.mp4").
        const segs = lower.split('/');
        for (let i = Math.max(1, segs.length - MEDIA_SUFFIX_SEGMENTS); i < segs.length - 1 && !hit; i++) {
          const suffix = segs.slice(i).join('/');
          for (const [k, v] of this.byLower) {
            if (k === suffix || k.endsWith('/' + suffix)) {
              hit = v;
              break;
            }
          }
        }
      }
      if (hit) {
        chosen = norm;
        break;
      }
    }
    if (!hit) {
      const nearDir = near ? dirname(near).toLowerCase() : undefined;
      for (const norm of cands) {
        const list = this.byBase.get(basename(norm.toLowerCase()));
        if (!list || list.length === 0) continue;
        chosen = norm;
        if (list.length === 1) hit = list[0];
        else {
          const sameDir =
            nearDir !== undefined ? list.filter((c) => dirname(c).toLowerCase() === nearDir) : [];
          if (sameDir.length === 1) hit = sameDir[0];
          else {
            log(
              `media "${basename(norm)}" matches ${list.length} files by name and none next to the document; not linked`,
            );
            return undefined;
          }
        }
        break;
      }
    }
    if (!hit) {
      log(`media file not found in import: ${cands[0]}`);
      return undefined;
    }
    const key = PRO7_MEDIA_PREFIX + chosen;
    this.found.set(key, hit);
    return key;
  }
}

/**
 * A short form for a group name ordo does not know: initials of a multi-word name, else the first two
 * letters (`COPYRIGHT` → `CO`, `BLANK` → `BL`), never the single letter a known label uses (`C`, `B`).
 */
function initials(label: string): string {
  const words = label.split(/[\s\-_/]+/).filter(Boolean);
  const num = /(\d+)$/.exec(label)?.[1] ?? '';
  const alpha = words.filter((w) => !/^\d+$/.test(w));
  let letters =
    alpha.length >= 2
      ? alpha
          .map((w) => w[0]!.toUpperCase())
          .join('')
          .slice(0, 3)
      : (alpha[0] ?? label)
          .replace(/[^\p{L}\p{N}]/gu, '')
          .slice(0, 2)
          .toUpperCase();
  if (!letters) letters = 'X';
  return letters + num;
}

/** Section label and short form for a ProPresenter group name; unknown labels are kept as typed. */
export function sectionLabelFor(name: string | undefined): { label: string; short: string; known: boolean } {
  const raw = (name ?? '').trim();
  if (!raw) return { label: 'Slides', short: 'S', known: false };
  const p = parseSectionLabel(raw);
  if (p) return { ...p, known: true };
  return { label: raw, short: initials(raw), known: false };
}

const DASH_STYLE: Record<string, LineDash> = {
  STYLE_SOLID_LINE: 'solid',
  STYLE_SQUARE_DASH: 'dot',
  STYLE_SHORT_DASH: 'dash',
  STYLE_LONG_DASH: 'longDash',
};

/**
 * 0.16.0 SO-3: a ProPresenter hot key as a stored combo, or undefined. An unsupported key is counted as skipped; a
 * key the operator's default keymap or the editor already uses is kept (round trip) and said once.
 */
function keptHotKey(ctx: Ctx, hk: Msg | undefined, where: string): string | undefined {
  if (!hk?.code || hk.code === 'KEY_CODE_UNKNOWN') return undefined;
  const combo = pro7KeyCombo(hk.code);
  if (!combo) {
    skip(ctx, 'hot keys (unsupported key)');
    return undefined;
  }
  if (!usableHotKey(combo, DEFAULT_KEYMAP))
    note(
      ctx,
      'info',
      `hot key ${combo} on "${where.slice(0, 100)}" clashes with the operator key map; it does nothing`,
    );
  return combo;
}

/** A rectangle, ellipse or polygon/bezier geometry with a solid fill, gradient and/or a stroke. */
function shapeObjectFrom(el: Msg, size: SlideSize, ctx: Ctx): ShapeObject | null {
  const box = scaleBox(el.bounds, size, el.rotation ?? 0);
  const pathInfo = shapeGeomFromPath(el.path as Msg | undefined, box);
  if (!pathInfo) return null;
  const { shape, radius, geom } = pathInfo;

  const fillMsg = el.fill as Msg | undefined;
  const strokeMsg = el.stroke as Msg | undefined;
  const gradient = fillMsg?.enable && fillMsg.gradient ? gradientFrom(fillMsg.gradient as Msg) : undefined;
  const fill = fillMsg?.enable ? (colorOf(fillMsg.color) ?? gradient?.stops[0]?.color) : undefined;
  const scale = slideScale(size).s;
  const stroke =
    strokeMsg?.enable && typeof strokeMsg.width === 'number' && strokeMsg.width > 0
      ? {
          width: Math.round(strokeMsg.width * scale * 100) / 100,
          color: colorOf(strokeMsg.color) ?? { r: 0, g: 0, b: 0, a: 1 },
        }
      : undefined;
  if (!fill && !stroke && !gradient) return null;

  const shadow = shadowOf(el.shadow as Msg | undefined, scale);
  const dashStyle = strokeMsg?.style ? DASH_STYLE[strokeMsg.style as string] : undefined;
  const dash = dashStyle && dashStyle !== 'solid' ? dashStyle : undefined;
  const feather = el.feather as Msg | undefined;
  const softEdge =
    feather?.enable && typeof feather.radius === 'number' && feather.radius > 0
      ? Math.round(feather.radius * Math.min(box.w, box.h) * 0.5 * 100) / 100
      : undefined;
  const fm = el.flipMode as string | number | undefined;
  const flipH = fm === 'FLIP_MODE_HORIZONTAL' || fm === 'FLIP_MODE_BOTH' || fm === 2 || fm === 3;
  const flipV = fm === 'FLIP_MODE_VERTICAL' || fm === 'FLIP_MODE_BOTH' || fm === 1 || fm === 3;

  const obj: ShapeObject = {
    id: newId(),
    type: 'shape',
    box,
    shape,
    opacity: opacityOf(el, ctx),
    radius,
    ...(geom ? { geom } : {}),
    ...(fill ? { fill } : {}),
    ...(gradient ? { gradient } : {}),
    ...(stroke ? { stroke } : {}),
    ...(shadow ? { shadow } : {}),
    ...(dash ? { dash } : {}),
    ...(softEdge && softEdge > 0 ? { softEdge } : {}),
    ...(flipH ? { flipH: true } : {}),
    ...(flipV ? { flipV: true } : {}),
  };
  return obj;
}

function imageObjectFrom(el: Msg, size: SlideSize, ctx: Ctx): ImageObject | null {
  const mediaMsg = (el.fill as Msg | undefined)?.media as Msg | undefined;
  const paths = pro7UrlPaths(mediaMsg?.url);
  const path = paths[0];
  if (!path) return null;
  if (mediaMsg && ['liveVideo', 'webContent', 'audio'].includes(mediaElementKind(mediaMsg))) {
    skip(ctx, 'live video, web and audio elements');
    return null;
  }
  const id = ctx.media.resolve(paths, (m) => note(ctx, 'warn', m), ctx.item);
  if (!id) return null;
  const drawing = ((mediaMsg?.image ?? mediaMsg?.video) as Msg | undefined)?.drawing as Msg | undefined;
  const sb = drawing?.scaleBehavior as string | number | undefined;
  const scale = slideScale(size).s;
  const box = scaleBox(el.bounds, size, el.rotation ?? 0);
  const shadow = shadowOf(el.shadow as Msg | undefined, scale);
  const feather = el.feather as Msg | undefined;
  const softEdge =
    feather?.enable && typeof feather.radius === 'number' && feather.radius > 0
      ? Math.round(feather.radius * Math.min(box.w, box.h) * 0.5 * 100) / 100
      : undefined;
  const fm = el.flipMode as string | number | undefined;
  const flipH = fm === 'FLIP_MODE_HORIZONTAL' || fm === 'FLIP_MODE_BOTH' || fm === 2 || fm === 3;
  const flipV = fm === 'FLIP_MODE_VERTICAL' || fm === 'FLIP_MODE_BOTH' || fm === 1 || fm === 3;

  const pathInfo = shapeGeomFromPath(el.path as Msg | undefined, box);
  let radius = 0;
  let mask: ShapeGeom | undefined;
  if (pathInfo?.isNonRect) {
    if (pathInfo.radius > 0) {
      radius = pathInfo.radius;
    }
    if (pathInfo.shape === 'ellipse') {
      mask = { preset: 'ellipse' };
    } else if (pathInfo.geom) {
      mask = pathInfo.geom;
    }
  }

  let fit: 'contain' | 'cover' | 'stretch' =
    sb === 'SCALE_BEHAVIOR_FILL' || sb === 1
      ? 'cover'
      : sb === 'SCALE_BEHAVIOR_STRETCH' || sb === 2
        ? 'stretch'
        : 'contain';
  let crop: ImageCrop | undefined;

  const cropEnable = Boolean(drawing?.cropEnable ?? drawing?.crop_enable);
  const cropInsets = (drawing?.cropInsets ?? drawing?.crop_insets) as Msg | undefined;
  const customImageBounds = (drawing?.customImageBounds ?? drawing?.custom_image_bounds) as Msg | undefined;

  if (cropEnable && cropInsets) {
    let rawL = Number(cropInsets.left ?? 0);
    let rawT = Number(cropInsets.top ?? 0);
    let rawR = Number(cropInsets.right ?? 0);
    let rawB = Number(cropInsets.bottom ?? 0);
    const naturalSize = (drawing?.naturalSize ?? drawing?.natural_size) as Msg | undefined;
    const nw = Number(naturalSize?.width ?? 0);
    const nh = Number(naturalSize?.height ?? 0);
    if ((rawL > 1 || rawR > 1 || rawT > 1 || rawB > 1) && nw > 0 && nh > 0) {
      rawL /= nw;
      rawR /= nw;
      rawT /= nh;
      rawB /= nh;
    }
    const l = Math.max(0, Math.min(0.99, rawL));
    const t = Math.max(0, Math.min(0.99, rawT));
    const r = Math.max(0, Math.min(0.99, rawR));
    const b = Math.max(0, Math.min(0.99, rawB));
    const cl = Math.round(l * 10000) / 10000;
    const ct = Math.round(t * 10000) / 10000;
    const cr = Math.round(r * 10000) / 10000;
    const cb = Math.round(b * 10000) / 10000;
    if (cl + cr < 0.99 && ct + cb < 0.99 && (cl > 0 || ct > 0 || cr > 0 || cb > 0)) {
      crop = { l: cl, t: ct, r: cr, b: cb };
    }
  } else if ((sb === 'SCALE_BEHAVIOR_CUSTOM' || sb === 3) && customImageBounds) {
    const cw = Number((customImageBounds.size as Msg | undefined)?.width ?? 0);
    const ch = Number((customImageBounds.size as Msg | undefined)?.height ?? 0);
    const cx = Number((customImageBounds.origin as Msg | undefined)?.x ?? 0);
    const cy = Number((customImageBounds.origin as Msg | undefined)?.y ?? 0);
    const eb = el.bounds as Msg | undefined;
    const ew = Number((eb?.size as Msg | undefined)?.width ?? 0);
    const eh = Number((eb?.size as Msg | undefined)?.height ?? 0);
    if (cw > 0 && ch > 0 && ew > 0 && eh > 0) {
      const rawL = -cx / cw;
      const rawT = -cy / ch;
      const rawR = 1 - (ew - cx) / cw;
      const rawB = 1 - (eh - cy) / ch;
      const inRange = (v: number) => Number.isFinite(v) && v >= -10 && v <= 0.99;
      if (
        inRange(rawL) &&
        inRange(rawT) &&
        inRange(rawR) &&
        inRange(rawB) &&
        rawL + rawR < 0.99 &&
        rawT + rawB < 0.99
      ) {
        fit = 'stretch';
        crop = {
          l: Math.round(rawL * 10000) / 10000,
          t: Math.round(rawT * 10000) / 10000,
          r: Math.round(rawR * 10000) / 10000,
          b: Math.round(rawB * 10000) / 10000,
        };
      }
    }
  }

  return {
    id: newId(),
    type: 'image',
    box,
    mediaId: id,
    ...(mediaMsg && mediaElementKind(mediaMsg) === 'video' ? { play: playOf(id, mediaMsg) } : {}),
    fit,
    opacity: opacityOf(el, ctx),
    radius,
    ...(crop ? { crop } : {}),
    ...(mask ? { mask } : {}),
    ...(shadow ? { shadow } : {}),
    ...(softEdge && softEdge > 0 ? { softEdge } : {}),
    ...(flipH ? { flipH: true } : {}),
    ...(flipV ? { flipV: true } : {}),
  };
}

/**
 * What was skipped although people would have seen or heard it, or the operator reads it: a warning, which the
 * import card shows. The rest (macros, looks, stage layouts, transitions) is only in the log. A new `skip` of
 * content belongs here: pictures, playlist headers and playlist slots were each lost for months behind an 'info'.
 */
const LOST = new Set([
  'audio cues',
  'live video cues',
  'live video, web and audio elements',
  'additional media actions on one slide',
  'additional videos on one slide (shown still)',
  'media without a file',
  'props',
  'prop slides',
  'messages',
  'external presentations',
  'presentation document actions',
  'shapes',
  'presentation notes',
  'unknown actions',
  'links to an element that is not on the slide (the text is as last saved)',
]);

const SKIPPED_ACTIONS: Record<string, string> = {
  ACTION_TYPE_STAGE_LAYOUT: 'stage layouts',
  ACTION_TYPE_TIMER: 'timers',
  ACTION_TYPE_COMMUNICATION: 'communication actions',
  ACTION_TYPE_CLEAR: 'clear actions',
  ACTION_TYPE_PROP: 'props',
  ACTION_TYPE_MASK: 'masks',
  ACTION_TYPE_MESSAGE: 'messages',
  ACTION_TYPE_SOCIAL_MEDIA: 'social media actions',
  ACTION_TYPE_MULTISCREEN: 'multiscreen actions',
  ACTION_TYPE_PRESENTATION_DOCUMENT: 'presentation document actions',
  ACTION_TYPE_PROP_SLIDE: 'prop slides',
  ACTION_TYPE_EXTERNAL_PRESENTATION: 'external presentations',
  ACTION_TYPE_AUDIENCE_LOOK: 'looks',
  ACTION_TYPE_AUDIO_INPUT: 'audio routing',
  ACTION_TYPE_AUDIO_BIN_PLAYLIST: 'audio bin playlists',
  ACTION_TYPE_MEDIA_BIN_PLAYLIST: 'media bin playlists',
  ACTION_TYPE_SLIDE_DESTINATION: 'slide destinations',
  ACTION_TYPE_MACRO: 'macros',
  ACTION_TYPE_CLEAR_GROUP: 'clear groups',
};

function actionKind(a: Msg): string {
  if (typeof a.type === 'string' && a.type !== 'ACTION_TYPE_UNKNOWN') return a.type;
  if (a.slide) return 'ACTION_TYPE_PRESENTATION_SLIDE';
  if (a.media) return 'ACTION_TYPE_MEDIA';
  if (a.macro) return 'ACTION_TYPE_MACRO';
  if (a.timer) return 'ACTION_TYPE_TIMER';
  if (a.stage) return 'ACTION_TYPE_STAGE_LAYOUT';
  if (a.audienceLook) return 'ACTION_TYPE_AUDIENCE_LOOK';
  if (a.clear) return 'ACTION_TYPE_CLEAR';
  if (a.prop) return 'ACTION_TYPE_PROP';
  if (a.message) return 'ACTION_TYPE_MESSAGE';
  return 'ACTION_TYPE_UNKNOWN';
}

/**
 * The kind of media an action or fill refers to. The element's `TypeProperties` oneof is authoritative;
 * the action's own `MediaType` playback oneof is a fallback (ProPresenter's exports put an empty `audio`
 * block on image actions, so it cannot be trusted on its own).
 */
export function mediaElementKind(
  m: Msg,
): 'image' | 'video' | 'audio' | 'liveVideo' | 'webContent' | 'unknown' {
  const el = (m.element ?? m) as Msg;
  for (const k of ['image', 'video', 'audio', 'liveVideo', 'webContent'] as const) if (el[k]) return k;
  if (m.element) for (const k of ['image', 'video', 'audio', 'liveVideo'] as const) if (m[k]) return k;
  return 'unknown';
}

/**
 * How a video or sound plays. ProPresenter writes it on the media element (`transport`, `video.endBehavior`) and
 * leaves the action's own playback block empty; the block is read only where the element says nothing.
 */
function playbackOf(m: Msg): { loop: boolean; onEnd?: 'black'; muted: boolean } {
  const el = (m.element ?? m) as Msg;
  const own = (el.video ?? el.audio) as Msg | undefined;
  const action = (m.element ? (m.video ?? m.audio) : undefined) as Msg | undefined;
  const behavior = own?.transport?.playbackBehavior ?? action?.playbackBehavior;
  const end = String(own?.video?.endBehavior ?? action?.endBehavior ?? '');
  // A volume of zero is left out of the file: an audio block without one is silent.
  const sound = own?.audio as Msg | undefined;
  return {
    loop: behavior === 'PLAYBACK_BEHAVIOR_LOOP',
    ...(/_(BLACK|CLEAR)$/.test(end) ? { onEnd: 'black' as const } : {}),
    muted: !!sound && !(sound.volume > 0),
  };
}

/** The clip of a slide's video object: it starts with the slide and, unlike a background, is heard. */
function playOf(mediaId: string, m: Msg): NonNullable<ImageObject['play']> {
  const { loop, onEnd, muted } = playbackOf(m);
  return { mediaId, start: 'auto', loop, ...(onEnd ? { onEnd } : {}), ...(muted ? { muted } : {}) };
}

/** Every ProPresenter text box carries a visibility link; only a link that replaces the words matters. */
const contentLinks = (se: Msg) => ((se.dataLinks ?? []) as Msg[]).filter((l) => !l.visibilityLink);

/** A visibility link that shows its element by a timer, which ordo cannot follow. */
const timerShows = (l: Msg) =>
  ((l.visibilityLink?.conditions ?? []) as Msg[]).some((c) => !!c.timerVisibility);

/**
 * The words a data link gives an element, or null for its own. ProPresenter keeps the element's own text as it
 * last was, which is often another service's.
 */
function linkedTextOf(se: Msg, sources: LinkSources, ctx: Ctx): LinkedText | null {
  const links = contentLinks(se);
  const toElement = links.find((l) => l.alternateText)?.alternateText as Msg | undefined;
  if (!toElement) {
    if (links.length) approx(ctx, 'linked text (timers, clocks, stage data) imported as last saved');
    return null;
  }
  const link = sources.resolve(toElement);
  if (link)
    approx(ctx, 'text linked to another element imported as a copy (later changes to it do not follow)');
  else skip(ctx, 'links to an element that is not on the slide (the text is as last saved)');
  return link;
}

/** The schema's 1000 objects of a slide, less a backdrop and the shape an element's box adds. */
const SLIDE_OBJECTS_MAX = 998;

/** Map one cue to a slide (null when the cue has no slide). Background media from media actions. */
function slideFromCue(cue: Msg, ctx: Ctx, docBackground?: Msg): Slide | null {
  if (cue.isEnabled === false) {
    skip(ctx, 'disabled cues');
    return null;
  }
  const cueName = typeof cue.name === 'string' ? cue.name.trim() : '';
  if (cueName && !ctx.keep) skip(ctx, 'slide labels');
  let base: Msg | undefined;
  let notes: string | undefined;
  let backgroundMediaId: string | undefined;
  let foreground: { id: string; media: Msg } | undefined;
  let hasTransition = false;
  const macros: { uuid: string; name: string }[] = [];
  let plays: Pro7MusicRef | undefined;
  let silences = false;
  const midi: MidiCue[] = [];
  let clears = false;
  let timer: Pro7Timer | undefined;
  for (const a of (cue.actions ?? []) as Msg[]) {
    if (a.isEnabled === false) continue;
    const kind = actionKind(a);
    if (kind === 'ACTION_TYPE_CLEAR') {
      // No target written means CLEAR_TARGET_LAYER_ALL (the enum's zero value).
      const target =
        ((a.clear as Msg | undefined)?.targetLayer as string | undefined) ?? 'CLEAR_TARGET_LAYER_ALL';
      if (target === 'CLEAR_TARGET_LAYER_ALL' || target === 'CLEAR_TARGET_LAYER_BACKGROUND') clears = true;
      if (clearsMusic(a)) silences = true;
    } else if (kind === 'ACTION_TYPE_CLEAR_GROUP') {
      // What a clear group clears is defined outside the document; its name is all there is to go by.
      const name = String(
        ((a.clearGroup as Msg | undefined)?.identification as Msg | undefined)?.parameterName ?? '',
      );
      if (/\b(all|background|media)\b/i.test(name)) clears = true;
    }
    if (kind === 'ACTION_TYPE_PRESENTATION_SLIDE') {
      const ps = (a.slide as Msg | undefined)?.presentation as Msg | undefined;
      if (ps?.baseSlide && !base) {
        base = ps.baseSlide;
        if (ps.notes?.rtfData?.length) {
          const t = parseRtf(ps.notes.rtfData as Uint8Array).text;
          if (t.trim()) notes = t;
        }
        if (ps.transition) hasTransition = true;
      } else if ((a.slide as Msg | undefined)?.prop) skip(ctx, 'prop slides');
      continue;
    }
    if (
      kind === 'ACTION_TYPE_MEDIA' ||
      kind === 'ACTION_TYPE_BACKGROUND_MEDIA' ||
      kind === 'ACTION_TYPE_FOREGROUND_MEDIA'
    ) {
      const m = a.media as Msg | undefined;
      if (!m) continue;
      // What the media is comes from the element (its `image`/`video`/`audio` properties), not from the
      // action's playback settings: ProPresenter writes an empty `audio` playback block on image actions.
      const kind = mediaElementKind(m);
      if (kind === 'audio') {
        skip(ctx, 'audio cues');
        continue;
      }
      if (kind === 'liveVideo' || kind === 'webContent') {
        skip(ctx, 'live video cues');
        continue;
      }
      const paths = pro7UrlPaths((m.element as Msg | undefined)?.url);
      const path = paths[0];
      if (!path) {
        skip(ctx, 'media without a file');
        continue;
      }
      // A foreground video is watched and heard once; ordo's backgrounds are silent and loop. It becomes the
      // slide's video. (A foreground picture looks the same as the background.)
      if (m.layerType === 'LAYER_TYPE_FOREGROUND' && kind === 'video' && !foreground) {
        const id = ctx.media.resolve(paths, (msg) => note(ctx, 'warn', msg), ctx.item);
        if (id) foreground = { id, media: m };
        continue;
      }
      if (backgroundMediaId) {
        skip(ctx, 'additional media actions on one slide');
        continue;
      }
      if (m.layerType === 'LAYER_TYPE_FOREGROUND') {
        note(ctx, 'info', `foreground media ${basename(path)} imported as the slide background`);
      }
      backgroundMediaId = ctx.media.resolve(paths, (msg) => note(ctx, 'warn', msg), ctx.item);
      continue;
    }
    if (kind === 'ACTION_TYPE_MACRO') {
      const macro = macroOf(a);
      if (macro) macros.push(macro);
    }
    if (kind === 'ACTION_TYPE_AUDIO_BIN_PLAYLIST') {
      plays = musicOf(a) ?? plays;
      // Whether ordo starts it is known only with the playlist: the hub says so.
      if (plays) continue;
    }
    const counts = kind === 'ACTION_TYPE_TIMER' ? timerOf(a) : undefined;
    if (counts && !timer) {
      timer = counts;
      continue;
    }
    // A MIDI command on the slide itself is the slide's own trigger.
    const cueOut = kind === 'ACTION_TYPE_COMMUNICATION' ? midiCueOf(a) : undefined;
    if (cueOut && midi.length < MIDI_CUES_MAX) {
      midi.push(cueOut);
      continue;
    }
    const what = SKIPPED_ACTIONS[kind];
    skip(ctx, what ?? 'unknown actions');
  }
  if (!base && !backgroundMediaId && !foreground) {
    skip(ctx, 'cues with nothing to show');
    return null;
  }
  if (hasTransition) skip(ctx, 'per-slide transitions');
  const sizeMsg = base?.size as Msg | undefined;
  const size: SlideSize = {
    width: sizeMsg?.width > 0 ? sizeMsg!.width : LOGICAL_WIDTH,
    height: sizeMsg?.height > 0 ? sizeMsg!.height : LOGICAL_HEIGHT,
  };
  const objects: SlideObject[] = [];
  let lyricObjectId: string | undefined;
  /** The lyrics are the first text that is the slide's own; a copy of another element's words is a stand-in. */
  let lyricIsCopy = false;
  const elements = (base?.elements ?? []) as Msg[];
  const sources = new LinkSources(elements);
  for (const se of elements) {
    const el = se.element as Msg | undefined;
    if (!el) continue;
    if (objects.length >= SLIDE_OBJECTS_MAX) {
      approx(ctx, 'rearmost elements on slides exceeding the element limit were left out');
      break;
    }
    if (se.buildIn || se.buildOut || (se.childBuilds?.length ?? 0) > 0) skip(ctx, 'builds and animations');
    if (el.hidden) {
      skip(ctx, 'hidden elements');
      continue;
    }
    if (((se.dataLinks ?? []) as Msg[]).some(timerShows))
      approx(ctx, 'elements shown only while a timer runs or ends imported as always shown');
    if ((el.fill as Msg | undefined)?.enable && el.fill.backgroundEffect)
      skip(ctx, 'background blur behind elements');
    const link = linkedTextOf(se, sources, ctx);
    // A picture is an element whose fill is media. ProPresenter gives most elements a text block too,
    // usually empty: the picture is kept, and the text only when it has words.
    const hasMedia = !!(el.fill as Msg | undefined)?.media;
    if (hasMedia) {
      const io = imageObjectFrom(el, size, ctx);
      if (io) objects.push(io);
    }
    if (el.text?.rtfData?.length || link) {
      const to = textObjectFrom(el, size, ctx, {
        link,
        scroller: se.textScroller as Msg | undefined,
        live: !link && contentLinks(se).length > 0,
      });
      const fillMsg = el.fill as Msg | undefined;
      const strokeMsg = el.stroke as Msg | undefined;
      const maskEnabled = !!(el.textLineMask as Msg | undefined)?.enabled;
      if (to) {
        objects.push(to);
        const hasBoxPaint =
          !hasMedia && (fillMsg?.enable || (strokeMsg?.enable && (strokeMsg.width ?? 0) > 0));
        if (hasBoxPaint && !maskEnabled) {
          const so = shapeObjectFrom(el, size, ctx);
          if (so) objects.push(so);
        }
        if (!lyricObjectId || (lyricIsCopy && !link)) {
          lyricObjectId = to.id;
          lyricIsCopy = !!link;
        }
        continue;
      }
      if (hasMedia) {
        continue;
      }
      if (!maskEnabled && (fillMsg?.enable || strokeMsg?.enable)) {
        const so = shapeObjectFrom(el, size, ctx);
        if (so) objects.push(so);
        else skip(ctx, 'shapes');
        continue;
      }
      skip(ctx, 'empty text elements');
      continue;
    }
    if (hasMedia) continue;
    if (el.text) {
      // A text box with no RTF at all (an emptied placeholder or a template box): nothing to show.
      skip(ctx, 'empty text elements');
      continue;
    }
    const so = shapeObjectFrom(el, size, ctx);
    if (so) objects.push(so);
    else if (el.fill?.enable || el.stroke?.enable) skip(ctx, 'shapes');
  }
  // ProPresenter lists a slide's elements front to back (the first is on top); ordo draws its objects back
  // to front. (A full-screen picture listed after a verse sits behind it.)
  objects.reverse();
  // The slide's own colour (`drawsBackgroundColor`), else the presentation's background colour or gradient
  // (`Presentation.background`), is part of the slide, above the background media: a running background
  // picture or video is hidden behind it, as in ProPresenter. Drawn as a full-slide rectangle under every
  // other object and marked as the slide's background (`origin.role: 'bg'`, as a PowerPoint slide's solid
  // or gradient background), so ordo's background changes replace it: the editor's Replace background and a
  // playlist item's Background override (`Cue.backgroundOverride`) show the new picture instead of a slide
  // covered by the old colour.
  const fullSlide = scaleBox(
    { origin: { x: 0, y: 0 }, size: { width: size.width, height: size.height } },
    size,
    0,
  );
  const backdrop = (fill: Rgba, gradient?: Gradient): ShapeObject => ({
    id: newId(),
    type: 'shape',
    shape: 'rect',
    box: fullSlide,
    fill,
    ...(gradient ? { gradient } : {}),
    opacity: 1,
    radius: 0,
    origin: { src: 'pro7', role: 'bg' },
  });
  if (base?.drawsBackgroundColor) {
    const c = backdropColorOf(base.backgroundColor as Msg | undefined);
    if (c.a > 0) objects.unshift(backdrop(c));
  } else if (docBackground?.isEnabled) {
    if (docBackground.gradient) {
      const grad = gradientFrom(docBackground.gradient as Msg);
      if (grad?.stops[0]) objects.unshift(backdrop(grad.stops[0].color, grad));
    } else if (docBackground.color) {
      const c = backdropColorOf(docBackground.color as Msg | undefined);
      if (c.a > 0) objects.unshift(backdrop(c));
    }
  }
  if (foreground) {
    // A slide plays one video: the foreground one, over the slide, before one inside it.
    for (const o of objects)
      if (o.type === 'image' && o.play) {
        delete o.play;
        skip(ctx, 'additional videos on one slide (shown still)');
      }
    const drawing = (foreground.media.element as Msg).video?.drawing as Msg | undefined;
    const sb = drawing?.scaleBehavior;
    objects.push({
      id: newId(),
      type: 'image',
      box: fullSlide,
      mediaId: foreground.id,
      play: playOf(foreground.id, foreground.media),
      fit: sb === 'SCALE_BEHAVIOR_FILL' ? 'cover' : sb === 'SCALE_BEHAVIOR_STRETCH' ? 'stretch' : 'contain',
      opacity: 1,
      radius: 0,
    });
  }
  const slide: Slide = { id: newId(), objects };
  if (clears && !backgroundMediaId) ctx.clearsBackground.add(slide);
  if (midi.length) slide.midi = { kind: 'cues', cues: midi };
  if (timer) ctx.timers.push({ slideId: slide.id, timer });
  for (const m of macros) ctx.macros.push({ slideId: slide.id, ...m });
  if (plays || silences)
    ctx.music.push({
      slideId: slide.id,
      ...(plays ? { plays } : {}),
      ...(silences ? { clears: true as const } : {}),
    });
  if (lyricObjectId) slide.lyricObjectId = lyricObjectId;
  if (backgroundMediaId) slide.backgroundMediaId = backgroundMediaId;
  if (notes) slide.notes = notes;
  if (
    typeof cue.completionTime === 'number' &&
    cue.completionTime > 0 &&
    cue.completionActionType === 'COMPLETION_ACTION_TYPE_AFTER_TIME'
  ) {
    slide.durationMs = Math.round(cue.completionTime * 1000);
  }
  if (ctx.keep) {
    if (cueName) slide.label = cueName.slice(0, 200);
    const hk = keptHotKey(ctx, cue.hotKey as Msg | undefined, cueName || 'a slide');
    if (hk) slide.hotKey = hk;
  }
  return slide;
}

export type Pro7PresentationResult = {
  presentation: Presentation;
  /** ProPresenter UUID of the document (for playlists). */
  pro7Uuid?: string;
  /** Document name and cue count as stored, for telling a copy from a second reference to one document. */
  name: string;
  cueCount: number;
  /** ProPresenter arrangement UUID to ordo arrangement id. */
  arrangementIds: Map<string, string>;
  arrangementNames: Map<string, string>;
  /** The font families of its text. */
  fonts: Pro7FontUse[];
  macroUses: Pro7MacroUse[];
  musicUses: Pro7MusicUse[];
  timerUses: Pro7TimerUse[];
};

/** Map a decoded rv.data.Presentation to an ordo presentation. */
export function mapPresentation(
  doc: Msg,
  opts: {
    item: string;
    log: ImportLogEntry[];
    media: MediaResolver;
    fileName?: string;
    id?: string;
    exportCompat?: boolean;
    /** 0.16.0 SO-3; absent: `PRO7_KEEP_ON`. */
    keep?: boolean;
  },
): Pro7PresentationResult {
  const ctx: Ctx = {
    keep: opts.keep ?? PRO7_KEEP_ON,
    item: opts.item,
    log: opts.log,
    media: opts.media,
    skipped: new Map(),
    approximated: new Map(),
    fonts: new FontUsage(),
    cut: new Set(),
    byProPresenter: (doc.applicationInfo as Msg | undefined)?.application === 'APPLICATION_PROPRESENTER',
    clearsBackground: new WeakSet(),
    macros: [],
    music: [],
    timers: [],
  };
  const cuesById = new Map<string, Msg>();
  for (const c of (doc.cues ?? []) as Msg[]) {
    const id = uuidOf(c.uuid);
    if (id) cuesById.set(id, c);
  }
  const used = new Set<string>();
  const sections: Section[] = [];
  const sectionByGroup = new Map<string, string>();
  let knownLabels = 0;
  for (const cg of (doc.cueGroups ?? []) as Msg[]) {
    const group = (cg.group ?? {}) as Msg;
    const lbl = sectionLabelFor(group.name);
    if (lbl.known) knownLabels++;
    const slides: Slide[] = [];
    for (const cid of (cg.cueIdentifiers ?? []) as Msg[]) {
      const id = uuidOf(cid);
      if (!id) continue;
      const cue = cuesById.get(id);
      if (!cue) {
        note(ctx, 'warn', `group "${lbl.label}" references a missing cue ${id}`);
        continue;
      }
      // A cue listed twice (in one group or across groups) is one slide, at its first place.
      if (used.has(id)) continue;
      used.add(id);
      const s = slideFromCue(cue, ctx, doc.background as Msg | undefined);
      if (s) slides.push(s);
    }
    const section: Section = { id: newId(), label: lbl.label, short: lbl.short, slides };
    if (ctx.keep) {
      const c = colorOf(group.color as Msg | undefined);
      if (c) section.color = c;
      const hk = keptHotKey(ctx, group.hotKey as Msg | undefined, lbl.label);
      if (hk) section.hotKey = hk;
    }
    sections.push(section);
    const gid = uuidOf(group.uuid);
    if (gid) sectionByGroup.set(gid, section.id);
  }
  // Cues that belong to no group still become slides, in document order.
  const loose: Slide[] = [];
  for (const [id, cue] of cuesById) {
    if (used.has(id)) continue;
    const s = slideFromCue(cue, ctx, doc.background as Msg | undefined);
    if (s) loose.push(s);
  }
  if (loose.length) {
    sections.push({ id: newId(), label: 'Slides', short: 'S', slides: loose });
    if (sections.length > 1) note(ctx, 'info', `${loose.length} slide(s) outside any group put in "Slides"`);
  }

  // Arrangements; ProPresenter's selected arrangement first so it is the default.
  const arrangementIds = new Map<string, string>();
  const arrangementNames = new Map<string, string>();
  const arrangements: Arrangement[] = [];
  const selected = uuidOf(doc.selectedArrangement);
  for (const a of (doc.arrangements ?? []) as Msg[]) {
    const sectionIds: string[] = [];
    for (const g of (a.groupIdentifiers ?? []) as Msg[]) {
      const gid = uuidOf(g);
      const sid = gid ? sectionByGroup.get(gid) : undefined;
      if (sid) sectionIds.push(sid);
      else note(ctx, 'warn', `arrangement "${a.name ?? ''}" references a missing group`);
    }
    const arr: Arrangement = { id: newId(), name: (a.name as string) || 'Arrangement', sectionIds };
    const pid = uuidOf(a.uuid);
    if (pid) arrangementIds.set(pid, arr.id);
    if (arr.name && !arrangementNames.has(arr.name.toLowerCase()))
      arrangementNames.set(arr.name.toLowerCase(), arr.id);
    if (pid && pid === selected) arrangements.unshift(arr);
    else arrangements.push(arr);
  }
  if (arrangements.length === 0) {
    arrangements.push({ id: newId(), name: 'Default', sectionIds: sections.map((s) => s.id) });
  }

  // Background media keeps running from the slide that starts it until a slide clears it or starts another
  // (in the document's slide order): each slide gets the background it would show in ProPresenter.
  const allSlides = sections.flatMap((s) => s.slides);
  let backgroundMediaId: string | undefined;
  if (!opts.exportCompat) {
    let running: string | undefined;
    for (const sl of allSlides) {
      if (sl.backgroundMediaId) running = sl.backgroundMediaId;
      else if (ctx.clearsBackground.has(sl)) {
        // Only a clear that stops something matters (a "Clear All" on the first slide clears nothing).
        if (running) sl.clearBackground = true;
        running = undefined;
      } else if (running) sl.backgroundMediaId = running;
    }
    // One background on every slide becomes the presentation background.
    const bgs = new Set(allSlides.map((s) => s.backgroundMediaId).filter((x): x is string => !!x));
    if (bgs.size === 1 && allSlides.length > 0 && allSlides.every((s) => s.backgroundMediaId)) {
      const [only] = bgs;
      backgroundMediaId = only;
      for (const s of allSlides) delete s.backgroundMediaId;
    }
  }
  if (doc.transition) skip(ctx, 'presentation transition');
  if (doc.timeline?.cues?.length || doc.timeline?.cuesV2?.length || doc.timeline?.audioAction)
    skip(ctx, 'timelines');
  // Every ProPresenter slide carries an empty chord-chart URL (platform only); only a real file counts.
  if (pro7UrlPath(doc.chordChart as Msg | undefined)) skip(ctx, 'chord charts');
  if (typeof doc.notes === 'string' && doc.notes.trim()) skip(ctx, 'presentation notes');

  const ccli = (doc.ccli ?? {}) as Msg;
  const rawDocName = typeof doc.name === 'string' ? doc.name.trim() : '';
  const docNameIsUntitled = !rawDocName || rawDocName.toLowerCase() === 'untitled';
  const songTitle = typeof ccli.songTitle === 'string' ? ccli.songTitle.trim() : '';
  const fileTitle = opts.fileName ? stripExt(basename(opts.fileName)) : '';
  const title =
    (!docNameIsUntitled ? rawDocName : undefined) || songTitle || fileTitle || rawDocName || 'Untitled';
  // ProPresenter's publisher field usually starts with the year already ("2012 Hillsong Music").
  const publisher = String(ccli.publisher ?? '').trim();
  const year = ccli.copyrightYear ? String(ccli.copyrightYear) : '';
  const copyright = (year && !publisher.startsWith(year) ? `${year} ${publisher}` : publisher).trim();
  const isSong = !!ccli.songNumber || (sections.length > 0 && knownLabels >= Math.ceil(sections.length / 2));
  const meta: Presentation['meta'] = { tags: [] };
  // Author and artist credits are both kept when they differ ("John Newton" / "Chris Tomlin").
  const credits = [ccli.author, ccli.artistCredits]
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter((x, i, arr) => x && arr.indexOf(x) === i);
  if (credits.length) meta.author = credits.join(' / ');
  if (ccli.songNumber) meta.ccli = String(ccli.songNumber);
  if (copyright) meta.copyright = copyright;
  const key =
    (doc.music as Msg | undefined)?.userMusicKey ||
    (doc.music as Msg | undefined)?.originalMusicKey ||
    doc.musicKey;
  if (typeof key === 'string' && key) meta.key = key;
  if (typeof doc.category === 'string' && doc.category) meta.tags.push(doc.category);

  const cut = allSlides.flatMap((s, i) => (s.objects.some((o) => ctx.cut.has(o.id)) ? [i + 1] : []));
  if (cut.length) note(ctx, 'info', cutNote(cut));
  for (const [what, count] of ctx.approximated) note(ctx, 'info', `${what} (${count})`);
  for (const [what, count] of ctx.skipped)
    note(ctx, LOST.has(what) ? 'warn' : 'info', `skipped ${what} (${count})`);

  const slideCount = allSlides.length;
  const presentation: Presentation = {
    id: opts.id ?? newId(),
    rev: 1,
    title,
    kind: isSong ? 'song' : 'slides',
    meta,
    sections,
    arrangements,
    source: { kind: 'pro7' },
    archived: false,
  };
  if (backgroundMediaId) presentation.backgroundMediaId = backgroundMediaId;
  sanitizePresentation(presentation);
  note(
    ctx,
    slideCount === 0 ? 'warn' : 'info',
    `imported "${title}": ${sections.length} section(s), ${slideCount} slide(s), ${arrangements.length} arrangement(s)`,
  );
  return {
    presentation,
    pro7Uuid: uuidOf(doc.uuid),
    name: typeof doc.name === 'string' ? doc.name.trim() : '',
    cueCount: Array.isArray(doc.cues) ? doc.cues.length : 0,
    arrangementIds,
    arrangementNames,
    fonts: ctx.fonts.list(),
    macroUses: ctx.macros.map((m) => ({ presentationId: presentation.id, ...m })),
    musicUses: ctx.music.map((m) => ({ presentationId: presentation.id, ...m })),
    timerUses: ctx.timers.map((t) => ({ presentationId: presentation.id, ...t })),
  };
}

/** The ordo id an imported document keeps across imports (ProPresenter UUIDs are stable). */
export function pro7PresentationId(uuid: string): string {
  return `pro7-${uuid.toLowerCase()}`;
}

/** As `pro7PresentationId`, for a playlist. */
export function pro7PlaylistId(uuid: string): string {
  return `pro7-playlist-${uuid.toLowerCase()}`;
}

/** Longer than any UUID ProPresenter writes: such a string is no id to keep. */
const UUID_MAX = 100;

/**
 * An id from a ProPresenter UUID: the same in every import, numbered when this import has it already. `used`: the ids it
 * has, with the last number each was given.
 */
function stableId(
  uuid: string | undefined,
  idOf: (uuid: string) => string,
  used: Map<string, number>,
): string {
  if (!uuid || uuid.length > UUID_MAX) return newId();
  const base = idOf(uuid);
  let n = used.get(base) ?? 0;
  let id = base;
  while (used.has(id)) id = `${base}-${++n}`;
  used.set(base, n || 1);
  if (id !== base) used.set(id, 1);
  return id;
}

/**
 * The day a playlist is for, from a name that begins with it: "20240107", "2024-01-07 Joint service". Only a year first
 * and a day that exists: 1/7/24 is January in one church and July in another.
 */
export function serviceDateOf(name: string): string | undefined {
  const m = /^\s*(\d{4})(-?)(\d{2})\2(\d{2})(?!\d)/.exec(name);
  if (!m) return undefined;
  const iso = `${m[1]}-${m[3]}-${m[4]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  // Some engines read February 30 as March 1.
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : undefined;
}

function looksLikePresentation(doc: Msg): boolean {
  return Array.isArray(doc.cues) || Array.isArray(doc.cueGroups) || typeof doc.name === 'string';
}

/** Is this file (by path) a playlist document candidate, as `importPro7` decides it? */
export function isPlaylistCandidate(path: string): boolean {
  const lower = path.toLowerCase();
  const base = basename(lower);
  if (lower.endsWith('.pro') || MEDIA_EXT.test(lower)) return false;
  if (base === 'data' || lower.endsWith('.proplaylist')) return true;
  if (isPro7AudioFile(lower)) return true;
  // Library playlist documents live in ProPresenter/Playlists/<name> without an extension.
  return /(^|\/)playlists\/[^/]+$/.test(lower) && !base.includes('.');
}

type PresRef = Pro7PresRef;

/**
 * Import a ProPresenter 7 library or export from its files: `.pro` documents, playlist documents (library
 * `Playlists/*` files or the `data` file inside a `.proPlaylist` bundle) and the media they reference.
 * With `opts` one batch of a larger import (see `Pro7ImportOptions`).
 */
export function importPro7(files: Map<string, Uint8Array>, opts: Pro7ImportOptions = {}): Pro7ImportResult {
  const phase = opts.phase ?? 'all';
  const log: ImportLogEntry[] = [{ level: 'info', message: `ProPresenter 7 proto ${PRO7_PROTO_VERSION}` }];
  const media = new MediaResolver(files);
  const presentations: Presentation[] = [];
  const refs: PresRef[] = [...(opts.refs ?? [])];
  const fonts = new FontUsage();
  const macroUses: Pro7MacroUse[] = [];
  const musicUses: Pro7MusicUse[] = [];
  const timerUses: Pro7TimerUse[] = [];
  const music: Pro7Music[] = [];
  const paths = [...files.keys()].sort();

  for (const path of paths) {
    if (phase === 'playlists' || !/\.pro$/i.test(path)) continue;
    const item = basename(path);
    try {
      const doc = decodeAs('rv.data.Presentation', files.get(path)!);
      if (!looksLikePresentation(doc)) {
        log.push({ level: 'error', item, message: 'not a ProPresenter 7 presentation' });
        continue;
      }
      // The same document can appear twice (library folder and a .proPlaylist bundle): import it once.
      // A copied document keeps its UUID in ProPresenter, so the name and cue count must match too.
      const docUuid = uuidOf(doc.uuid as Msg | undefined);
      const sameUuid = docUuid ? refs.filter((r) => r.pro7Uuid === docUuid) : [];
      const cueCount = Array.isArray(doc.cues) ? doc.cues.length : 0;
      const name = typeof doc.name === 'string' ? doc.name.trim() : '';
      const dup = sameUuid.find((r) => r.name === name && r.cueCount === cueCount);
      if (dup) {
        log.push({ level: 'info', item, message: `same document as ${basename(dup.path)}; imported once` });
        refs.push({ ...dup, path });
        continue;
      }
      if (sameUuid.length > 0) {
        const other = sameUuid.find((r) => r.name === name) ?? sameUuid[0]!;
        log.push({
          level: 'warn',
          item,
          message:
            `same ProPresenter UUID as ${basename(other.path)} but a different ` +
            `${other.name !== name ? 'name' : 'slide count'}; imported both`,
        });
      }
      // A stable ordo id from the ProPresenter UUID, so importing the library again updates the earlier
      // copy instead of adding a second one; a copy with the same UUID but other content gets a suffix.
      let id: string | undefined;
      if (docUuid) {
        id = pro7PresentationId(docUuid);
        for (let n = 2; refs.some((r) => r.id === id) || presentations.some((p) => p.id === id); n++)
          id = `${pro7PresentationId(docUuid)}-${n}`;
      }
      const result = mapPresentation(doc, {
        item,
        log,
        media,
        fileName: path,
        id,
        exportCompat: opts.exportCompat,
        keep: opts.keep,
      });
      presentations.push(result.presentation);
      fonts.merge(result.fonts);
      macroUses.push(...result.macroUses);
      musicUses.push(...result.musicUses);
      timerUses.push(...result.timerUses);
      refs.push({
        path,
        id: result.presentation.id,
        title: result.presentation.title,
        pro7Uuid: result.pro7Uuid,
        name: result.name,
        cueCount: result.cueCount,
        arrangementIds: result.arrangementIds,
        arrangementNames: result.arrangementNames,
      });
    } catch (e) {
      log.push({ level: 'error', item, message: `could not decode: ${(e as Error).message}` });
    }
  }

  const playlists: Playlist[] = [];
  const playlistIds = new Map<string, number>();
  const folders = new Map<string, Pro7PlaylistFolder>();
  for (const path of paths) {
    if (phase === 'documents' || !isPlaylistCandidate(path)) continue;
    const item = basename(path) === 'data' ? basename(path.replace(/\/data$/, '')) : basename(path);
    let doc: Msg;
    try {
      doc = decodeAs('rv.data.PlaylistDocument', files.get(path)!);
    } catch (e) {
      log.push({ level: 'warn', item, message: `not a playlist document: ${(e as Error).message}` });
      continue;
    }
    if (!doc.rootNode) {
      log.push({ level: 'warn', item, message: 'not a playlist document' });
      continue;
    }
    if (doc.type === 'TYPE_AUDIO' || isPro7AudioFile(path)) {
      music.push(
        ...readPro7Music(doc.rootNode as Msg, {
          paths: (url) => pro7UrlPaths(url as Msg | undefined),
          // The hub names the songs that are missing, all of them in one line.
          resolve: (paths) => media.resolve(paths, () => {}, path),
          item,
          log,
        }),
      );
      continue;
    }
    if (doc.type === 'TYPE_MEDIA') {
      log.push({ level: 'info', item, message: 'skipped media bin document' });
      continue;
    }
    const before = playlists.length;
    const named = new Set<string>();
    try {
      collectPlaylists(doc.rootNode as Msg, [], {
        item,
        named,
        path,
        log,
        media,
        refs,
        out: playlists,
        folders,
        ids: playlistIds,
        headers: (opts.keep ?? PRO7_KEEP_ON) && (opts.headers ?? PLAYLIST_HEADERS_ON),
      });
    } catch (e) {
      log.push({ level: 'error', item, message: `playlist could not be read: ${(e as Error).message}` });
    }
    logUnplaced(path, item, refs, named, log);
    log.push({ level: 'info', item, message: `imported ${playlists.length - before} playlist(s)` });
  }

  const config = phase !== 'documents' ? readPro7Config(files, log) : undefined;

  const usedMedia = new Map<string, string>(media.found);
  // Media a slide or presentation uses as its background is marked so the hub files it as a background.
  const backgrounds = new Set<string>();
  for (const p of presentations) {
    if (p.backgroundMediaId) backgrounds.add(p.backgroundMediaId);
    for (const sec of p.sections)
      for (const sl of sec.slides) if (sl.backgroundMediaId) backgrounds.add(sl.backgroundMediaId);
  }
  return {
    presentations,
    playlists,
    playlistFolders: [...folders.values()],
    media: [...usedMedia].map(([key, path]) => ({ key, path, background: backgrounds.has(key) })),
    log,
    protoVersion: PRO7_PROTO_VERSION,
    refs,
    fonts: fonts.list(),
    macroUses,
    musicUses,
    timerUses,
    ...(music.length ? { music } : {}),
    ...(config ? { config } : {}),
  };
}

/** Playlist items lost although they held something; an empty slot or a hidden item is no loss (see `LOST`). */
const LOST_ITEMS = new Set(['cues without media', 'unknown items']);

/**
 * The presentations an exported playlist brought that none of its playlists names. ProPresenter exports exactly
 * what the playlist uses, so each one is an item this importer did not understand, whatever the reason.
 */
function logUnplaced(path: string, item: string, refs: PresRef[], named: Set<string>, log: ImportLogEntry[]) {
  if (basename(path) !== 'data') return;
  const dir = dirname(path);
  const titles = refs.filter((r) => dirname(r.path) === dir && !named.has(r.id)).map((r) => `"${r.title}"`);
  if (!titles.length) return;
  const more = titles.length > 20 ? ` and ${titles.length - 20} more` : '';
  log.push({
    level: 'warn',
    item,
    message: `imported, but missing from the playlist: ${titles.slice(0, 20).join(', ')}${more}`,
  });
}

interface PlCtx {
  item: string;
  /** The ids of the presentations its items name, hidden ones too. */
  named: Set<string>;
  /** The playlist document's path inside the import (its `.proPlaylist` bundle directory, if any). */
  path: string;
  log: ImportLogEntry[];
  media: MediaResolver;
  refs: PresRef[];
  out: Playlist[];
  /** The folders of `out`, by id. */
  folders: Map<string, Pro7PlaylistFolder>;
  /** The ids of the playlists of the whole import (`stableId`). */
  ids: Map<string, number>;
  /** 0.16.0 SO-1/SO-3: a playlist header becomes a header item. */
  headers?: boolean;
}

/**
 * The imported document a playlist item points at. Matches are ranked: the exact path, a path suffix,
 * a document shipped inside the same `.proPlaylist` bundle as this playlist, any document with the same
 * file name, and finally the item's name. The best rank wins, so a library's "Archive/Amazing Grace.pro"
 * never beats the "Songs/Amazing Grace.pro" the playlist names.
 */
function findPresentation(item: Msg, refs: PresRef[], bundleDir: string): PresRef | undefined {
  const pres = item.presentation as Msg | undefined;
  const docPath = pro7UrlPath(pres?.documentPath);
  let best: { rank: number; ref: PresRef } | undefined;
  const consider = (rank: number, ref: PresRef) => {
    if (!best || rank < best.rank) best = { rank, ref };
  };
  if (docPath) {
    const lower = docPath.toLowerCase().replace(/^\/+/, '');
    const base = basename(lower);
    const dir = bundleDir.toLowerCase();
    for (const r of refs) {
      const rp = r.path.toLowerCase();
      if (lower === rp || lower.endsWith('/' + rp)) consider(0, r);
      else if (rp.endsWith('/' + lower)) consider(1, r);
      else if (basename(rp) === base) consider(dir && dirname(rp) === dir ? 2 : 3, r);
    }
  }
  if (!best) {
    const name = (typeof item.name === 'string' ? item.name : '').trim().toLowerCase();
    if (name) {
      const byName = refs.find((r) => r.title.trim().toLowerCase() === name);
      if (byName) consider(4, byName);
    }
  }
  return best?.ref;
}

/**
 * What a playlist item shows. A playlist made from a template (or a Planning Center plan) wraps the
 * presentation, media cue or header the operator put in a slot ("Worship Song #1") as the slot's
 * `linked_data`; a slot nothing was put in stays as it is. A slot hidden in the playlist hides its content.
 */
function linkedItem(item: Msg): Msg {
  let it = item;
  let hidden = it.isHidden === true;
  for (let depth = 0; depth < PLAYLIST_MAX_DEPTH; depth++) {
    const slot = (it.placeholder ?? it.planningCenter) as Msg | undefined;
    const linked = slot?.linkedData as Msg | undefined;
    // `ItemType` is the oneof that is set: without one the link is empty.
    if (!linked?.ItemType) break;
    it = linked;
    hidden ||= it.isHidden === true;
  }
  return hidden && it.isHidden !== true ? { ...it, isHidden: true } : it;
}

/**
 * A folder of playlists, with an id that is the same in every export. One without a UUID is known by where it is: the
 * names of the folders down to it.
 */
function folderOf(node: Msg, name: string, trail: readonly Pro7PlaylistFolder[]): Pro7PlaylistFolder {
  const uuid = uuidOf(node.uuid as Msg | undefined);
  const parent = trail.at(-1);
  return {
    id:
      uuid && uuid.length <= UUID_MAX
        ? `pro7-folder-${uuid.toLowerCase()}`
        : `pro7-folder-${sha256Hex(JSON.stringify([...trail.map((f) => f.name), name])).slice(0, 32)}`,
    name,
    ...(parent ? { parentId: parent.id } : {}),
  };
}

function collectPlaylists(node: Msg, trail: Pro7PlaylistFolder[], ctx: PlCtx, depth = 0): void {
  const name = clipText((typeof node.name === 'string' && node.name) || 'Playlist', IMPORT_LIMITS.name);
  if (depth > PLAYLIST_MAX_DEPTH) {
    ctx.log.push({ level: 'warn', item: ctx.item, message: `skipped playlist "${name}": nested too deep` });
    return;
  }
  const children: Msg[] = [
    ...(((node.playlists as Msg | undefined)?.playlists ?? []) as Msg[]),
    ...((node.children ?? []) as Msg[]),
  ];
  const isRoot = node.type === 'TYPE_ROOT' || (depth === 0 && !node.items && children.length > 0);
  if (node.type === 'TYPE_SMART') {
    ctx.log.push({ level: 'warn', item: ctx.item, message: `skipped smart playlist "${name}"` });
    return;
  }
  if (children.length > 0) {
    const nextTrail = isRoot ? trail : [...trail, folderOf(node, name, trail)];
    for (const c of children) collectPlaylists(c, nextTrail, ctx, depth + 1);
  }
  const items = ((node.items as Msg | undefined)?.items ?? []) as Msg[];
  if (isRoot || (node.type === 'TYPE_GROUP' && items.length === 0)) return;
  if (!node.items && children.length > 0) return;
  const plName = clipText([...trail.map((f) => f.name), name].join(' / '), IMPORT_LIMITS.name);
  const out: PlaylistItem[] = [];
  // The items keep their ids too: open pages and a running service merge their changes by them.
  const itemIds = new Map<string, number>();
  const itemId = (raw: Msg): string =>
    stableId(uuidOf(raw.uuid as Msg | undefined), (u) => `pro7-item-${u.toLowerCase()}`, itemIds);
  const skipped = new Map<string, number>();
  let audioAsMedia = 0;
  const bump = (k: string) => skipped.set(k, (skipped.get(k) ?? 0) + 1);
  for (const raw of items) {
    const it = linkedItem(raw);
    if (it.presentation) {
      const ref = findPresentation(it, ctx.refs, dirname(ctx.path));
      if (ref) ctx.named.add(ref.id);
      if (it.isHidden === true) {
        bump('hidden items');
        continue;
      }
      if (!ref) {
        ctx.log.push({
          level: 'warn',
          item: ctx.item,
          message: `playlist "${plName}": presentation "${it.name ?? '?'}" was not in the import`,
        });
        continue;
      }
      // The arrangement by UUID, else by its name (ProPresenter writes `arrangement_name` alongside, and
      // in exported playlists the UUID can belong to an arrangement the document no longer carries).
      const presItem = it.presentation as Msg;
      const arrUuid = uuidOf(presItem.arrangement);
      const arrName = typeof presItem.arrangementName === 'string' ? presItem.arrangementName.trim() : '';
      let arrangementId = arrUuid ? ref.arrangementIds.get(arrUuid) : undefined;
      if (!arrangementId && arrName) arrangementId = ref.arrangementNames.get(arrName.toLowerCase());
      if (!arrangementId && (arrUuid || arrName) && ref.arrangementIds.size > 0)
        ctx.log.push({
          level: 'warn',
          item: ctx.item,
          message: `playlist "${plName}": arrangement ${arrName ? `"${arrName}"` : arrUuid} of "${ref.title}" was not found; the default is used`,
        });
      const pi: PlaylistItem = {
        id: itemId(raw),
        kind: 'presentation',
        presentationId: ref.id,
      };
      if (arrangementId) pi.arrangementId = arrangementId;
      out.push(pi);
      continue;
    }
    if (it.cue) {
      const cue = it.cue as Msg;
      let added = false;
      let unresolved = false;
      for (const a of (cue.actions ?? []) as Msg[]) {
        const m = a.media as Msg | undefined;
        if (!m || mediaElementKind(m) === 'liveVideo' || mediaElementKind(m) === 'webContent') continue;
        const paths = pro7UrlPaths((m.element as Msg | undefined)?.url);
        if (paths.length === 0) continue;
        const key = ctx.media.resolve(
          paths,
          (msg) => ctx.log.push({ level: 'warn', item: ctx.item, message: `playlist "${plName}": ${msg}` }),
          ctx.path,
        );
        if (!key) {
          unresolved = true;
          break;
        }
        const { loop, onEnd } = playbackOf(m);
        const mi: PlaylistItem = { id: itemId(raw), kind: 'media', mediaId: key };
        if (loop) mi.loop = true;
        if (onEnd) mi.onEnd = onEnd;
        // By the element: ProPresenter puts an empty `audio` block on picture actions.
        if (mediaElementKind(m) === 'audio') audioAsMedia++;
        out.push(mi);
        added = true;
        break;
      }
      if (!added && !unresolved) bump('cues without media');
      continue;
    }
    if (it.header?.actions?.length) bump('actions on headers (timers, macros)');
    if (it.header && ctx.headers) {
      const hn = typeof it.name === 'string' ? it.name.trim().slice(0, 200) : '';
      const h: PlaylistItem = { id: itemId(raw), kind: 'header', title: hn };
      const c = colorOf((it.header as Msg).color as Msg | undefined);
      if (c) h.color = c;
      out.push(h);
    } else if (it.header) {
      // ordo playlists have no divider item yet: the header's name is logged so the order of service can
      // be checked against ProPresenter.
      const hn = typeof it.name === 'string' && it.name.trim() ? it.name.trim() : '(unnamed)';
      ctx.log.push({
        level: 'info',
        item: ctx.item,
        message: `playlist "${plName}": header "${hn}" before item ${out.length + 1} not imported`,
      });
    } else if (it.planningCenter) bump('Planning Center items');
    else if (it.placeholder) bump('placeholders');
    else bump('unknown items');
  }
  if (audioAsMedia > 0) {
    ctx.log.push({
      level: 'info',
      item: ctx.item,
      message: `playlist "${plName}": audio cues imported as media (${audioAsMedia})`,
    });
  }
  for (const [what, n] of skipped) {
    ctx.log.push({
      level: LOST_ITEMS.has(what) ? 'warn' : 'info',
      item: ctx.item,
      message: `playlist "${plName}": skipped ${what} (${n})`,
    });
  }
  // Its own name says the day, not the folder's.
  const serviceDate = serviceDateOf(name);
  for (const f of trail) if (!ctx.folders.has(f.id)) ctx.folders.set(f.id, f);
  const folderId = trail.at(-1)?.id;
  ctx.out.push({
    // Two playlists with one UUID are both kept, as presentations are.
    id: stableId(uuidOf(node.uuid as Msg | undefined), pro7PlaylistId, ctx.ids),
    rev: 1,
    name,
    ...(serviceDate ? { serviceDate } : {}),
    ...(folderId ? { folderId } : {}),
    items: out,
  });
}
