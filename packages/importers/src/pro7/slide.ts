import { approx, type Ctx, note, skip } from '../pro7-context.ts';
import type { Msg } from '../proto.ts';
import { pro7KeyCombo, usableHotKey } from '@ordo/domain/hotkeys.ts';
import { DEFAULT_KEYMAP } from '@ordo/domain/defaults.ts';
import { type LinkedText, LinkSources } from '../pro7-textsource.ts';
import {
  type Gradient,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type MidiCue,
  newId,
  type Rgba,
  type ShapeObject,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import { clearsMusic, musicOf, type Pro7MusicRef } from '../pro7-music.ts';
import { macroOf, MIDI_CUES_MAX, midiCueOf, type Pro7Timer, timerOf } from '../pro7-config.ts';
import { parseRtf } from '../rtf.ts';
import { imageObjectFrom, mediaElementKind, playOf, shapeObjectFrom } from './objects.ts';
import { basename, pro7UrlPaths } from './paths.ts';
import { scaleBox, type SlideSize } from '../pro7-geometry.ts';
import { textObjectFrom } from '../pro7-text.ts';
import { backdropColorOf, gradientFrom } from '../pro7-paint.ts';

/*
 * A slide from its cue: what it draws and what it does.
 */

/**
 * 0.16.0 SO-3: a ProPresenter hot key as a stored combo, or undefined. An unsupported key is counted as skipped; a
 * key the operator's default keymap or the editor already uses is kept (round trip) and said once.
 */
export function keptHotKey(ctx: Ctx, hk: Msg | undefined, where: string): string | undefined {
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
export function slideFromCue(cue: Msg, ctx: Ctx, docBackground?: Msg): Slide | null {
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
  if (midi.length) ctx.midi.push({ slideId: slide.id, cues: midi });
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
