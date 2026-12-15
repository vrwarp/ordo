import { describe, expect, it } from 'vitest';
import type { ImageObject, ShapeObject, Slide, SlideObject, TextObject } from '@ordo/domain';
import { importDigest } from '../src/pptx/digest.ts';
import { spliceUnpicture, unpictureTarget } from '../src/pptx/unpicture.ts';

/**
 * B5 Part A, "Make shapes editable" (Q62, Q91; owner OQ5 defaults): the pure splice of a stored picture of shapes
 * into the put-back objects of a fresh one-slide conversion. Every other object and edit stays; a moved picture's
 * shapes follow the move; after a resize or a turn they come back where they were imported and the result says so;
 * the run stays a picture past 200 objects or 65,536 stored points, or when the fresh conversion has no such run.
 */
const DECK = 'a'.repeat(64);
const shape = (id: string, x: number, extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id,
  type: 'shape',
  box: { x, y: 100, w: 50, h: 50, rotation: 0 },
  shape: 'rect',
  fill: { r: 10, g: 20, b: 30, a: 1 },
  opacity: 1,
  radius: 0,
  origin: { src: 'pptx', role: 'shape', shapeId: 7, group: 1 },
  ...extra,
});
const picture = (box = { x: 100, y: 100, w: 300, h: 50, rotation: 0 }): ImageObject => ({
  id: 'pic',
  type: 'image',
  box,
  mediaId: 'm-raster',
  fit: 'stretch',
  opacity: 1,
  radius: 0,
  locked: true,
  origin: {
    src: 'pptx',
    role: 'raster',
    group: 1,
    raster: { file: DECK, slide: 2, from: 'slide', cv: 3, rv: 1, pts: 600, h: '0123456789abcdef', n: 2 },
  },
});
const title: TextObject = {
  id: 'title',
  type: 'text',
  box: { x: 400, y: 600, w: 800, h: 100, rotation: 0 },
  text: 'Moved by the operator',
  style: {
    fontFamily: 'Calibri',
    fontWeight: 400,
    fontStyle: 'normal',
    fontSizePx: 40,
    color: { r: 0, g: 0, b: 0, a: 1 },
    align: 'left',
    valign: 'top',
    lineHeight: 1.2,
    letterSpacing: 0,
    padding: 0,
    transform: 'none',
  },
  opacity: 1,
  origin: { src: 'pptx', role: 'title' },
};
const cur = (pic = picture(), extra: SlideObject[] = []): Slide => ({
  id: 's1',
  objects: [title, pic, ...extra],
  pptx: { fileId: DECK, index: 2, class: 'native', version: 3, digest: 'old' },
});
const fresh = (): Slide => ({
  id: 'f',
  objects: [
    shape('n1', 100),
    shape('n2', 350),
    shape('other', 900, { origin: { src: 'pptx', role: 'shape' } }),
  ],
  pptx: { fileId: DECK, index: 2, class: 'native', version: 3, digest: 'x' },
});
const put = { ids: ['n1', 'n2'], shapes: 2, rect: { x: 100, y: 100, w: 300, h: 50 } };
const opts = { deck: DECK };

describe('unpictureTarget', () => {
  it('finds a raster picture with provenance from this deck, else gone', () => {
    expect(unpictureTarget(cur(), 'pic', DECK)).toMatchObject({ index: 2 });
    expect(unpictureTarget(cur(), 'title', DECK)).toEqual({ refused: 'gone' });
    expect(unpictureTarget(cur(), 'missing', DECK)).toEqual({ refused: 'gone' });
    expect(unpictureTarget(cur(), 'pic', 'b'.repeat(64))).toEqual({ refused: 'gone' });
    const bare = picture();
    delete bare.origin!.raster;
    expect(unpictureTarget(cur(bare), 'pic', DECK)).toEqual({ refused: 'gone' });
  });
});

describe('spliceUnpicture', () => {
  it("replaces the picture at its place with the run's objects and keeps every other object and edit", () => {
    const r = spliceUnpicture(cur(), fresh(), put, 'pic', opts);
    if ('refused' in r) throw new Error(r.refused);
    expect(r.slide.objects.map((o) => o.id)).toEqual(['title', 'n1', 'n2']);
    expect(r.slide.objects[0]).toEqual(title);
    expect(r.slide.objects.some((o) => o.origin?.role === 'raster')).toBe(false);
    expect(r.slide.objects.slice(1).every((o) => !o.locked)).toBe(true);
    expect(r.placed).toBe('same');
    expect(r.shapes).toBe(2);
    // The digest of the import's objects is the new slide's.
    expect(r.slide.pptx!.digest).toBe(importDigest(r.slide.objects));
  });

  it('a moved picture: its shapes follow the move', () => {
    const moved = picture({ x: 160, y: 90, w: 300, h: 50, rotation: 0 });
    const r = spliceUnpicture(cur(moved), fresh(), put, 'pic', opts);
    if ('refused' in r) throw new Error(r.refused);
    expect(r.placed).toBe('moved');
    expect(r.slide.objects.slice(1).map((o) => [o.box.x, o.box.y])).toEqual([
      [160, 90],
      [410, 90],
    ]);
  });

  it('a resized or turned picture: the shapes come back where they were imported, and the result says so', () => {
    for (const box of [
      { x: 100, y: 100, w: 600, h: 100, rotation: 0 },
      { x: 100, y: 100, w: 300, h: 50, rotation: 15 },
    ]) {
      const r = spliceUnpicture(cur(picture(box)), fresh(), put, 'pic', opts);
      if ('refused' in r) throw new Error(r.refused);
      expect(r.placed).toBe('imported');
      expect(r.slide.objects.slice(1).map((o) => o.box.x)).toEqual([100, 350]);
    }
  });

  it('re-ids an object whose id the slide already uses, and its group numbers do not join another group', () => {
    const clash = shape('n1', 1500, { origin: { src: 'pptx', role: 'shape', group: 1 } });
    const r = spliceUnpicture(cur(picture(), [clash]), fresh(), put, 'pic', opts);
    if ('refused' in r) throw new Error(r.refused);
    const ids = r.slide.objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('n2');
    const back = r.slide.objects.slice(1, 3);
    expect(back.every((o) => o.origin?.group !== 1)).toBe(true);
    expect(back[0]!.origin?.group).toBe(back[1]!.origin?.group);
  });

  it('Q91: a run over the converter limits, a fresh conversion without the run, a missing object', () => {
    expect(spliceUnpicture(cur(), fresh(), { refused: 'limit' }, 'pic', opts)).toEqual({ refused: 'limit' });
    expect(spliceUnpicture(cur(), fresh(), undefined, 'pic', opts)).toEqual({ refused: 'changed' });
    expect(spliceUnpicture(cur(), fresh(), { ...put, ids: ['n1', 'zz'] }, 'pic', opts)).toEqual({
      refused: 'changed',
    });
    expect(spliceUnpicture(cur(), fresh(), put, 'title', opts)).toEqual({ refused: 'gone' });
  });

  it('OQ5: the run stays a picture when the slide would pass 200 objects', () => {
    const many = Array.from({ length: 198 }, (_, i) =>
      shape(`k${i}`, 0, { origin: { src: 'ordo', role: 'shape' } }),
    );
    const r = spliceUnpicture(cur(picture(), many), fresh(), put, 'pic', opts);
    expect(r).toEqual({ refused: 'objects' });
  });

  it('OQ5: the run stays a picture when the slide would pass 65,536 stored points (inline and in files)', () => {
    const d = `M 0 0 ${'L 1 1 '.repeat(4_000)}Z`;
    const heavy = (id: string) =>
      shape(id, 0, { geom: { paths: Array.from({ length: 8 }, () => ({ d, w: 10, h: 10 })) } });
    const near = [heavy('h1'), heavy('h2')]; // 2 x 8 x 4,001 = 64,016 points
    const f = fresh();
    (f.objects[0] as ShapeObject).geom = { paths: [{ d: `M 0 0 ${'L 2 2 '.repeat(1_600)}`, w: 10, h: 10 }] };
    expect(spliceUnpicture(cur(picture(), near), f, put, 'pic', opts)).toEqual({ refused: 'points' });
    // A geometry file counts as its reader says.
    const g = fresh();
    (g.objects[1] as ShapeObject).geom = { ref: 'c'.repeat(64) };
    expect(
      spliceUnpicture(cur(picture(), near), g, put, 'pic', { ...opts, geomPoints: () => 2_000 }),
    ).toEqual({ refused: 'points' });
    expect(
      'slide' in spliceUnpicture(cur(picture(), near), g, put, 'pic', { ...opts, geomPoints: () => 10 }),
    ).toBe(true);
  });

  it('applies the pre-render record when the hub keeps heavy slides whole', () => {
    const r = spliceUnpicture(cur(), fresh(), put, 'pic', { ...opts, record: {} });
    if ('refused' in r) throw new Error(r.refused);
    // A light slide carries no record: planRecord removes or leaves none.
    expect(r.slide.prerender).toBeUndefined();
  });
});

describe('the request (route body): one slide, nothing else asked, and the switch', () => {
  it('refuses with code off while RASTER_EDIT_ON is false (injected), and accepts one slide when on', async () => {
    const { unpictureRefusal } = await import('../src/pptx/unpicture.ts');
    const body = { slideIds: ['s1'], unpicture: 'pic' };
    expect(unpictureRefusal(body, false)).toMatchObject({ code: 'off' });
    expect(unpictureRefusal(body, true)).toBeUndefined();
    expect(unpictureRefusal({ slideIds: ['a', 'b'], unpicture: 'pic' }, true)).toMatchObject({
      code: 'bad_request',
    });
    expect(unpictureRefusal({ unpicture: 'pic' }, true)).toMatchObject({ code: 'bad_request' });
    for (const extra of [{ reset: ['s1'] }, { keep: ['s1'] }, { rasters: 'off' as const }])
      expect(unpictureRefusal({ ...body, ...extra }, true)).toMatchObject({ code: 'bad_request' });
    // A request without it is not this one's to refuse, whatever the switch.
    expect(unpictureRefusal({ slideIds: ['s1'] }, false)).toBeUndefined();
  });
});

describe('the record options of a put-back (B2 x B5)', () => {
  it("follow the build's moving answer, as a re-import's do: anchors lifted only when the build lifted them", async () => {
    const { unpictureRecord } = await import('../src/pptx/unpictureJob.ts');
    const motion = () => undefined;
    const base = { keepsWhole: true, clipIds: new Set<string>() };
    expect(unpictureRecord('slides', motion, { ...base, keepsAnchored: true })?.anchored).toBe(true);
    expect(unpictureRecord('slides', motion, { ...base, keepsAnchored: false })?.anchored).toBe(false);
    expect(unpictureRecord('slides', motion, base)?.anchored).toBe(false);
    // A hub that keeps no slide whole writes no record.
    expect(
      unpictureRecord('slides', motion, { ...base, keepsWhole: false, keepsAnchored: true }),
    ).toBeUndefined();
  });
});
