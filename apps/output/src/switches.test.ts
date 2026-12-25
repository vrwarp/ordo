import { describe, expect, it } from 'vitest';
import { PREPARE_AWAY_ON } from '@ordo/domain/prepareAway.ts';
import { OUTPUT_DEFAULT_HEIGHT, OUTPUT_DEFAULT_WIDTH, outputResolution, outputSwitches } from './switches.ts';

/*
 * The output window's URL switches (main.ts, beside `?renderer=2d`): venue troubleshooting switches for drawing
 * (design/14 "Late units"), carried to the asset worker in its init, and a test-mode-only slow-down of unit turns.
 */
const q = (s: string) => new URLSearchParams(s);

describe('output URL switches', () => {
  it('reads the renderer switches as before', () => {
    expect(outputSwitches(q('renderer=2d'), false)).toMatchObject({
      forceCanvas2d: true,
      allowFallbackAdapter: false,
    });
    expect(outputSwitches(q('renderer=webgpu'), false)).toMatchObject({
      forceCanvas2d: false,
      allowFallbackAdapter: true,
    });
  });

  it('carries ?late=next, ?warm=off and ?effects=base into the drawing switches; nothing by default', () => {
    expect(outputSwitches(q(''), false).drawing).toEqual({});
    expect(outputSwitches(q('late=next&warm=off&effects=base'), false).drawing).toEqual({
      late: 'next',
      warm: false,
      effects: 'base',
    });
    // Anything else is not a switch.
    expect(outputSwitches(q('late=never&warm=maybe&effects=all'), false).drawing).toEqual({});
  });

  it('carries ?frame=off (the cut drawing as before the underlay frame) and nothing else of it; the frame is on by default', () => {
    expect(outputSwitches(q('frame=off'), false).drawing).toEqual({ frame: 'off' });
    expect(outputSwitches(q('frame=off&late=next&warm=off&effects=base'), false).drawing).toEqual({
      late: 'next',
      warm: false,
      effects: 'base',
      frame: 'off',
    });
    // on by default: nothing says frame, and no other value is a switch
    expect(outputSwitches(q(''), false).drawing.frame).toBeUndefined();
    expect(outputSwitches(q('frame=on'), false).drawing).toEqual({});
    expect(outputSwitches(q('frame=0'), false).drawing).toEqual({});
  });

  it('track G: carries ?arm=wait (the GO path of 0.14.0) in any mode; another value is refused and named', () => {
    // Absent: the stand-in at the arm (GO_ARM_STANDIN), nothing in the drawing switches.
    expect(outputSwitches(q(''), false)).toMatchObject({ drawing: {}, refusedValues: [] });
    for (const testMode of [false, true]) {
      const on = outputSwitches(q('arm=wait&late=next'), testMode);
      expect(on.drawing).toEqual({ arm: 'wait', late: 'next' });
      expect(on.refused).toEqual([]);
      expect(on.refusedValues).toEqual([]);
    }
    for (const bad of ['now', 'WAIT', '', 'wait,now', 'x'.repeat(200)]) {
      const s = outputSwitches(q(`arm=${encodeURIComponent(bad)}`), true);
      expect(s.drawing.arm, bad).toBeUndefined();
      // Named (cut to 32 characters, as `?res=`), so the console says what it would not take.
      expect(s.refusedValues, bad).toEqual([`arm=${bad.slice(0, 32)}`]);
    }
  });

  it('C2 track M: takes ?bent=held|direct only in test mode (LIVE_BENT_PICTURES_ON either way) and refuses it outside', () => {
    expect(outputSwitches(q('bent=held'), true)).toMatchObject({ drawing: { liveBent: true }, refused: [] });
    expect(outputSwitches(q('bent=direct'), true)).toMatchObject({
      drawing: { liveBent: false },
      refused: [],
    });
    expect(outputSwitches(q('bent=other'), true).drawing.liveBent).toBeUndefined();
    expect(outputSwitches(q(''), true).drawing.liveBent).toBeUndefined();
    const prod = outputSwitches(q('bent=held'), false);
    expect(prod.drawing.liveBent).toBeUndefined();
    expect(prod.refused).toContain('bent');
  });

  it('takes ?unitTurnMs only in test mode, bounded, and refuses it outside test mode', () => {
    expect(outputSwitches(q('unitTurnMs=40'), true)).toMatchObject({
      drawing: { unitTurnMs: 40 },
      refused: [],
    });
    expect(outputSwitches(q('unitTurnMs=99999'), true).drawing.unitTurnMs).toBe(5000);
    expect(outputSwitches(q('unitTurnMs=-3'), true).drawing.unitTurnMs).toBeUndefined();
    const venue = outputSwitches(q('unitTurnMs=40&late=next'), false);
    expect(venue.drawing).toEqual({ late: 'next' });
    expect(venue.refused).toEqual(['unitTurnMs']);
  });
  it('d/svc deepen1 (W46 e2e): takes ?frameBudgetMs only in test mode, bounded, and refuses it outside test mode', () => {
    expect(outputSwitches(q('frameBudgetMs=1'), true)).toMatchObject({
      drawing: { frameBudgetMs: 1 },
      refused: [],
    });
    expect(outputSwitches(q('frameBudgetMs=999999'), true).drawing.frameBudgetMs).toBe(60_000);
    expect(outputSwitches(q('frameBudgetMs=0'), true).drawing.frameBudgetMs).toBeUndefined();
    expect(outputSwitches(q('frameBudgetMs=x'), true).drawing.frameBudgetMs).toBeUndefined();
    const venue = outputSwitches(q('frameBudgetMs=1&late=next'), false);
    expect(venue.drawing).toEqual({ late: 'next' });
    expect(venue.refused).toEqual(['frameBudgetMs']);
  });
  it('d/svc deepen2 (stand-in 3b e2e): takes ?standinHoldMs only in test mode, bounded, and refuses it outside test mode', () => {
    expect(outputSwitches(q('standinHoldMs=3000'), true)).toMatchObject({
      drawing: { standinHoldMs: 3000 },
      refused: [],
    });
    expect(outputSwitches(q('standinHoldMs=999999'), true).drawing.standinHoldMs).toBe(10_000);
    expect(outputSwitches(q('standinHoldMs=0'), true).drawing.standinHoldMs).toBeUndefined();
    expect(outputSwitches(q('standinHoldMs=x'), true).drawing.standinHoldMs).toBeUndefined();
    const venue = outputSwitches(q('standinHoldMs=3000&late=next'), false);
    expect(venue.drawing).toEqual({ late: 'next' });
    expect(venue.refused).toEqual(['standinHoldMs']);
  });
  it('takes ?h= (arm H toggles) only in test mode; an unknown token refuses the whole switch', () => {
    expect(outputSwitches(q('h=nonext,admit'), true)).toMatchObject({
      armH: { nonext: true, admit: true },
      refused: [],
    });
    expect(outputSwitches(q('h=order,nofill'), true).armH).toEqual({ order: true, nofill: true });
    expect(outputSwitches(q('h=defer'), true).armH).toEqual({ defer: true });
    const venue = outputSwitches(q('h=nonext'), false);
    expect(venue.armH).toBeUndefined();
    expect(venue.refused).toEqual(['h']);
    const typo = outputSwitches(q('h=nonext,nonxt'), true);
    expect(typo.armH).toBeUndefined();
    expect(typo.refused).toEqual(['h']);
    expect(outputSwitches(q(''), true).armH).toBeUndefined();
    expect(outputSwitches(q('h='), true)).toMatchObject({ refused: [] });
  });

  it('takes ?motion=force only in test mode, and no other value', () => {
    expect(outputSwitches(q('motion=force'), true)).toMatchObject({ forceMotion: true, refused: [] });
    expect(outputSwitches(q(''), true)).toMatchObject({ forceMotion: false, refused: [] });
    expect(outputSwitches(q('motion=force'), false)).toMatchObject({
      forceMotion: false,
      refused: ['motion'],
    });
    expect(outputSwitches(q('motion=off'), true)).toMatchObject({ forceMotion: false, refused: ['motion'] });
  });

  it('takes ?picture=off only in test mode, as the exact value off, and refuses it outside test mode (B1)', () => {
    expect(outputSwitches(q(''), true).picture).toBe('on');
    expect(outputSwitches(q('picture=off'), true)).toMatchObject({ picture: 'off', refused: [] });
    // only `off` is the switch (picture-contract.ts grammar); nothing else turns pictures off or is refused
    for (const v of ['on', 'OFF', 'Off', '0', 'false', 'no', '', 'off ']) {
      expect(outputSwitches(q(`picture=${encodeURIComponent(v)}`), true), v).toMatchObject({
        picture: 'on',
        refused: [],
      });
      expect(outputSwitches(q(`picture=${encodeURIComponent(v)}`), false).refused, v).toEqual([]);
    }
    // a venue window: refused and said, pictures stay on, the other switches unchanged
    const venue = outputSwitches(q('picture=off&late=next&renderer=2d'), false);
    expect(venue).toMatchObject({ picture: 'on', forceCanvas2d: true, drawing: { late: 'next' } });
    expect(venue.refused).toEqual(['picture']);
    expect(outputSwitches(q('picture=off&unitTurnMs=5'), false).refused).toEqual(['unitTurnMs', 'picture']);
    // it is not a drawing switch: the asset worker's init does not carry it
    expect(outputSwitches(q('picture=off'), true).drawing).toEqual({});
  });
});

/*
 * The output's render size (main.ts): 1920x1080 by default whatever the display's pixel ratio (Q105.a; design/29 "B1"),
 * 16:9 inside the screen's device pixels, and `?res=WxH` as the override (its regex as before).
 */
describe('output resolution (Q105.a)', () => {
  const r = (res: string | null, w: number, h: number, dpr: number) =>
    outputResolution(res, { width: w, height: h }, dpr);
  const HD = { width: 1920, height: 1080 };

  it('is 1920x1080 by default', () => {
    expect({ width: OUTPUT_DEFAULT_WIDTH, height: OUTPUT_DEFAULT_HEIGHT }).toEqual(HD);
  });

  it('draws 1080 on a 1080 screen at pixel ratio 1 and 2, and on a 4K screen', () => {
    expect(r(null, 1920, 1080, 1)).toEqual(HD);
    // a 4K panel at 200 % (screen 1920x1080 CSS px, 3840x2160 device px): main drew 3840x2160
    expect(r(null, 1920, 1080, 2)).toEqual(HD);
    // a 4K screen at 100 %
    expect(r(null, 3840, 2160, 1)).toEqual(HD);
    // a 4K panel at 150 %, a 1440p screen at 150 %, an ultrawide
    expect(r(null, 2560, 1440, 1.5)).toEqual(HD);
    expect(r(null, 2560, 1440, 1)).toEqual(HD);
    expect(r(null, 3440, 1440, 1)).toEqual(HD);
    // a 5K panel at 200 %
    expect(r(null, 2560, 1440, 2)).toEqual(HD);
  });

  it('keeps 16:9 inside a smaller or narrower screen, as main did', () => {
    expect(r(null, 1280, 720, 1)).toEqual({ width: 1280, height: 720 }); // the e2e viewport
    expect(r(null, 1280, 720, 1.5)).toEqual(HD); // its device pixels are 1920x1080
    expect(r(null, 1366, 768, 1)).toEqual({ width: 1366, height: 768 });
    expect(r(null, 1024, 768, 1)).toEqual({ width: 1024, height: 576 });
    expect(r(null, 1280, 1024, 1)).toEqual({ width: 1280, height: 720 }); // xvfb-run's default display
    // a screen less than 16:9 tall: fitted by its height
    expect(r(null, 1920, 800, 1)).toEqual({ width: 1422, height: 800 });
    expect(r(null, 3840, 1600, 1)).toEqual(HD);
    // floors
    expect(r(null, 200, 100, 1)).toEqual({ width: 320, height: 180 });
    // portrait: 16:9 across its width
    expect(r(null, 1080, 1920, 1)).toEqual({ width: 1080, height: 608 });
    // a pixel ratio the browser does not give is taken as 1
    expect(r(null, 1280, 720, 0)).toEqual({ width: 1280, height: 720 });
  });

  it('never goes above 1920x1080 nor gives an odd side without ?res', () => {
    for (const [w, h] of [
      [1920, 1080],
      [3840, 2160],
      [1366, 768],
      [1440, 900],
      [2048, 1536],
      [1093, 615],
    ] as const)
      for (const dpr of [1, 1.25, 1.5, 2, 3]) {
        const o = r(null, w, h, dpr);
        expect(o.width).toBeLessThanOrEqual(1920);
        expect(o.height).toBeLessThanOrEqual(1080);
        expect((o.width % 2) + (o.height % 2)).toBe(0);
      }
  });

  it('takes ?res=WxH as the override, 4K included, with the regex as before', () => {
    expect(r('3840x2160', 1920, 1080, 1)).toEqual({ width: 3840, height: 2160 });
    expect(r('3840x2160', 1920, 1080, 2)).toEqual({ width: 3840, height: 2160 });
    expect(r('1280x720', 3840, 2160, 2)).toEqual({ width: 1280, height: 720 });
    // not the grammar: the default
    for (const bad of ['', '4k', '3840X2160', '3840x', '1x1', '123456x2160', ' 3840x2160', '3840x2160px'])
      expect(r(bad, 3840, 2160, 2)).toEqual(bad ? { ...HD, refusedRes: bad } : HD);
  });

  it('bounds ?res to 320x180..7680x4320, even sides, and names a refused one', () => {
    expect(r('320x180', 1920, 1080, 1)).toEqual({ width: 320, height: 180 });
    expect(r('7680x4320', 1920, 1080, 1)).toEqual({ width: 7680, height: 4320 });
    expect(r('1080x1920', 1920, 1080, 1)).toEqual({ width: 1080, height: 1920 }); // portrait: bounds only
    expect(r('1921x1081', 1920, 1080, 1)).toEqual(HD); // even, rounded down
    expect(r('321x181', 1920, 1080, 1)).toEqual({ width: 320, height: 180 });
    for (const bad of [
      '00x00',
      '319x180',
      '320x179',
      '7681x4320',
      '7680x4321',
      '99999x99999',
      '1920x',
      '-1920x1080',
    ])
      expect(r(bad, 1920, 1080, 1), bad).toEqual({ ...HD, refusedRes: bad });
    expect('refusedRes' in r(null, 1920, 1080, 1)).toBe(false);
    expect('refusedRes' in r('', 1920, 1080, 1)).toBe(false);
    expect(r('x'.repeat(100), 1920, 1080, 1).refusedRes).toHaveLength(32);
    // any string: a bounded, even, finite canvas
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let i = 0; i < 500; i++) {
      const s = `${Math.floor(rnd() * 120000)}x${Math.floor(rnd() * 120000)}`;
      const o = r(s, 1920, 1080, 1);
      expect(o.width >= 320 && o.width <= 7680 && o.height >= 180 && o.height <= 4320, s).toBe(true);
      expect((o.width % 2) + (o.height % 2), s).toBe(0);
    }
  });

  it("keeps main's page-zoom behaviour: a pixel ratio below 1 shrinks the device pixels (pinned)", () => {
    // B1 decision: keep main's zoom behaviour (a zoom change was not taken) and pin it here.
    expect(r(null, 1920, 1080, 0.8)).toEqual({ width: 1536, height: 864 });
    expect(r(null, 1920, 1080, 0.5)).toEqual({ width: 960, height: 540 });
    expect(r(null, 1920, 1080, Number.NaN)).toEqual(HD);
    expect(r(null, 1920, 1080, -2)).toEqual(HD);
  });
});

/*
 * Track H (C1 headroom, H2): a large picture target prepared off the asset thread, in the prepare worker
 * (prepare-away.ts), while `PREPARE_AWAY_ON` (@ordo/domain/prepareAway.ts; false in Draft, on since deepen 1). The
 * switch is an injected default; test mode may force it either way (`?prepare=away`, `?prepare=in`), refused outside
 * test mode.
 */
describe('the prepare-away switch', () => {
  it('follows PREPARE_AWAY_ON, injected both ways; the shipped default is on (deepen 1 SWITCH)', () => {
    expect(PREPARE_AWAY_ON).toBe(true);
    expect(outputSwitches(q(''), false).prepareAway).toBe(true);
    expect(outputSwitches(q(''), false, true).prepareAway).toBe(true);
    expect(outputSwitches(q(''), true, false).prepareAway).toBe(false);
  });

  it('test mode forces it with ?prepare=away or ?prepare=in; outside test mode both are refused', () => {
    expect(outputSwitches(q('prepare=away'), true, false).prepareAway).toBe(true);
    expect(outputSwitches(q('prepare=in'), true, true).prepareAway).toBe(false);
    const off = outputSwitches(q('prepare=away'), false, false);
    expect(off.prepareAway).toBe(false);
    expect(off.refused).toContain('prepare');
    const on = outputSwitches(q('prepare=in'), false, true);
    expect(on.prepareAway).toBe(true);
    expect(on.refused).toContain('prepare');
    expect(outputSwitches(q('prepare=sideways'), true, false).refused).toContain('prepare');
  });
});
