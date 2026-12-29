import { DEFAULT_LYRIC_STYLE, LOOK_STAGE, type Look, type MidiCue, newId, type PropBox } from '@ordo/domain';
import type { ImportLogEntry } from './pro7-context.ts';
import { clearsMusic, musicOf, type Pro7MusicRef } from './pro7-music.ts';
import { scaleBox } from './pro7-geometry.ts';
import { backdropColorOf, colorOf } from './pro7-paint.ts';
import { decodeAs, type Msg } from './proto.ts';

/**
 * ProPresenter's Configuration folder: what of it ordo has a place for. Its files have no extension
 * ("Macros - Copy" is not one of them).
 */
const CONFIG_FILE = /(?:^|\/)(macros|stage|timers|messages|ccli)$/i;

export function isPro7ConfigFile(path: string): boolean {
  return CONFIG_FILE.test(path);
}

/** One ProPresenter macro, in ordo's terms. */
export type Pro7Macro = {
  uuid: string;
  name: string;
  /** The MIDI it sends: a lighting preset. */
  cues: MidiCue[];
  /** The time of day (HH:MM) of a countdown it starts. */
  countdownTo?: string;
  clearsBackground?: boolean;
  /** It takes messages off the screens, a countdown among them. */
  clearsMessages?: boolean;
  /** The music playlist it starts. */
  plays?: Pro7MusicRef;
  clearsMusic?: boolean;
  /** What else it does, in words: ordo has nothing for it. */
  lost: string[];
};
/** A slide that fires a macro. An export names the macro only; what it does is in the Configuration. */
export type Pro7MacroUse = { presentationId: string; slideId: string; uuid: string; name: string };

export type Pro7Config = {
  macros: Pro7Macro[];
  stageLooks: Look[];
  /** Messages of plain words (ordo's message presets are text only). */
  messages: string[];
  ccliLicense?: string;
};

/** `MidiPreset.cues` and `MidiTrigger.cues` hold at most this many. */
export const MIDI_CUES_MAX = 8;

const inRange = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
const textOf = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const uuidOf = (v: unknown): string => textOf((v as Msg | undefined)?.string, 100).toLowerCase();

/** The cue of a communication action that sends MIDI; undefined for another device's command or a broken one. */
export function midiCueOf(action: Msg): MidiCue | undefined {
  const m = (action.communication as Msg | undefined)?.midiCommand as Msg | undefined;
  if (!m) return undefined;
  // Zero is left out of the file. Channels are written as shown, 1 to 16.
  const channel = inRange(m.channel ?? 1, 1, 16);
  const number = inRange(m.note ?? 0, 0, 127);
  const value = inRange(m.intensity ?? 0, 0, 127);
  if (channel === undefined || number === undefined || value === undefined) return undefined;
  return { id: newId(), channel, type: m.state === 'STATE_OFF' ? 'noteOff' : 'noteOn', number, value };
}

/** The macro a macro action fires. */
export function macroOf(action: Msg): { uuid: string; name: string } | undefined {
  const id = (action.macro as Msg | undefined)?.identification as Msg | undefined;
  const uuid = uuidOf(id?.parameterUuid);
  const name = textOf(id?.parameterName, 200);
  return uuid || name ? { uuid, name } : undefined;
}

/** The time of day of a countdown-to-time timer; undefined for the other kinds. */
function countdownToOf(configuration: Msg | undefined): string | undefined {
  const c = configuration?.countdownToTime as Msg | undefined;
  if (!c) return undefined;
  const at = typeof c.timeOfDay === 'number' && Number.isFinite(c.timeOfDay) ? c.timeOfDay : 0;
  let minutes = Math.floor(at / 60);
  if (c.period === 'TIME_PERIOD_PM' && minutes < 720) minutes += 720;
  if (minutes < 0 || minutes >= 1440) return undefined;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function readMacro(m: Msg): Pro7Macro | undefined {
  const uuid = uuidOf(m.uuid);
  const name = textOf(m.name, 200);
  if (!uuid || !name) return undefined;
  const out: Pro7Macro = { uuid, name, cues: [], lost: [] };
  const lose = (what: string) => {
    if (!out.lost.includes(what)) out.lost.push(what);
  };
  for (const a of (m.actions ?? []) as Msg[]) {
    // A switched-off action has no `isEnabled` (proto3 writes no false).
    if (a.isEnabled !== true) continue;
    const kind = String(a.type ?? '');
    if (kind === 'ACTION_TYPE_COMMUNICATION') {
      const cue = midiCueOf(a);
      if (!cue) lose('a command to another device');
      else if (out.cues.length >= MIDI_CUES_MAX) lose(`more than ${MIDI_CUES_MAX} MIDI commands`);
      else out.cues.push(cue);
    } else if (kind === 'ACTION_TYPE_TIMER') {
      const t = (a.timer ?? {}) as Msg;
      const to = countdownToOf(t.timerConfiguration as Msg | undefined);
      const starts = t.actionType === 'ACTION_START' || t.actionType === 'ACTION_RESET_AND_START';
      if (to && (starts || t.actionType === undefined)) out.countdownTo = to;
      else lose(`timer "${textOf((t.timerIdentification as Msg | undefined)?.parameterName, 200)}"`);
    } else if (kind === 'ACTION_TYPE_MESSAGE') {
      // A message that shows a countdown is that countdown; any other one is words.
      const msg = (a.message ?? {}) as Msg;
      const to = ((msg.content ?? []) as Msg[])
        .map((t) => countdownToOf((t.timer as Msg | undefined)?.configuration as Msg | undefined))
        .find((t) => t !== undefined);
      if (to) out.countdownTo ??= to;
      else lose(`message "${textOf((msg.messageIdentificaton as Msg | undefined)?.parameterName, 200)}"`);
    } else if (kind === 'ACTION_TYPE_CLEAR') {
      // No target written means every layer (the enum's zero value).
      const layer = String((a.clear as Msg | undefined)?.targetLayer ?? 'ALL').replace(
        'CLEAR_TARGET_LAYER_',
        '',
      );
      if (layer === 'BACKGROUND' || layer === 'ALL') out.clearsBackground = true;
      if (layer === 'MESSAGES' || layer === 'ALL') out.clearsMessages = true;
      if (clearsMusic(a)) out.clearsMusic = true;
      if (!['BACKGROUND', 'MESSAGES', 'AUDIO'].includes(layer)) lose(`clearing ${layer.toLowerCase()}`);
    } else if (kind === 'ACTION_TYPE_STAGE_LAYOUT') {
      const to = ((a.stage as Msg | undefined)?.stageScreenAssignments ?? []) as Msg[];
      for (const s of to) lose(`stage layout "${textOf(s.layout?.parameterName, 200)}"`);
    } else if (kind === 'ACTION_TYPE_AUDIO_BIN_PLAYLIST') {
      const plays = musicOf(a);
      if (plays) out.plays = plays;
      else lose('an audio playlist');
    } else lose(kind.replace('ACTION_TYPE_', '').toLowerCase().replaceAll('_', ' ') || 'an unknown action');
  }
  return out;
}

const NEXT = 'SLIDE_SOURCE_TYPE_NEXT_SLIDE';

/**
 * The most ems wide a line of ordo's is, with its bold digits: a clock is '12:00 PM', a timer 'SERVICE IN 1:23:45'. The
 * stage cuts these at their box, and ProPresenter's have no words in them, so its size may not fit.
 */
const LINE_EMS: Readonly<Record<string, number>> = {
  clock: 4.8,
  countdown: 7.8,
  elapsed: 7.8,
  mediaRemaining: 7.8,
};

/** The text size of a stage box, in px. `font` is 0 for a picture of a slide, which has none. */
function fontSizeFor(key: string, box: { w: number; h: number }, font: number, scale: string): number {
  const grows = scale.includes('FONT_UP');
  const ems = LINE_EMS[key];
  let size = font;
  // One line as tall as its box.
  if (ems) size = Math.min(grows || !font ? box.h * 0.75 : font, box.w / ems);
  // ordo makes the slide's words smaller until they fit, never larger: text that grows starts large.
  else if (!font) size = Math.min(72, box.h / 5);
  else if (grows) size = Math.max(font, box.h / 3);
  return Math.round(Math.max(20, Math.min(400, size)));
}

/**
 * A stage layout as a stage look: its boxes for the slide's words, notes, clock, timers and messages, with
 * their size and colour. ordo's stage shows words, so a picture of a slide becomes its words in that box.
 */
function readLayout(l: Msg, timers: Map<string, boolean>, log: ImportLogEntry[]): Look | undefined {
  const uuid = uuidOf(l.uuid);
  const name = textOf(l.name, 200);
  const slide = l.slide as Msg | undefined;
  if (!uuid || !name || !slide) return undefined;
  const size = { width: slide.size?.width || 1920, height: slide.size?.height || 1080 };
  const lost = new Set<string>();
  const boxes = new Map<string, PropBox>();
  const put = (key: string, el: Msg, picture = false) => {
    if (boxes.has(key)) return void lost.add(`a second ${key} box`);
    const box = { ...scaleBox(el.bounds as Msg | undefined, size, 0), rotation: 0 };
    const text = (el.text ?? {}) as Msg;
    const attrs = (text.attributes ?? {}) as Msg;
    const font = typeof attrs.font?.size === 'number' ? (attrs.font.size * 1920) / size.width : 0;
    const align = String(attrs.paragraphStyle?.alignment ?? '');
    const valign = String(text.verticalAlignment ?? '');
    boxes.set(key, {
      ...DEFAULT_LYRIC_STYLE,
      outline: undefined,
      shadow: undefined,
      padding: 8,
      fontSizePx: fontSizeFor(key, box, picture ? 0 : font, String(text.scaleBehavior ?? '')),
      ...(picture
        ? {}
        : { color: colorOf(attrs.textSolidFill as Msg | undefined) ?? DEFAULT_LYRIC_STYLE.color }),
      align: align.endsWith('CENTER') || picture ? 'center' : align.endsWith('RIGHT') ? 'right' : 'left',
      valign: valign.endsWith('MIDDLE') || picture ? 'middle' : valign.endsWith('BOTTOM') ? 'bottom' : 'top',
      box,
    });
  };
  const elements = ((slide.elements ?? []) as Msg[]).filter((e) => e.element && e.element.hidden !== true);
  // Words before pictures: where a layout has both, the picture repeats the words.
  for (const pictures of [false, true])
    for (const e of elements)
      for (const link of (e.dataLinks ?? []) as Msg[]) {
        if (!!link.slideImage !== pictures) continue;
        const el = e.element as Msg;
        if (link.slideText) {
          const next = link.slideText.sourceSlide === NEXT;
          if (link.slideText.sourceOption !== 'TEXT_SOURCE_OPTION_NOTES') put(next ? 'next' : 'current', el);
          else if (next) lost.add("the next slide's notes");
          else put('notes', el);
        } else if (link.slideImage) put(link.slideImage.sourceSlide === NEXT ? 'next' : 'current', el, true);
        else if (link.clockText) put('clock', el);
        else if (link.timerText)
          put(timers.get(uuidOf(link.timerText.timerUuid)) ? 'countdown' : 'elapsed', el);
        else if (link.videoCountdown) put('mediaRemaining', el);
        else if (link.stageMessage) put('messages', el);
        else if (link.outputScreen) lost.add('the picture of a screen');
        else if (!link.ticker && !link.visibilityLink && !link.alternateText) lost.add('a live box');
      }
  if (!boxes.size) return undefined;
  if (lost.size)
    log.push({
      level: 'info',
      item: `stage layout ${name}`,
      message: `not imported: ${[...lost].join(', ')}`,
    });
  const band = (key: string) => {
    const b = boxes.get(key);
    if (!b) return undefined;
    const { box, ...style } = b;
    return { style, band: box };
  };
  const current = band('current');
  const next = band('next');
  const style: Record<string, PropBox> = {};
  for (const k of ['clock', 'countdown', 'elapsed', 'mediaRemaining', 'messages', 'notes']) {
    const b = boxes.get(k);
    if (b) style[k] = b;
  }
  return {
    ...LOOK_STAGE,
    id: `pro7-stage-${uuid}`,
    name,
    layers: {
      ...LOOK_STAGE.layers,
      slide: current
        ? { mode: 'lyricOnly', ...current, ...(next ? { nextSlide: next } : {}), nonSong: 'text' }
        : { mode: 'hidden' },
      props: {
        logo: false,
        clock: boxes.has('clock'),
        countdown: boxes.has('countdown'),
        elapsed: boxes.has('elapsed'),
        mediaRemaining: boxes.has('mediaRemaining'),
        // ProPresenter's stage messages show over any layout.
        messages: true,
        notes: boxes.has('notes'),
        style,
      },
    },
    clearColor: slide.drawsBackgroundColor
      ? backdropColorOf(slide.backgroundColor as Msg | undefined)
      : LOOK_STAGE.clearColor,
  };
}

/** Read the Configuration files among `files`; undefined when there are none. */
export function readPro7Config(
  files: ReadonlyMap<string, Uint8Array>,
  log: ImportLogEntry[],
): Pro7Config | undefined {
  const found = new Map<string, Msg>();
  const read = (path: string, type: string, key: string) => {
    if (found.has(key)) return;
    try {
      found.set(key, decodeAs(type, files.get(path)!));
    } catch (e) {
      log.push({ level: 'warn', item: path, message: `could not be read: ${(e as Error).message}` });
    }
  };
  const types: Record<string, string> = {
    macros: 'rv.data.MacrosDocument',
    stage: 'rv.data.Stage.Document',
    timers: 'rv.data.TimersDocument',
    messages: 'rv.data.MessageDocument',
    ccli: 'rv.data.CCLIDocument',
  };
  for (const path of [...files.keys()].sort()) {
    const key = CONFIG_FILE.exec(path)?.[1]?.toLowerCase();
    if (key) read(path, types[key]!, key);
  }
  if (!found.size) return undefined;
  const list = (key: string, field: string) => (found.get(key)?.[field] ?? []) as Msg[];

  const macros = list('macros', 'macros').flatMap((m) => readMacro(m) ?? []);
  const timers = new Map(
    list('timers', 'timers').map((t) => [
      uuidOf(t.uuid),
      countdownToOf(t.configuration as Msg | undefined) !== undefined,
    ]),
  );
  const stageLooks = list('stage', 'layouts').flatMap((l) => readLayout(l, timers, log) ?? []);
  const messages: string[] = [];
  let withParts = 0;
  for (const m of list('messages', 'messages')) {
    const text = textOf(m.messageText, 500);
    if (/\$\{[^}]*\}/.test(text)) withParts++;
    else if (text) messages.push(text);
  }
  if (withParts)
    log.push({
      level: 'info',
      item: 'Messages',
      message: `${withParts} message(s) with a timer, a clock or words to fill in not imported`,
    });
  const ccliLicense = textOf(found.get('ccli')?.ccliLicense, 200);
  return { macros, stageLooks, messages, ...(ccliLicense ? { ccliLicense } : {}) };
}
