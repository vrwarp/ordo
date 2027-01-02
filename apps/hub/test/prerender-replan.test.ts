/**
 * B2 (plan.md 4.2.4, ADR 0018): a save (PUT /presentations/:id) re-plans the inline record of the slides that already
 * carry one, and of a slide that shares its object ids with such a slide (a reveal sibling: the copies of B4's Split
 * reveal keep the ids), so an edit that adds or moves a moving part gets the live set it is due instead of a stale one.
 * Pure and idempotent; only while the hub pictures moving slides; it writes only the existing `prerender` field.
 */
import { DEFAULT_LYRIC_STYLE, type Presentation, type Slide } from '@ordo/domain';
import { liveSetHolds, planRecord } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { prerenderConfig, prerenderMovingConfig } from '../src/config.ts';
import { replanOnSave } from '../src/prerenderplan.ts';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { presentationOf } from './prerender-helpers.ts';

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
const steps = (id = 'steps', b = box(100, 900, 600, 100)) => ({
  id,
  type: 'text' as const,
  box: b,
  text: 'one\ntwo',
  paras: [{}, { hidden: true }],
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
});
const pres = (slides: Slide[], kind: Presentation['kind'] = 'slides'): Presentation =>
  ({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind,
    meta: { tags: [] },
    sections: [{ id: 's', label: 'Slides', short: 'S', slides }],
    arrangements: [],
    archived: false,
  }) as unknown as Presentation;
const slidesOf = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const opts = { moving: true, isMotion: () => undefined };

describe('replanOnSave', () => {
  it('refreshes a stale live set: a new step box joins it; a fresh record is left as it is (same object)', () => {
    const fresh = planRecord({ id: 'a', objects: [...rects(300), steps()] } as Slide, { anchored: true });
    const p = pres([fresh]);
    expect(replanOnSave(p, opts)).toBe(p);
    const edited = { ...fresh, objects: [...fresh.objects, steps('steps2', box(1000, 900, 100, 50))] };
    expect(liveSetHolds(edited, edited.prerender!.live)).toBe(false);
    const out = slidesOf(replanOnSave(pres([edited]), opts))[0]!;
    expect(out.prerender?.live).toEqual(['steps', 'steps2']);
    expect(liveSetHolds(out, out.prerender!.live)).toBe(true);
  });

  it('a B1 record on a slide that gained step text gets its live set', () => {
    const b1 = planRecord({ id: 'a', objects: rects(300) } as Slide, { anchored: false });
    expect(b1.prerender).toEqual({ why: ['count'], live: [] });
    const edited = { ...b1, objects: [...b1.objects, steps()] };
    expect(slidesOf(replanOnSave(pres([edited]), opts))[0]!.prerender).toEqual({
      why: ['count'],
      live: ['steps'],
    });
  });

  it('a B1 record (no live set) is saved as it came unless the slide gained a moving part (B1 save kept)', () => {
    // Found at the B2-B5 integration (e2e prerender.spec.ts S7c and Q2): a save re-planned a B1 record on a light slide
    // away, so an edited pictured slide got no new picture key. A B1 record only ever gains a live set at a save.
    const light = {
      id: 'l',
      objects: [steps('t', box(100, 300, 1600, 400))].map((o) => ({ ...o, paras: [] })),
      prerender: { why: ['count'], live: [] },
    } as unknown as Slide;
    const p = pres([light]);
    expect(replanOnSave(p, opts)).toBe(p);
    const b1 = planRecord({ id: 'a', objects: rects(300) } as Slide, { anchored: false });
    const shrunk = { ...b1, objects: b1.objects.slice(0, 2) };
    expect(slidesOf(replanOnSave(pres([shrunk]), opts))[0]).toBe(shrunk);
  });

  it('a reveal sibling (same object ids, no record) is planned; an unrelated slide without a record is not', () => {
    const first = planRecord({ id: 'a', objects: [...rects(300), steps()] } as Slide, { anchored: true });
    const sibling = {
      id: 'b',
      objects: first.objects.map((o) => (o.id === 'steps' ? { ...o, paras: [{}, {}] } : o)),
    } as Slide;
    const other = { id: 'c', objects: rects(300) } as Slide;
    const out = slidesOf(replanOnSave(pres([first, sibling, other]), opts));
    // Nothing on the sibling steps (every line shown): alone it is due a B1 record (an empty live set), and it takes
    // its sibling's live set instead, so both share one still picture (deepen round 2, one picture per reveal).
    expect(planRecord(sibling, { anchored: true }).prerender).toEqual({ why: ['count'], live: [] });
    expect(out[1]!.prerender).toEqual({ why: ['count'], live: ['steps'] });
    expect(out[2]).toBe(other);
  });

  it('off: the presentation comes back as it is', () => {
    const b1 = planRecord({ id: 'a', objects: rects(300) } as Slide);
    const edited = { ...b1, objects: [...b1.objects, steps()] };
    const p = pres([edited]);
    expect(replanOnSave(p, { ...opts, moving: false })).toBe(p);
  });

  it("never touches a record that is not this release's (a slide file), and never throws on junk", () => {
    const filed = {
      id: 'f',
      objects: [...rects(300), steps()],
      prerender: { why: ['bytes'], live: [], file: { ref: 'a'.repeat(64), bytes: 10 } },
    } as Slide;
    const p = pres([filed]);
    expect(replanOnSave(p, opts)).toBe(p);
    for (const junk of [undefined, null, 1, {}, { sections: 5 }, { sections: [{ slides: [null, 3] }] }])
      expect(() => replanOnSave(junk as never, opts)).not.toThrow();
  });

  it('the kind reaches the plan: a song lyric box is live', () => {
    const b1 = {
      id: 'a',
      objects: [...rects(300), { ...steps('lyric'), paras: undefined }],
      lyricObjectId: 'lyric',
    } as Slide;
    const rec = { ...b1, prerender: { why: ['count' as const], live: [] } };
    expect(slidesOf(replanOnSave(pres([rec], 'song'), opts))[0]!.prerender?.live).toEqual(['lyric']);
    expect(replanOnSave(pres([rec], 'slides'), opts).sections[0]!.slides[0]).toBe(rec);
  });
});

describe('PUT /presentations/:id re-plans with the hub answer', () => {
  const hubs: TestHub[] = [];
  afterEach(async () => {
    for (const h of hubs.splice(0)) await h.cleanup();
  });

  for (const [moving, want] of [
    ['on', ['steps']],
    ['off', []],
  ] as const)
    it(`moving ${moving}: a B1 slide that gained step text is saved with live ${JSON.stringify(want)}`, async () => {
      const h = await startHub({
        prerender: prerenderConfig('on'),
        prerenderMoving: prerenderMovingConfig(moving, false),
      });
      hubs.push(h);
      const ed = await login(h.url, EDIT_PIN);
      const b1 = planRecord({ id: 'a', objects: rects(300) } as Slide);
      const p = await ed.json<Presentation>('/presentations', {
        method: 'POST',
        json: { ...presentationOf([b1]), kind: 'slides' },
      });
      const edited = {
        ...p,
        sections: p.sections.map((sec) => ({
          ...sec,
          slides: sec.slides.map((s) => ({ ...s, objects: [...s.objects, steps()] })),
        })),
      };
      const saved = await ed.json<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: edited });
      expect(slidesOf(saved)[0]!.prerender).toEqual({ why: ['count'], live: want });
    });
});

describe('a slide past 16 pictures gets its record at a save (design/29 §1.14)', () => {
  const hubs: TestHub[] = [];
  afterEach(async () => {
    for (const h of hubs.splice(0)) await h.cleanup();
  });
  // The pictures are not in the library: a deck may name one that is gone.
  const pictures = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `i${i}`,
      type: 'image' as const,
      mediaId: `m${i}`,
      box: box(i * 30, 0, 20, 20),
      fit: 'cover' as const,
      opacity: 1,
      radius: 0,
    }));

  for (const [on, moving, want] of [
    ['on', 'on', { why: ['count'], live: [] }],
    ['on', 'off', { why: ['count'], live: [] }],
    ['off', 'off', undefined],
  ] as const)
    it(`pictures ${on}, moving ${moving}: POST, and a PUT that adds the 17th, store ${JSON.stringify(want)}`, async () => {
      const h = await startHub({
        prerender: prerenderConfig(on),
        prerenderMoving: prerenderMovingConfig(moving, false),
      });
      hubs.push(h);
      const ed = await login(h.url, EDIT_PIN);
      const create = (n: number) =>
        ed.json<Presentation>('/presentations', {
          method: 'POST',
          json: { ...presentationOf([{ id: 'a', objects: pictures(n) } as Slide]), kind: 'slides' },
        });
      expect(slidesOf(await create(17))[0]!.prerender).toEqual(want);
      const p = await create(16);
      expect(slidesOf(p)[0]!.prerender).toBeUndefined();
      const sections = p.sections.map((x) => ({
        ...x,
        slides: x.slides.map((s) => ({ ...s, objects: pictures(17) })),
      }));
      const saved = await ed.json<Presentation>(`/presentations/${p.id}`, {
        method: 'PUT',
        json: { ...p, sections },
      });
      expect(slidesOf(saved)[0]!.prerender).toEqual(want);
      if (on === 'off') return;
      // Under a key, so that a computer makes its picture.
      const { keys } = await ed.json<{ keys: unknown[] }>(`/presentations/${p.id}/prerenders`);
      expect(keys).toHaveLength(1);
    });
});
