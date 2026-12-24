import { PREPARE_AWAY_ON } from '@ordo/domain/prepareAway.ts';
import type { DrawingSwitches } from '@ordo/renderer';
import { PICTURE_SWITCH_PARAM, type PictureSwitch, pictureSwitch } from './picture-contract.ts';

/*
 * The output window's URL switches (main.ts; design/14 "Late units"): venue troubleshooting switches beside
 * `?renderer=2d`, each a way back to an earlier drawing should a venue PC misbehave, never a setting users see
 * (design/24):
 * - `?renderer=2d` forces the Canvas 2D compositor, `?renderer=webgpu` keeps WebGPU on a software adapter;
 * - `?late=next`: a slide's parts made after it was shown appear at its next draw instead of fading in
 *   (`LATE_UNIT` 'fade' otherwise);
 * - `?warm=off`: the live playlist's units are not made ahead;
 * - `?effects=base`: effects and decorations drawn as 62a1c3a drew them (wave r2b's effect units off; C6);
 * - `?frame=off`: a slide past a count (more than 200 shapes, more than 16 pictures) is drawn cut as before the
 *   underlay frame (design/14 "The underlay frame"); `?effects=base` implies it;
 * - `?arm=wait` (track G, `GO_ARM_STANDIN`): the GO path of 0.14.0: a cold armed slide sends nothing before its
 *   units, the render stacks let an armed newcomer go while the GO's content waits for its flip, and the link draws
 *   the GOed slide's late parts in at once; any other value is refused (and named in the console);
 * - `?standin=gpu` (d/svc item 3, `STANDIN_CPU_CANVAS_ON`): the stand-in's own canvas keeps 0.15.0's plain
 *   (GPU-backed) context; any other value is refused (and named in the console);
 * - `?jump=whole` (d/svc item 4b, `JUMP_STANDIN_ON`): a GO to a cold cue draws once, whole, as 0.15.0 (no stand-in
 *   first); any other value is refused (and named in the console);
 * - `?flip=raf` (d/svc item 4c, `FLIP_TIMER_ON`): the render worker draws frames only on rAF, as 0.15.0 (no timer
 *   frame for a due flip whose rAF is withheld); any other value is refused (and named in the console);
 * - `?charts=inturn` (d/svc item 5, `CHARTS_AHEAD_ON`): charts are laid out in the draw turn, as 0.15.0; any other
 *   value is refused (and named in the console);
 * - test mode only, `?unitTurnMs=N`: each turn of unit making is followed by an N ms wait (1-5000), so the e2e
 *   can make units slow; refused (and said in the console) outside test mode;
 * - test mode only, `?frameBudgetMs=N` (d/svc deepen1): an underlay frame past N ms of turns (1-60000) is dropped
 *   instead of past `FRAME_BUDGET_MS`, so the e2e can see the W46 line; refused (and said in the console) outside
 *   test mode;
 * - test mode only, `?standinHoldMs=N` (d/svc deepen2, stand-in 3b): after a cold jump's stand-in is sent
 *   (`JUMP_STANDIN_ON`), its full copy waits N ms (1-10000) before it is drawn, so the e2e can hold the stand-in as
 *   the live content (and kill the asset worker meanwhile); refused (and said in the console) outside test mode;
 * - test mode only, `?picture=off` (B1, grammar in picture-contract.ts): the output draws every cue as main did,
 *   with no slide picture, probe, fallback job or give-up timer (the base path); only the value `off` is the
 *   switch, and outside test mode it is refused (and said in the console) like `?unitTurnMs=`;
 * - test mode only, `?prepare=away` / `?prepare=in` (track H, H2): large picture targets prepared in the prepare
 *   worker, or on the asset thread, whatever `PREPARE_AWAY_ON` says; refused outside test mode.
 * - test mode only, `?bent=held|direct` (C2 track M): the asset worker's live jobs hold their heavy bent texts'
 *   pictures themselves, or not, whatever `LIVE_BENT_PICTURES_ON` says (the e2e of the switch's on path while the
 *   Draft keeps it off); refused outside test mode.
 * - test mode only, `?motion=force` (design/31): generated backgrounds move with a software GPU and on the Canvas 2D
 *   compositor too, however slowly; without it such a window shows their stills. Refused outside test mode.
 */

/**
 * Arm H's test-mode toggles (`?h=` a comma list; Q140), each one
 * change of the shipping behaviour, compared run against run on one build:
 * - `order`: the next cue is armed at the GO (the order before the D4 rule: arm before the live flip is acked);
 * - `nonext`: the next cue's picture job is not sent (its stand-in and the base path's warm stay);
 * - `admit`: each GO opens the asset worker's admission window (`admit`, ADMIT_WINDOW_MS): no armed job starts or
 *   is delivered within it (the fix candidate);
 * - `nofill`: the service cache fill skips the picture files (a picture is read on demand when its job runs);
 * - `defer`: nothing of the next cue (its expectFlip, stand-in or picture) is sent before ADMIT_WINDOW_MS after a
 *   GO (C1-int: the armed stand-in sent at each plain GO is the candidate for the slower plain flips with pictures on).
 * Refused (and said in the console) outside test mode, and a token it does not know refuses the whole switch.
 */
export const ARM_H_TOKENS = ['order', 'nonext', 'admit', 'nofill', 'defer'] as const;
export type ArmHToken = (typeof ARM_H_TOKENS)[number];
export type ArmHSwitches = Partial<Record<ArmHToken, true>>;

/** `?h=` parsed (undefined: absent, or refused when `bad`). */
export function armHSwitches(value: string | null): { armH?: ArmHSwitches; bad: boolean } {
  if (value === null || value === '') return { bad: false };
  const armH: ArmHSwitches = {};
  for (const t of value.split(',')) {
    if (!(ARM_H_TOKENS as readonly string[]).includes(t)) return { bad: true };
    armH[t as ArmHToken] = true;
  }
  return { armH, bad: false };
}

export type OutputSwitches = {
  forceCanvas2d: boolean;
  allowFallbackAdapter: boolean;
  /** Carried to the asset worker in its init. */
  drawing: DrawingSwitches;
  /** `?picture=off` in test mode: 'off' (the base path, no slide pictures); 'on' otherwise. */
  picture: PictureSwitch;
  /** `?h=` in test mode (arm H's toggles); absent: the shipping behaviour. */
  armH?: ArmHSwitches;
  /** Track H (H2): large picture targets prepared in the prepare worker (`PREPARE_AWAY_ON`, `?prepare=` in test mode). */
  prepareAway: boolean;
  /** `?motion=force` in test mode. */
  forceMotion: boolean;
  /** Switches this window would not take (test-mode ones outside test mode). */
  refused: string[];
  /** Switches given a value they do not take (`name=value`, the value cut to 32 characters): ignored. */
  refusedValues: string[];
};

export function outputSwitches(
  q: URLSearchParams,
  testMode: boolean,
  prepareAwayOn: boolean = PREPARE_AWAY_ON,
): OutputSwitches {
  const drawing: DrawingSwitches = {};
  const late = q.get('late');
  if (late === 'next' || late === 'fade') drawing.late = late;
  if (q.get('warm') === 'off') drawing.warm = false;
  if (q.get('effects') === 'base') drawing.effects = 'base';
  if (q.get('frame') === 'off') drawing.frame = 'off';
  const refused: string[] = [];
  const refusedValues: string[] = [];
  const arm = q.get('arm');
  if (arm === 'wait') drawing.arm = 'wait';
  else if (arm !== null) refusedValues.push(`arm=${arm.slice(0, 32)}`);
  const standin = q.get('standin');
  if (standin === 'gpu') drawing.standin = 'gpu';
  else if (standin !== null) refusedValues.push(`standin=${standin.slice(0, 32)}`);
  const jump = q.get('jump');
  if (jump === 'whole') drawing.jump = 'whole';
  // close-016: JUMP_STANDIN_ON ships off (owner "wait"); a test window turns the stand-in on (the stand-in specs).
  else if (jump === 'standin') {
    if (testMode) drawing.jump = 'standin';
    else refused.push('jump');
  } else if (jump !== null) refusedValues.push(`jump=${jump.slice(0, 32)}`);
  const flip = q.get('flip');
  if (flip === 'raf') drawing.flip = 'raf';
  else if (flip !== null) refusedValues.push(`flip=${flip.slice(0, 32)}`);
  const charts = q.get('charts');
  if (charts === 'inturn') drawing.charts = 'inturn';
  else if (charts !== null) refusedValues.push(`charts=${charts.slice(0, 32)}`);
  const turn = q.get('unitTurnMs');
  if (turn !== null) {
    if (!testMode) refused.push('unitTurnMs');
    else {
      const ms = Number(turn);
      if (Number.isFinite(ms) && ms > 0) drawing.unitTurnMs = Math.min(5000, Math.round(ms));
    }
  }
  const budget = q.get('frameBudgetMs');
  if (budget !== null) {
    if (!testMode) refused.push('frameBudgetMs');
    else {
      const ms = Number(budget);
      if (Number.isFinite(ms) && ms > 0) drawing.frameBudgetMs = Math.min(60_000, Math.round(ms));
    }
  }
  const hold = q.get('standinHoldMs');
  if (hold !== null) {
    if (!testMode) refused.push('standinHoldMs');
    else {
      const ms = Number(hold);
      if (Number.isFinite(ms) && ms > 0) drawing.standinHoldMs = Math.min(10_000, Math.round(ms));
    }
  }
  const bent = q.get('bent');
  if (bent === 'held' || bent === 'direct') {
    if (testMode) drawing.liveBent = bent === 'held';
    else refused.push('bent');
  }
  let picture: PictureSwitch = 'on';
  if (pictureSwitch(q.get(PICTURE_SWITCH_PARAM)) === 'off') {
    if (testMode) picture = 'off';
    else refused.push(PICTURE_SWITCH_PARAM);
  }
  const h = armHSwitches(q.get('h'));
  let armH: ArmHSwitches | undefined;
  if (h.bad || (h.armH && !testMode)) refused.push('h');
  else armH = h.armH;
  let prepareAway = prepareAwayOn;
  const prep = q.get('prepare');
  if (prep !== null) {
    if (testMode && (prep === 'away' || prep === 'in')) prepareAway = prep === 'away';
    else refused.push('prepare');
  }
  const motion = q.get('motion');
  const forceMotion = testMode && motion === 'force';
  if (motion !== null && !forceMotion) refused.push('motion');
  return {
    forceCanvas2d: q.get('renderer') === '2d',
    allowFallbackAdapter: q.get('renderer') === 'webgpu',
    drawing,
    picture,
    ...(armH ? { armH } : {}),
    prepareAway,
    forceMotion,
    refused,
    refusedValues,
  };
}

/**
 * The output's default size (Q105.a, design/29 "B1"): 1920x1080, whatever the display's pixel ratio. Venue screens
 * are 1080 (Q104) and a picture is never decoded above 1920 (Q110.c), so a window on a 4K panel, or on a 1080 panel
 * at 200 %, draws at 1080 and the browser scales the canvas to the screen. `?res=3840x2160` still asks for 4K.
 */
export const OUTPUT_DEFAULT_WIDTH = 1920;
export const OUTPUT_DEFAULT_HEIGHT = 1080;

/** The sizes `?res=WxH` may ask for: anything outside is refused and the default used. */
export const OUTPUT_MIN = { width: 320, height: 180 } as const;
export const OUTPUT_MAX = { width: 7680, height: 4320 } as const;

/**
 * The output's render size (main.ts): `?res=WxH` when given (2-5 digits each, 320..7680 by 180..4320, made even
 * by rounding down; anything else is refused, named in `refusedRes`, and the default used: a typo never becomes a
 * huge or empty canvas), else the largest 16:9 that fits
 * inside the screen's device pixels (screen size x pixel ratio, as main drew before B1), never above 1920x1080 and
 * never below 320 wide or 180 high, with even sides. A screen smaller than 1080 keeps its own size (no pixels drawn
 * that it cannot show, and the e2e's 1x1 test marker stays one screen pixel); a larger one, or a high pixel ratio,
 * gets 1920x1080.
 */
export function outputResolution(
  res: string | null,
  screen: { width: number; height: number },
  dpr: number,
): { width: number; height: number; refusedRes?: string } {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(res ?? '');
  if (m) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (w >= OUTPUT_MIN.width && w <= OUTPUT_MAX.width && h >= OUTPUT_MIN.height && h <= OUTPUT_MAX.height)
      return { width: w - (w % 2), height: h - (h % 2) };
  }
  const refused = res !== null && res !== '' ? { refusedRes: res.slice(0, 32) } : {};
  // A pixel ratio below 1 (page zoom out) is kept as main had it: the device pixels shrink with it (pinned).
  const ratio = dpr > 0 ? dpr : 1;
  const sw = Math.round(screen.width * ratio);
  const sh = Math.round(screen.height * ratio);
  let width = Math.min(OUTPUT_DEFAULT_WIDTH, Math.max(320, sw));
  let height = Math.round((width * 9) / 16);
  if (height > sh && sh > 0) {
    height = Math.max(180, Math.min(OUTPUT_DEFAULT_HEIGHT, sh));
    width = Math.round((height * 16) / 9);
  }
  return { width: width - (width % 2), height: height - (height % 2), ...refused };
}
