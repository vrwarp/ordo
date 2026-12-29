import {
  type Look,
  LOOK_LOWER_THIRD,
  LOOK_STAGE,
  nearColor,
  type Output,
  type PropsRule,
  KEY_GREEN,
  type Rgba,
  type SlideRule,
  showsStageTimer,
  stageNotesEnabled,
} from '@ordo/domain';

/*
 * What Settings → Screens and Settings → Looks share: the names of the parts of a look, and the edits both pages make.
 */

/** Which screens a look is for. */
export const LOOK_KINDS: Record<Look['kind'], string> = {
  main: 'Audience screen',
  stage: 'Stage screen',
  lowerThird: 'Lower third',
  stream: 'Lower-third stream',
  custom: 'Other',
};

export type OverSlides = 'logo' | 'countdown' | 'clock' | 'elapsed' | 'mediaRemaining' | 'messages' | 'notes';

export const OVER_SLIDES: Record<OverSlides, string> = {
  logo: 'Logo',
  countdown: 'Countdown',
  clock: 'Clock',
  elapsed: 'Elapsed time',
  mediaRemaining: 'Time left in a video',
  messages: 'Stage messages',
  notes: 'Speaker notes',
};

/** What a part is called for a look: a stage screen shows the speaker's timer in the place of the elapsed time. */
export const overSlidesLabel = (look: Look, part: OverSlides): string =>
  part === 'elapsed' && look.kind === 'stage' ? 'Stage timer and elapsed time' : OVER_SLIDES[part];

/** The parts over the slides that a screen draws: a stage screen has no logo, only it counts a video down. */
export function overSlidesOf(look: Look): OverSlides[] {
  return look.kind === 'stage'
    ? ['clock', 'elapsed', 'mediaRemaining', 'messages', 'notes']
    : ['logo', 'countdown', 'clock', 'elapsed', 'messages', 'notes'];
}

/** Whether a look is for a video feed: words along the bottom, usually on a color that is keyed out. */
export function isStreamLook(look: Look): boolean {
  return (
    look.kind === 'stream' ||
    look.kind === 'lowerThird' ||
    (look.kind !== 'stage' && look.layers.slide.mode === 'lyricOnly')
  );
}

/** Whether a look shows a part, with what an unset one means. */
export function showsPart(look: Look, part: OverSlides): boolean {
  if (part === 'notes') return stageNotesEnabled(look);
  if (part === 'elapsed' && look.kind === 'stage') return showsStageTimer(look);
  const pr = look.layers.props;
  return part === 'mediaRemaining' ? (pr.mediaRemaining ?? pr.elapsed) : pr[part];
}

export function withProps(look: Look, patch: Partial<PropsRule>): Look {
  return { ...look, layers: { ...look.layers, props: { ...look.layers.props, ...patch } } };
}

export function withPart(look: Look, part: OverSlides, on: boolean): Look {
  // An unset video time follows the elapsed time: it keeps what it shows when only the other one is changed.
  const keep = part === 'elapsed' ? { mediaRemaining: showsPart(look, 'mediaRemaining') } : {};
  // On a stage look its countdown is from before the stage had a timer of its own, and stands for that.
  const former = look.kind === 'stage' && part === 'elapsed' ? { countdown: false } : {};
  return withProps(look, { ...(look.kind === 'stage' ? keep : {}), ...former, [part]: on });
}

type Words = Extract<SlideRule, { mode: 'lyricOnly' }>;
type Next = NonNullable<Words['nextSlide']>;

/** The words and next-slide setups last switched off here, by look: switched on again, they come back. */
const offWords = new Map<string, Words>();
const offNext = new Map<string, Next>();

const withSlide = (look: Look, slide: SlideRule): Look => ({ ...look, layers: { ...look.layers, slide } });

export function withSlideMode(look: Look, mode: SlideRule['mode']): Look {
  const cur = look.layers.slide;
  if (cur.mode === mode) return look;
  if (cur.mode === 'lyricOnly') offWords.set(look.id, cur);
  if (mode !== 'lyricOnly') return withSlide(look, { mode });
  const { slide } = (look.kind === 'stage' ? LOOK_STAGE : LOOK_LOWER_THIRD).layers;
  return withSlide(look, offWords.get(look.id) ?? structuredClone(slide));
}

/** Whether the next slide shows, or why it cannot. */
export function nextSlideOf(look: Look): { on: boolean; why?: string } {
  const rule = look.layers.slide;
  return rule.mode === 'lyricOnly'
    ? { on: !!rule.nextSlide }
    : { on: false, why: 'Only for a look whose slides are “Words only” (Settings → Looks)' };
}

export function withNextSlide(look: Look, on: boolean): Look {
  const rule = look.layers.slide;
  if (rule.mode !== 'lyricOnly') return look;
  if (rule.nextSlide) offNext.set(look.id, rule.nextSlide);
  if (!on) return withSlide(look, { ...rule, nextSlide: undefined });
  return withSlide(look, {
    ...rule,
    nextSlide: offNext.get(look.id) ?? {
      style: {
        ...rule.style,
        fontSizePx: Math.round(rule.style.fontSizePx * 0.6),
        color: { r: 200, g: 200, b: 200, a: 0.75 },
      },
      band: { x: 60, y: 700, w: 1800, h: 260, rotation: 0 },
    },
  });
}

/** A stage layout: it takes the place of the look's own notes box and text. */
export function withStageLayout(look: Look, preset: NonNullable<PropsRule['stagePreset']>): Look {
  const { notes: _own, ...style } = look.layers.props.style;
  return withProps(look, { stagePreset: preset === 'auto' ? undefined : preset, style });
}

export function withNotesSize(look: Look, size: NonNullable<PropsRule['notesScale']>): Look {
  return withProps(look, { notesScale: size === 'lg' ? undefined : size });
}

/** What an empty screen shows: black, or a color a switcher or OBS keys out. */
export const EMPTY_COLORS: readonly { value: string; label: string; color: Rgba }[] = [
  { value: 'black', label: 'Black', color: { r: 0, g: 0, b: 0, a: 1 } },
  { value: 'green', label: 'Green', color: KEY_GREEN },
  { value: 'blue', label: 'Blue', color: { r: 0, g: 0, b: 255, a: 1 } },
];

/** The value of the listed color a look has; '' for any other. */
export function emptyColorOf(look: Look): string {
  return EMPTY_COLORS.find((c) => nearColor(look.clearColor, c.color, 30))?.value ?? '';
}

/** A look that is keyed out whose words are close to the key color. */
export function keyedOut(look: Look): boolean {
  const rule = look.layers.slide;
  const key = emptyColorOf(look);
  if (rule.mode !== 'lyricOnly' || (key !== 'green' && key !== 'blue' && look.kind !== 'stream'))
    return false;
  const near = (c: Rgba) => nearColor(c, look.clearColor, 60);
  return near(rule.style.color) || (!!rule.style.outline && near(rule.style.outline.color));
}

const isAudience = (o: Output) => o.kind !== 'stage' && o.enabled;

/** Whether this is the only audience screen that is on; the sound needs one. */
export function lastAudience(outputs: Output[], id: string): boolean {
  const on = outputs.filter(isAudience);
  return on.length === 1 && on[0]!.id === id;
}

/** The screens with exactly one of them playing the sound: the one that does, else the first audience screen on. */
export function ensureAudioMaster(outputs: Output[]): Output[] {
  const on = outputs.filter(isAudience);
  const master = on.find((o) => o.audioMaster) ?? on[0];
  return outputs.map((o) => (o.audioMaster === (o === master) ? o : { ...o, audioMaster: o === master }));
}

/** Why the hub would refuse these screens and looks, in the pages' words. */
export function screensProblem(outputs: Output[], looks: Look[]): string | undefined {
  if (!outputs.some(isAudience)) return 'One audience screen must be enabled: it plays the sound.';
  const lost = outputs.find((o) => !looks.some((l) => l.id === o.lookId));
  return lost && `${lost.name} has no look. Choose one on Screens.`;
}

/** “Audience 1”, “Audience 1 and Stage”, “Audience 1, Lobby and Stage”. */
export function nameList(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
