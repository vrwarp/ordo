/**
 * B2 (ADR 0018): with the hub picturing moving slides, the keys job keys a slide whose inline record has a live set
 * only while that set still fits the slide (`liveSetHolds`); otherwise no key, no row and no error,
 * so the slide is drawn live. Off, every record is keyed as before B2 (goLive lists no row of a live-set slide then).
 */
import type { Slide } from '@ordo/domain';
import { DEFAULT_LYRIC_STYLE } from '@ordo/domain';
import { pictureSource, planRecord, prerenderKey } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { cpuPool } from '../src/pool.ts';
import { PrerenderKeys } from '../src/prerenderkeys.ts';
import { prerenderKeysTask } from '../src/slidetasks.ts';
import { sleep, startHub, type TestHub } from './helpers.ts';
import { bigSlide, canonicalBytes, fullOf, presentationOf } from './prerender-helpers.ts';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const rects = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    type: 'shape' as const,
    box: box((i % 40) * 40, Math.floor(i / 40) * 40, 30, 30),
    shape: 'rect' as const,
    fill: { r: 200, g: 0, b: 0, a: 1 },
    opacity: 1,
    radius: 0,
  }));
const steps = {
  id: 'steps',
  type: 'text' as const,
  box: box(100, 900, 600, 100),
  text: 'one\ntwo',
  paras: [{}, { hidden: true }],
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
};
const moving = (): Slide =>
  planRecord({ id: 'm', objects: [...rects(300), steps] } as Slide, { anchored: true });
const still = (): Slide => planRecord({ id: 's', objects: rects(300) } as Slide, { anchored: true });

const task = (slides: Slide[], o: { moving?: boolean; kind?: 'song' | 'slides' } = {}) =>
  prerenderKeysTask({
    slides: slides.map((s) => ({
      slideId: s.id,
      standIn: s,
      media: {},
      ...(o.kind ? { kind: o.kind } : {}),
    })),
    fonts: [],
    ...(o.moving !== undefined ? { moving: o.moving } : {}),
  }).keys.filter((k) => !('skipped' in k));

describe('prerenderKeysTask and the moving switch', () => {
  it('the fixtures: a record with a live set and one without', () => {
    expect(moving().prerender).toEqual({ why: ['count'], live: ['steps'] });
    expect(still().prerender).toEqual({ why: ['count'], live: [] });
  });

  it('on: the live-set slide is keyed with its live set (the still part only)', () => {
    const m = moving();
    const [k] = task([m], { moving: true });
    expect(k).toMatchObject({
      slideId: 'm',
      key: prerenderKey(pictureSource(m, ['steps'], { mediaFile: () => undefined, fonts: [] })),
    });
  });

  it('off (or not given): keyed as before B2, stale or not (goLive lists no row of it while off)', () => {
    const m = moving();
    const stale = {
      ...m,
      id: 'x',
      objects: [...m.objects, { ...steps, id: 'steps2', box: box(900, 900, 100, 50) }],
    } as Slide;
    for (const o of [{ moving: false }, {}]) {
      const out = task([m, still(), stale], o);
      expect(out.map((k) => k.slideId)).toEqual(['m', 's', 'x']);
    }
  });

  it('a skipped slide is told apart from an error (the job does not count it as a failure)', () => {
    const m = moving();
    const stale = {
      ...m,
      objects: [...m.objects, { ...steps, id: 'steps2', box: box(900, 900, 100, 50) }],
    } as Slide;
    const out = prerenderKeysTask({
      slides: [{ slideId: 'm', standIn: stale, media: {} }],
      fonts: [],
      moving: true,
    }).keys;
    expect(out).toEqual([{ slideId: 'm', skipped: 'moving' }]);
  });

  it('on but stale: an edit that leaves the set short gets no key', () => {
    const m = moving();
    // A new step box the record does not list.
    const edited = { ...m, objects: [...m.objects, { ...steps, id: 'steps2', box: box(900, 900, 100, 50) }] };
    expect(task([edited as Slide], { moving: true })).toEqual([]);
    // An object put above the live box, overlapping it.
    const covered = {
      ...m,
      objects: [...m.objects, { ...rects(1)[0]!, id: 'cover', box: box(120, 920, 50, 50) }],
    };
    expect(task([covered as Slide], { moving: true })).toEqual([]);
    // The lyric rule follows the presentation's kind: a song's lyric box must be live.
    const song = { ...m, lyricObjectId: 'r0' } as Slide;
    expect(task([song], { moving: true, kind: 'slides' })).toHaveLength(1);
    expect(task([song], { moving: true, kind: 'song' })).toEqual([]);
  });
});

// B2 deepen (plan §4.3 bar table: "a liveSetHolds cap for file-form slides"): a slide kept in a slide file is checked
// too, on the whole slide its pages hold, in the pool, within the check's bound (FILE_OBJECTS_MAX objects, at most
// PICTURE_COUNTS.objects live). Its live set is the one `withFullSlide` wrote (`liveSet`, which may demote an
// anchor); with the switch on a set that leaves an anchor out would picture a moving part frozen, so no key.
describe('prerenderKeysTask: a file-form slide with a live set', () => {
  const fileSlide = () => {
    const slide = bigSlide('f', 1200);
    slide.objects.push({ ...steps, box: box(1200, 900, 300, 100) } as Slide['objects'][number]);
    return fullOf(slide);
  };
  const input = (f: ReturnType<typeof fileSlide>, standIn: Slide) => ({
    slideId: standIn.id,
    standIn,
    media: {},
    head: new Uint8Array(canonicalBytes(f.pages.head)),
    pages: f.pages.pages.map((p) => new Uint8Array(canonicalBytes(p.page))),
  });
  it('fresh: keyed, on and off', () => {
    const f = fileSlide();
    expect(f.standIn.prerender?.file).toBeDefined();
    expect(f.standIn.prerender?.live).toContain('steps');
    for (const moving of [true, false]) {
      const out = prerenderKeysTask({ slides: [input(f, f.standIn)], fonts: [], moving }).keys;
      expect(out).toEqual([expect.objectContaining({ slideId: 'f', key: expect.any(String) })]);
    }
  });
  it('a live set that leaves the step box out: no key with the switch on, keyed as before B2 off', () => {
    const f = fileSlide();
    const record = f.standIn.prerender!;
    const short = {
      ...f.standIn,
      prerender: { ...record, live: record.live.filter((id) => id !== 'steps') },
    };
    expect(short.prerender.live.length).toBeGreaterThan(0);
    expect(prerenderKeysTask({ slides: [input(f, short)], fonts: [], moving: true }).keys).toEqual([
      { slideId: 'f', skipped: 'moving' },
    ]);
    const off = prerenderKeysTask({ slides: [input(f, short)], fonts: [], moving: false }).keys;
    expect(off).toEqual([expect.objectContaining({ slideId: 'f', key: expect.any(String) })]);
  });
});

describe('PrerenderKeys with the moving option (the jobs count a skipped slide as done)', () => {
  let hub: TestHub | undefined;
  afterEach(async () => {
    await hub?.cleanup();
    hub = undefined;
  });

  it('a stale live-set slide gets no row, and the start-up fill leaves the presentation clean (not dirty)', async () => {
    hub = await startHub();
    const m = moving();
    const stale = {
      ...m,
      objects: [...m.objects, { ...steps, id: 'steps2', box: box(900, 900, 100, 50) }],
    } as Slide;
    const p = hub.lib.savePresentation({ ...presentationOf([stale, still()]), rev: 1 }, { create: true });
    const pk = new PrerenderKeys(hub.lib, hub.store, () => cpuPool(), {
      live: () => 'idle',
      log: hub.log,
      startDelayMs: 10,
      moving: () => true,
    });
    expect((await pk.keysFor(p)).map((r) => r.slideId)).toEqual([still().id]);
    pk.start();
    await sleep(100);
    await pk.idle();
    expect(pk.dirty(p.id)).toBe(false);
    pk.stop();
  });
});
