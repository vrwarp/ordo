import { describe, expect, it } from 'vitest';
import type { ImageObject, ShapeObject, Slide, SlideObject, TextObject } from '@ordo/domain';
import { importDigest } from '../src/pptx/digest.ts';
import { unedited } from '../src/pptx/reimport.ts';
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
    // The operator's slide was edited (its digest 'old' matches nothing): it stays edited, so a later Re-import
    // keeps it, and the operator's edits, rather than regenerating it from the deck.
    expect(r.slide.pptx!.digest).toBe('old');
    expect(unedited(r.slide)).toBe(false);
  });

  it('an unedited slide stays unedited: its digest becomes that of the spliced objects', () => {
    const before = cur();
    before.pptx = { ...before.pptx!, digest: importDigest(before.objects) };
    expect(unedited(before)).toBe(true);
    const r = spliceUnpicture(before, fresh(), put, 'pic', opts);
    if ('refused' in r) throw new Error(r.refused);
    expect(r.slide.pptx!.digest).toBe(importDigest(r.slide.objects));
    expect(unedited(r.slide)).toBe(true);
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

describe('deepen (correctness): placement, ids and geometry files', () => {
  it('OQ5: a flipped or cropped picture counts as turned or resized: the shapes come back as imported, and it says so', () => {
    for (const extra of [{ flipH: true }, { flipV: true }, { crop: { l: 0.1, t: 0, r: 0, b: 0 } }]) {
      const pic = { ...picture({ x: 160, y: 90, w: 300, h: 50, rotation: 0 }), ...extra };
      const r = spliceUnpicture(cur(pic), fresh(), put, 'pic', opts);
      if ('refused' in r) throw new Error(r.refused);
      expect(r.placed, JSON.stringify(extra)).toBe('imported');
      expect(r.slide.objects.slice(1).map((o) => [o.box.x, o.box.y])).toEqual([
        [100, 100],
        [350, 100],
      ]);
    }
    // An all-zero crop is no crop: the move is followed.
    const zero = {
      ...picture({ x: 160, y: 90, w: 300, h: 50, rotation: 0 }),
      crop: { l: 0, t: 0, r: 0, b: 0 },
    };
    const r = spliceUnpicture(cur(zero), fresh(), put, 'pic', opts);
    expect('refused' in r ? r.refused : r.placed).toBe('moved');
  });

  it('a moved picture: a turned shape of the run keeps its own turn, and only its place moves', () => {
    const f = fresh();
    f.objects[1] = { ...f.objects[1]!, box: { ...f.objects[1]!.box, rotation: 30 } };
    const moved = picture({ x: 100.6, y: 40, w: 300.4, h: 50.9, rotation: 0 });
    const r = spliceUnpicture(cur(moved), f, put, 'pic', opts);
    if ('refused' in r) throw new Error(r.refused);
    expect(r.placed).toBe('moved');
    expect(r.slide.objects[2]!.box).toEqual({ x: 350.6, y: 40, w: 50, h: 50, rotation: 30 });
  });

  it('a new id that is itself in use (by the slide, by a later shape of the run, or by the picture) is not taken', () => {
    const clash = shape('n1', 1500, { origin: { src: 'ordo', role: 'shape' } });
    const made = ['title', 'n2', 'pic', 'n1', 'fresh-1'];
    const r = spliceUnpicture(cur(picture(), [clash]), fresh(), put, 'pic', {
      ...opts,
      newId: () => made.shift()!,
    });
    if ('refused' in r) throw new Error(r.refused);
    const ids = r.slide.objects.map((o) => o.id);
    expect(ids).toEqual(['title', 'fresh-1', 'n2', 'n1']);
    // The slide's own object is untouched.
    expect(r.slide.objects[3]).toEqual(clash);
  });

  it('every id of the run that collides is made new, and none ends equal to another', () => {
    const f = fresh();
    f.objects.push(shape('n3', 600));
    const p3 = { ...put, ids: ['n1', 'n2', 'n3'], shapes: 3 };
    const taken = ['n1', 'n2', 'n3'].map((id, i) =>
      shape(id, 1200 + i * 10, { origin: { src: 'ordo', role: 'shape' } }),
    );
    let k = 0;
    const r = spliceUnpicture(cur(picture(), taken), f, p3, 'pic', { ...opts, newId: () => `z${k++ % 2}` });
    // A maker that runs out of new ids: refused rather than a slide with two objects of one id.
    expect(r).toEqual({ refused: 'changed' });
    let j = 0;
    const ok = spliceUnpicture(cur(picture(), taken), f, p3, 'pic', { ...opts, newId: () => `y${j++}` });
    if ('refused' in ok) throw new Error(ok.refused);
    const ids = ok.slide.objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(1, 4)).toEqual(['y0', 'y1', 'y2']);
  });

  it('a geometry file that cannot be read counts the paths stored beside it (what the screens then draw)', () => {
    const d = `M 0 0 ${'L 1 1 '.repeat(4_000)}Z`;
    const heavy = (id: string) =>
      shape(id, 0, { geom: { paths: Array.from({ length: 8 }, () => ({ d, w: 10, h: 10 })) } });
    const near = [heavy('h1'), heavy('h2')]; // 64,016 points
    const g = fresh();
    (g.objects[1] as ShapeObject).geom = {
      ref: 'c'.repeat(64),
      paths: [{ d: `M 0 0 ${'L 2 2 '.repeat(1_600)}`, w: 10, h: 10 }],
    };
    // Unread (missing, too large, not a geometry): its inline paths count.
    expect(
      spliceUnpicture(cur(picture(), near), g, put, 'pic', { ...opts, geomPoints: () => undefined }),
    ).toEqual({ refused: 'points' });
    // Read: the file's points count, not the inline ones.
    expect(
      'slide' in spliceUnpicture(cur(picture(), near), g, put, 'pic', { ...opts, geomPoints: () => 5 }),
    ).toBe(true);
    // An image's mask in a file is counted too.
    const masked = { ...picture(), id: 'pm', mask: { ref: 'd'.repeat(64) } } as ImageObject;
    expect(
      spliceUnpicture(cur(picture(), [...near, masked]), fresh(), put, 'pic', {
        ...opts,
        geomPoints: (ref) => (ref === 'd'.repeat(64) ? 2_000 : undefined),
      }),
    ).toEqual({ refused: 'points' });
  });

  it('stops reading geometry files once the slide is past 65,536 points: the files read are bounded by the budget', () => {
    // 150 objects of the slide, each its own geometry file (up to 2.6 MB, about 26 ms to read and count at the bound):
    // the first two pass the budget, and no further file is read.
    const many = Array.from({ length: 150 }, (_, i) =>
      shape(`g${i}`, i, { geom: { ref: i.toString(16).padStart(64, '0'), paths: [] } }),
    );
    const read: string[] = [];
    const r = spliceUnpicture(cur(picture(), many), fresh(), put, 'pic', {
      ...opts,
      geomPoints: (ref) => {
        read.push(ref);
        return 40_000;
      },
    });
    expect(r).toEqual({ refused: 'points' });
    expect(read).toHaveLength(2);
  });
});

describe('the geometry files of a put-back, read bounded by GEOM_FILE_MAX_BYTES', () => {
  it('counts a stored file; a missing, too large or invalid one is unread (undefined), and each file is read once', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { GEOM_FILE_MAX_BYTES } = await import('@ordo/domain');
    const { geomPointsReader } = await import('../src/pptx/unpictureJob.ts');
    const dir = mkdtempSync(join(tmpdir(), 'ordo-geomfile-'));
    const ok = JSON.stringify({
      paths: [
        { d: 'M 0 0 L 1 1 L 2 0 Z', w: 2, h: 1 },
        { d: 'M 0 0 L 5 5', w: 5, h: 5 },
      ],
    });
    writeFileSync(join(dir, 'ok'), ok);
    // Valid JSON, padded past the bound: never parsed.
    writeFileSync(join(dir, 'big'), ok + ' '.repeat(GEOM_FILE_MAX_BYTES));
    writeFileSync(join(dir, 'bad'), '{"paths": 3}');
    writeFileSync(join(dir, 'junk'), '{{{');
    let gets = 0;
    const deps = {
      lib: {
        files: {
          getFile: (ref: string) => {
            gets++;
            return ref === 'gone' ? undefined : { path: ref };
          },
        },
      },
      store: { abs: (p: string) => join(dir, p) },
    };
    const read = geomPointsReader(deps as never);
    const { parsePathData, pathDataPoints } = await import('@ordo/domain');
    const want = ['M 0 0 L 1 1 L 2 0 Z', 'M 0 0 L 5 5'].reduce(
      (a, d) => a + pathDataPoints(parsePathData(d)),
      0,
    );
    expect(want).toBeGreaterThan(0);
    expect(read('ok')).toBe(want);
    expect(read('ok')).toBe(want);
    expect(gets).toBe(1);
    for (const ref of ['big', 'bad', 'junk', 'gone', 'nofile']) expect(read(ref), ref).toBeUndefined();
  });
});

describe('a slide stored as its picture file (B1 file form)', () => {
  it('is refused before any conversion: its stand-in is not the slide, and its file would keep the picture', () => {
    const stored: Slide = {
      ...cur(),
      prerender: { why: ['bytes'], file: { ref: 'e'.repeat(64), bytes: 1_000 }, live: [] },
    };
    expect(unpictureTarget(stored, 'pic', DECK)).toEqual({ refused: 'whole' });
    expect(spliceUnpicture(stored, fresh(), put, 'pic', opts)).toEqual({ refused: 'whole' });
    // An inline record is the slide's own: the splice goes on.
    const inline: Slide = { ...cur(), prerender: { why: ['count'], live: [] } };
    expect('slide' in spliceUnpicture(inline, fresh(), put, 'pic', opts)).toBe(true);
  });
});
