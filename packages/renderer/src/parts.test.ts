import {
  type BuildEffect,
  DEFAULT_THEME,
  lyricSlide,
  type ShapeObject,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  type BuildPart,
  drawPart,
  PART_FX,
  partState,
  planBuild,
  PS_ALPHA,
  PS_DX,
  PS_DY,
  PS_MASK,
  PS_MP,
  PS_MW,
  PS_SCALE,
  PS_SIZE,
  PS_TURN,
} from './parts.ts';

const box = { x: 100, y: 100, w: 400, h: 200, rotation: 0 };
const text = (id: string, words: string): TextObject => ({
  ...(lyricSlide(words, DEFAULT_THEME).objects[0] as TextObject),
  id,
  text: words,
  box,
});
const shape = (id: string): ShapeObject =>
  ({ id, type: 'shape', box, shape: 'rect', opacity: 1, radius: 0 }) as ShapeObject;
const fx = (id: string, e: Partial<BuildEffect> = {}, line?: number): BuildEffect => ({
  start: 'click',
  ms: 1000,
  effect: 'fade',
  ...e,
  target: { objectId: id, ...(line === undefined ? {} : { paras: [line, line] }) },
});
const slide = (objects: Slide['objects'], build: BuildEffect[]): Slide => ({ id: 's', objects, build });

describe('taking a slide apart', () => {
  it('keeps what lies below everything that moves in the base, and the rest in order', () => {
    const p = planBuild(
      slide([shape('below'), shape('a'), shape('between'), shape('b'), shape('above')], [fx('a'), fx('b')]),
    )!;
    expect(p.base.objects.map((o) => o.id)).toEqual(['below']);
    expect(p.base.build).toBeUndefined();
    expect(p.parts.map((x) => [x.slide.objects[0]!.id, x.fx.length / PART_FX])).toEqual([
      ['a', 1],
      ['between', 0],
      ['b', 1],
      ['above', 0],
    ]);
  });
  it('is null when nothing on the slide moves', () => {
    expect(planBuild(slide([shape('a')], []))).toBeNull();
    expect(planBuild(slide([shape('a')], [fx('gone')]))).toBeNull();
  });
  it('makes a part of each run of lines, laid out as the whole text', () => {
    const p = planBuild(slide([text('t', 'Head\nOne\nTwo\nThree')], [fx('t', {}, 1), fx('t', {}, 2)]))!;
    const seen = (s: Slide) =>
      (s.objects[0] as TextObject).text
        .split('\n')
        .filter((_, i) => !(s.objects[0] as TextObject).paras?.[i]?.hidden);
    expect(seen(p.base)).toEqual(['Head', 'Three']);
    expect(p.parts.map((x) => seen(x.slide))).toEqual([['One'], ['Two']]);
    expect(p.parts[1]!.lines).toMatchObject({ from: 2, to: 2 });
  });
  it('leaves a playing video where the compositor plays it', () => {
    const video = { ...shape('v'), type: 'image', mediaId: 'm', fit: 'cover', play: {} } as never;
    const p = planBuild(slide([shape('a'), video, shape('b')], [fx('v'), fx('a')]))!;
    expect(p.base.objects.map((o) => o.id)).toEqual(['v']);
    expect(p.parts.map((x) => x.slide.objects[0]!.id)).toEqual(['a', 'b']);
  });
  it('takes the bounds of a turned object', () => {
    const p = planBuild(slide([{ ...shape('a'), box: { ...box, rotation: 90 } }], [fx('a')]))!;
    expect(p.parts[0]!.box!.map(Math.round)).toEqual([200, 0, 200, 400]);
  });
});

describe('where a part is', () => {
  const W = 1920;
  const H = 1080;
  const at = (e: Partial<BuildEffect>[], n: number, ms: number) => {
    const [p] = planBuild(
      slide(
        [shape('a')],
        e.map((x) => fx('a', x)),
      ),
    )!.parts;
    const o = new Float64Array(PS_SIZE);
    const part = { x: 90, y: 90, w: 420, h: 220, box: p!.box!, fx: p!.fx };
    const moving = partState(part, { n, at: 10_000 }, 10_000 + ms, W, H, o);
    return { o, moving };
  };
  it('is not there before its click, comes in, and stays', () => {
    expect(at([{}], 0, 0)).toMatchObject({ moving: false });
    expect(at([{}], 0, 0).o[PS_ALPHA]).toBe(0);
    expect(at([{}], 1, 500).o[PS_ALPHA]).toBeCloseTo(0.5);
    expect(at([{}], 1, 500).moving).toBe(true);
    expect(at([{}], 1, 1000)).toMatchObject({ moving: false });
    expect(at([{}], 1, 1000).o[PS_ALPHA]).toBe(1);
    expect(at([{}], 2, 1).o[PS_ALPHA]).toBe(1);
  });
  it('leaves, and is gone', () => {
    expect(at([{ out: true }], 0, 0).o[PS_ALPHA]).toBe(1);
    expect(at([{ out: true }], 1, 2000).o[PS_ALPHA]).toBe(0);
  });
  it('comes, then leaves by a later click', () => {
    const e = [{}, { out: true, effect: 'fly', dir: 'l' } as const];
    expect(at(e, 1, 2000).o[PS_ALPHA]).toBe(1);
    expect(at(e, 2, 999).o[PS_DX]).toBeLessThan(-400);
    expect(at(e, 2, 1000).o[PS_ALPHA]).toBe(0);
  });
  it('flies from outside the frame and ends in its place', () => {
    const start = at([{ effect: 'fly', dir: 'd' }], 1, 0).o;
    expect(start[PS_DY]).toBeCloseTo(H - 100);
    expect(at([{ effect: 'fly', dir: 'd' }], 1, 1000).o[PS_DY]).toBe(0);
  });
  it('masks with some room about the box, grows, and turns to where it ends', () => {
    const wipe = at([{ effect: 'wipe', dir: 'l' }], 1, 250).o;
    expect(wipe[PS_MASK]).toBeGreaterThan(0);
    expect(wipe[PS_MP]).toBeCloseTo(0.25);
    expect(wipe[PS_MW]).toBeGreaterThan(400);
    expect(at([{ effect: 'zoom', dir: 'in' }], 1, 0).o[PS_SCALE]).toBe(0);
    expect(at([{ effect: 'zoom', dir: 'out' }], 1, 0).o[PS_SCALE]).toBeGreaterThan(1);
    const spin = [{ effect: 'spin', turnDeg: 90 } as const];
    expect(at(spin, 0, 0).o[PS_ALPHA]).toBe(1);
    expect(at(spin, 1, 1000).o[PS_TURN]).toBeCloseTo(Math.PI / 2);
  });
  it('appears at once, and an effect with a delay waits for it', () => {
    expect(at([{ effect: 'appear', ms: 700 }], 1, 0).o[PS_ALPHA]).toBe(1);
    const late = at([{ delayMs: 400 }], 1, 300);
    expect([late.moving, late.o[PS_ALPHA]]).toEqual([true, 0]);
  });
  it('draws nothing for a part that is not there', () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_, k) => () => calls.push(String(k)), set: () => true });
    drawPart(ctx as never, { bitmap: {} } as BuildPart<never>, at([{}], 0, 0).o);
    expect(calls).toEqual([]);
  });
});
