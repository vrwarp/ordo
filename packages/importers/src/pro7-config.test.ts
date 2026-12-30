import { Look } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { importPro7, isPro7ConfigFile } from './index.ts';
import { type Msg, pro7Type } from './proto.ts';

const enc = (type: string, o: Msg) => {
  const t = pro7Type(type);
  return t.encode(t.fromObject(o)).finish();
};
const id = (string: string) => ({ string });
const act = (type: string, o: Msg) => ({ isEnabled: true, type: `ACTION_TYPE_${type}`, ...o });
const midi = (note: number, o: Msg = {}) =>
  act('COMMUNICATION', { communication: { midiCommand: { channel: 1, note, intensity: 1, ...o } } });
const start = (configuration: Msg) =>
  act('TIMER', {
    timer: {
      actionType: 'ACTION_RESET_AND_START',
      timerIdentification: { parameterName: 'T' },
      timerConfiguration: configuration,
    },
  });
const macros = (...list: Msg[]) => enc('rv.data.MacrosDocument', { macros: list });
const box = (x: number, y: number, width: number, height: number, link: Msg, text?: Msg) => ({
  element: { bounds: { origin: { x, y }, size: { width, height } }, ...(text ? { text } : {}) },
  dataLinks: [link],
});
const read = (files: Record<string, Uint8Array>) => importPro7(new Map(Object.entries(files)), {});

describe('ProPresenter Configuration', () => {
  it('knows its files, and not their copies', () => {
    expect(['Macros', 'Configuration/Stage', 'x/CCLI'].every(isPro7ConfigFile)).toBe(true);
    expect(['Macros - Copy', 'Macros.pro', 'My Stage', 'Props'].some(isPro7ConfigFile)).toBe(false);
  });

  it('reads macros in the terms of ordo and names the rest', () => {
    const { config } = read({
      'Configuration/Macros': macros(
        {
          uuid: id('AA'),
          name: 'Next Lighting Scene',
          actions: [midi(72), midi(60, { state: 'STATE_OFF' })],
        },
        {
          uuid: id('BB'),
          name: 'Pre-Service',
          actions: [
            start({ countdownToTime: { timeOfDay: 34200 } }),
            act('CLEAR', { clear: { targetLayer: 'CLEAR_TARGET_LAYER_BACKGROUND' } }),
            act('AUDIO_BIN_PLAYLIST', { playlistItem: { playlistName: 'Music' } }),
          ],
        },
        {
          uuid: id('CC'),
          name: 'Worship',
          actions: [
            act('CLEAR', { clear: { targetLayer: 'CLEAR_TARGET_LAYER_MESSAGES' } }),
            start({ countdown: { duration: 1200 } }),
          ],
        },
      ),
    });
    const [light, pre, worship] = config!.macros;
    expect(light).toMatchObject({
      uuid: 'aa',
      cues: [
        { channel: 1, type: 'noteOn', number: 72, value: 1 },
        { channel: 1, type: 'noteOff', number: 60, value: 1 },
      ],
      lost: [],
    });
    expect(pre).toMatchObject({
      countdownTo: '09:30',
      clearsBackground: true,
      cues: [],
      plays: { uuid: '', name: 'Music' },
      lost: [],
    });
    expect(pre!.clearsMessages).toBeUndefined();
    expect(worship).toMatchObject({
      clearsMessages: true,
      timer: { name: 'T', lengthMs: 1_200_000 },
      lost: [],
    });
    expect(worship!.timer!.overruns).toBeUndefined();
    expect(worship!.countdownTo).toBeUndefined();
  });

  it('takes the timer that the stage layout of the macro shows, and names the others', () => {
    const timer = (uuid: string, duration: number, o: Msg = {}) =>
      act('TIMER', {
        timer: {
          actionType: 'ACTION_RESET_AND_START',
          timerIdentification: { parameterUuid: id(uuid), parameterName: `${duration / 60} min` },
          timerConfiguration: { countdown: { duration }, ...o },
        },
      });
    const layout = {
      uuid: id('L1'),
      name: 'Worship',
      slide: {
        elements: [
          box(0, 0, 500, 100, {
            timerText: {
              timerUuid: id('T20'),
              colorTriggers: [
                { time: 30, color: { red: 1, green: 0.5, alpha: 1 } },
                { color: { red: 1, alpha: 1 } },
              ],
            },
          }),
        ],
      },
    };
    const stage = act('STAGE_LAYOUT', {
      stage: { stageScreenAssignments: [{ layout: { parameterUuid: id('L1'), parameterName: 'Worship' } }] },
    });
    const reset = act('TIMER', {
      timer: { actionType: 'ACTION_RESET', timerIdentification: { parameterName: '20 min' } },
    });
    const { config } = read({
      Macros: macros(
        {
          uuid: id('A'),
          name: 'Set',
          actions: [stage, timer('T15', 900), timer('T20', 1200, { allowsOverrun: true })],
        },
        { uuid: id('B'), name: 'No layout', actions: [timer('T15', 900), timer('T20', 1200)] },
        { uuid: id('C'), name: 'Reset', actions: [reset] },
      ),
      Stage: enc('rv.data.Stage.Document', { layouts: [layout] }),
    });
    const [set, plain, resets] = config!.macros;
    expect(set!.timer).toEqual({ uuid: 't20', name: '20 min', lengthMs: 1_200_000, overruns: true });
    expect(set!.lost).toEqual([
      'stage layout "Worship"',
      'the timer "15 min", as an item has one and "20 min" is it',
    ]);
    expect(plain!.timer!.uuid).toBe('t15');
    expect(resets).toMatchObject({ lost: ['resetting the timer "20 min"'] });
    expect(resets!.timer).toBeUndefined();
    expect(Look.parse(config!.stageLooks[0]).layers.props.timerColors).toEqual([
      { leftMs: 30_000, color: { r: 255, g: 128, b: 0, a: 1 } },
      { leftMs: 0, color: { r: 255, g: 0, b: 0, a: 1 } },
    ]);
  });

  it('drops a MIDI command ordo cannot send', () => {
    const { config } = read({ Macros: macros({ uuid: id('A'), name: 'M', actions: [midi(200)] }) });
    expect(config!.macros[0]).toMatchObject({ cues: [], lost: ['a command to another device'] });
  });

  it('makes a stage look of a stage layout', () => {
    const layout = {
      uuid: id('L1'),
      name: 'Sermon',
      slide: {
        size: { width: 1920, height: 1080 },
        elements: [
          box(10, 20, 900, 500, { slideImage: {} }),
          box(
            960,
            20,
            900,
            500,
            { slideText: { sourceSlide: 'SLIDE_SOURCE_TYPE_NEXT_SLIDE' } },
            { attributes: { font: { size: 42 } }, scaleBehavior: 'SCALE_BEHAVIOR_SCALE_FONT_UP_DOWN' },
          ),
          box(0, 600, 900, 400, { slideText: { sourceOption: 'TEXT_SOURCE_OPTION_NOTES' } }),
          box(
            1000,
            900,
            500,
            150,
            { clockText: {} },
            {
              attributes: {
                font: { size: 120 },
                textSolidFill: { red: 1, alpha: 1 },
                paragraphStyle: { alignment: 'ALIGNMENT_RIGHT' },
              },
              verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE',
            },
          ),
          box(1000, 600, 500, 150, { timerText: { timerUuid: id('T1') } }),
          box(1000, 760, 500, 130, { timerText: { timerUuid: id('T2') } }),
        ],
      },
    };
    const { config } = read({
      Stage: enc('rv.data.Stage.Document', { layouts: [layout] }),
      Timers: enc('rv.data.TimersDocument', {
        timers: [
          { uuid: id('T1'), name: '9:30', configuration: { countdownToTime: { timeOfDay: 34200 } } },
          { uuid: id('T2'), name: '35 min', configuration: { countdown: { duration: 2100 } } },
        ],
      }),
    });
    const look = Look.parse(config!.stageLooks[0]);
    expect(look).toMatchObject({ id: 'pro7-stage-l1', name: 'Sermon', kind: 'stage' });
    expect(look.layers.slide).toMatchObject({
      mode: 'lyricOnly',
      band: { x: 10, y: 20, w: 900, h: 500 },
      nextSlide: { band: { x: 960 }, style: { fontSizePx: 167 } },
    });
    expect(look.layers.props).toMatchObject({
      clock: true,
      countdown: true,
      elapsed: true,
      notes: true,
      mediaRemaining: false,
      style: {
        // 120 in the file: '12:00 PM' would not fit in 500.
        clock: { fontSizePx: 104, align: 'right', valign: 'middle', color: { r: 255, g: 0, b: 0, a: 1 } },
        countdown: { box: { y: 600 } },
        elapsed: { box: { y: 760 } },
      },
    });
  });

  it('gives a stage look the colour of its layout, and black under one that is see-through', () => {
    const floor = (slide: Msg) =>
      read({
        Stage: enc('rv.data.Stage.Document', {
          layouts: [
            {
              uuid: id('L1'),
              name: 'S',
              slide: { elements: [box(0, 0, 500, 100, { clockText: {} })], ...slide },
            },
          ],
        }),
      }).config!.stageLooks[0]!.clearColor;
    const color = { red: 1, green: 1, blue: 1 };
    const black = { r: 0, g: 0, b: 0, a: 1 };
    expect(floor({ backgroundColor: { ...color, alpha: 1 } })).toEqual(black);
    expect(floor({ drawsBackgroundColor: true, backgroundColor: color })).toEqual(black);
    expect(floor({ drawsBackgroundColor: true, backgroundColor: { ...color, alpha: 1 } })).toEqual({
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    });
  });

  it('takes plain messages and the CCLI number, and reports a broken file', () => {
    const r = read({
      Messages: enc('rv.data.MessageDocument', {
        messages: [{ messageText: 'Please move the blue car' }, { messageText: 'Starts in ${x}' }],
      }),
      CCLI: enc('rv.data.CCLIDocument', { enableCcliDisplay: true, ccliLicense: '123456' }),
      Macros: new Uint8Array([0xff, 0xff, 0xff]),
    });
    expect(r.config).toMatchObject({
      messages: ['Please move the blue car'],
      ccliLicense: '123456',
      macros: [],
    });
    expect(r.log.some((l) => l.level === 'warn' && l.item === 'Macros')).toBe(true);
  });

  it('gives a slide its own MIDI and says which macro it fires', () => {
    const pres = enc('rv.data.Presentation', {
      uuid: id('P'),
      name: 'P',
      cueGroups: [{ group: { uuid: id('G') }, cueIdentifiers: [id('C')] }],
      cues: [
        {
          uuid: id('C'),
          isEnabled: true,
          actions: [
            act('PRESENTATION_SLIDE', {
              slide: { presentation: { baseSlide: { size: { width: 1920, height: 1080 } } } },
            }),
            act('MACRO', { macro: { identification: { parameterUuid: id('AA'), parameterName: 'Next' } } }),
            midi(48),
          ],
        },
      ],
    });
    const r = read({ 'P.pro': pres });
    const slide = r.presentations[0]!.sections[0]!.slides[0]!;
    expect(slide.midi).toMatchObject({ kind: 'cues', cues: [{ number: 48 }] });
    expect(r.macroUses).toEqual([
      { presentationId: r.presentations[0]!.id, slideId: slide.id, uuid: 'aa', name: 'Next' },
    ]);
    expect(r.config).toBeUndefined();
  });
});
