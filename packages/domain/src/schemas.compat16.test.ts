/**
 * 0.16.0 stored fields (spec-imp F3/F4) against 0.15.0's schema (`schemas.prev15.test-util.ts`): (a) the current
 * schema keeps each new field; (b) a row without it parses unchanged; (c) a malformed value is dropped, not a
 * failure; (d) 0.15.0 strips it (object fields) or refuses the item cleanly (the header kind); (e) what 0.15.0
 * saves back parses here.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOKS } from './defaults.ts';
import { validatePlan, validatePlanWith } from './goLive.ts';
import { Look, Plan, PlanItem, Section, Slide } from './schemas.ts';
import * as prev from './schemas.prev15.test-util.ts';

const header = {
  id: 'h1',
  kind: 'header',
  title: 'Worship',
  color: { r: 200, g: 40, b: 40, a: 1 },
  note: 'band',
};
const pres = { id: 'p1', kind: 'presentation', presentationId: 'P' };
const media = { id: 'm1', kind: 'media', mediaId: 'M' };

describe('0.16.0 plan header item', () => {
  it('(a) the current schema keeps a header', () => {
    expect(PlanItem.parse(header)).toEqual(header);
    expect(PlanItem.parse({ id: 'h2', kind: 'header', title: '' })).toEqual({
      id: 'h2',
      kind: 'header',
      title: '',
    });
  });
  it('(c) a malformed colour is dropped; an over-long title refused', () => {
    const r = PlanItem.parse({ ...header, color: 'red' });
    expect(r).toEqual({ id: 'h1', kind: 'header', title: 'Worship', note: 'band' });
    expect(PlanItem.safeParse({ ...header, title: 'x'.repeat(201) }).success).toBe(false);
    expect(PlanItem.safeParse({ ...header, note: 'x'.repeat(501) }).success).toBe(false);
  });
  it('(d) 0.15.0 refuses a header item without a throw and its validatePlan skips only that item', () => {
    expect(prev.PlanItem.safeParse(header).success).toBe(false);
    const raw = { id: 'pl', name: 'Sunday', items: [header, pres, header, media] };
    const { plan, problems } = validatePlanWith(prev, raw);
    expect(plan.items.map((i) => i.id)).toEqual(['p1', 'm1']);
    expect(problems.map((p) => p.reason)).toEqual([
      expect.stringMatching(/^plan item 1 is invalid .*; skipped$/),
      expect.stringMatching(/^plan item 3 is invalid .*; skipped$/),
    ]);
    // (e) what 0.15.0 saves back parses here.
    expect(Plan.safeParse(plan).success).toBe(true);
  });
  it('the current validatePlan keeps headers', () => {
    const raw = { id: 'pl', name: 'Sunday', items: [header, pres] };
    expect(validatePlan(raw).plan.items).toHaveLength(2);
    expect(validatePlan(raw).problems).toEqual([]);
  });
});

describe('0.16.0 showMedia (items) and itemMedia (looks)', () => {
  it('kept by the current schema, stripped by 0.15.0, malformed dropped', () => {
    for (const it of [
      { ...pres, showMedia: true },
      { ...media, showMedia: true },
    ]) {
      expect(PlanItem.parse(it)).toEqual(it);
      const old = prev.PlanItem.parse(it);
      expect(old).not.toHaveProperty('showMedia');
      expect(PlanItem.parse(old)).toEqual(old);
      expect(
        (PlanItem.parse({ ...it, showMedia: 'yes' }) as { showMedia?: boolean }).showMedia,
      ).toBeUndefined();
    }
    expect(PlanItem.parse(pres)).toEqual(pres);
  });
  it('Look.layers.media.itemMedia', () => {
    const base = DEFAULT_LOOKS[0]!;
    const look = { ...base, layers: { ...base.layers, media: { visible: false, itemMedia: true } } };
    expect(Look.parse(look).layers.media).toEqual({ visible: false, itemMedia: true });
    const old = prev.Look.parse(look);
    expect(old.layers.media).toEqual({ visible: false });
    expect(Look.parse(old).layers.media).toEqual({ visible: false });
    const bad = { ...base, layers: { ...base.layers, media: { visible: false, itemMedia: 3 } } };
    expect(Look.parse(bad).layers.media).toEqual({ visible: false });
  });
});

describe('0.16.0 Section.color/hotKey and Slide.label/hotKey', () => {
  const sec = {
    id: 's',
    label: 'Verse 1',
    short: 'V1',
    slides: [],
    color: { r: 1, g: 2, b: 3, a: 1 },
    hotKey: 'A',
  };
  const slide = { id: 'sl', objects: [], label: 'Intro', hotKey: 'Ctrl+Digit3' };
  it('(a) kept', () => {
    expect(Section.parse(sec)).toEqual(sec);
    expect(Slide.parse(slide)).toEqual(slide);
  });
  it('(b) rows without them unchanged', () => {
    const { color: _c, hotKey: _h, ...plainSec } = sec;
    expect(Section.parse(plainSec)).toEqual(plainSec);
    expect(Slide.parse({ id: 'sl', objects: [] })).toEqual({ id: 'sl', objects: [] });
  });
  it('(c) malformed hot keys and colours dropped, not failures', () => {
    const bad = Section.parse({ ...sec, color: 'blue', hotKey: 'Meta+@@' });
    expect(bad.color).toBeUndefined();
    expect(bad.hotKey).toBeUndefined();
    expect(bad.label).toBe('Verse 1');
    expect(Slide.parse({ ...slide, hotKey: 'x'.repeat(40) }).hotKey).toBeUndefined();
    expect(Slide.safeParse({ ...slide, label: 'x'.repeat(201) }).success).toBe(false);
  });
  it('(d) 0.15.0 strips them; (e) its save parses here', () => {
    const os = prev.Section.parse(sec);
    expect(os).not.toHaveProperty('color');
    expect(os).not.toHaveProperty('hotKey');
    expect(Section.parse(os)).toEqual(os);
    const ol = prev.Slide.parse(slide);
    expect(ol).not.toHaveProperty('label');
    expect(ol).not.toHaveProperty('hotKey');
    expect(Slide.parse(ol)).toEqual(ol);
  });
});
