import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type FaceLike,
  type FontFile,
  FontResolver,
  limitOutlines,
  OUTLINE_BYTES,
  useOutlineReader,
} from './fonts.ts';
import type { FaceRequest } from './types.ts';

/*
 * C3 X2b: the resolver's glyph outlines (`FontResolver.outlines`, `outlinesSettled`, `outlineFor`): a loaded face's
 * bytes read again through the host only once a warped object asks, bounded per face and in all (LRU), looked up
 * synchronously for the first face of a font string that covers a code point with an exact weight and style.
 */
const SANS = readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf');
const BOLD = readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf');
const MONO = readFileSync('/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf');

function host(files: Record<string, Uint8Array | string>, opts: { pad?: number } = {}) {
  const reads: string[] = [];
  return {
    reads,
    host: {
      set: { add: () => undefined, delete: () => undefined },
      async data(f: FontFile): Promise<ArrayBuffer | string> {
        reads.push(f.hash);
        const b = files[f.hash];
        if (b === undefined) throw new Error('missing');
        if (typeof b === 'string') return b;
        const out = new Uint8Array(b.length + (opts.pad ?? 0));
        out.set(b);
        return out.buffer;
      },
      face: (): FaceLike => ({ load: () => Promise.resolve() }),
    },
  };
}
const file = (family: string, hash: string, weight = 400, extra: Partial<FontFile> = {}): FontFile => ({
  family,
  weight,
  style: 'normal',
  hash,
  ...extra,
});
const req = (family: string, over: Partial<FaceRequest> = {}): FaceRequest => ({
  family,
  fallbacks: [],
  weight: 400,
  italic: false,
  smallCaps: false,
  sizePx: 100,
  script: '',
  ...over,
});
const H = 'H'.codePointAt(0)!;

describe('the resolver’s glyph outlines (C3 X2b)', () => {
  // As the warp painter's glue installs it where the painter is loaded (deepen 1, H; fonts.outlineReader.test.ts).
  beforeAll(() => useOutlineReader(() => import('./sfnt/glyf.ts')));

  it('reads nothing until asked; then answers synchronously for an exact face, and is settled', async () => {
    const h = host({ sans: SANS, bold: BOLD });
    const r = new FontResolver(h.host);
    await r.sync([file('Golden', 'sans'), file('Golden', 'bold', 700)]);
    const reads = h.reads.length;
    const font = r.font(req('Golden'));
    expect(r.outlineFor(font, H)).toBeUndefined();
    expect(r.outlinesSettled(font)).toBe(false);
    expect(h.reads.length).toBe(reads);
    await r.outlines(font);
    expect(r.outlinesSettled(font)).toBe(true);
    const hit = r.outlineFor(font, H)!;
    expect(hit.face.upm).toBe(2048);
    expect(hit.face.outline(hit.gid)!.contours).toHaveLength(1);
    // The bold request finds the bold face (its own file), never the regular one drawn bold.
    const bold = r.font(req('Golden', { weight: 700 }));
    await r.outlines(bold);
    expect(r.outlineFor(bold, H)!.face).not.toBe(hit.face);
  });

  // Judge-40 check gochk-1: a draw made before the outlines were read (an affine run's outline stroked as 0.16.0 did)
  // is kept by the editor's raster cache unless something it keys on changes: the resolver counts settled reads and
  // tells its listeners, without a new `generation` (layouts stay valid).
  it('counts the outline reads that settle and tells its listeners, the generation kept', async () => {
    const h = host({ sans: SANS });
    const r = new FontResolver(h.host);
    await r.sync([file('Golden', 'sans')]);
    const font = r.font(req('Golden'));
    const gen = r.generation;
    const before = r.outlineReads;
    const scoped = r.scoped('deck');
    let told = 0;
    const off = r.onOutlinesRead(() => told++);
    await r.outlines(font);
    expect(r.outlineReads).toBeGreaterThan(before);
    expect(scoped.outlineReads).toBe(r.outlineReads);
    expect(told).toBe(1);
    expect(r.generation).toBe(gen);
    // Asked again once read: nothing more settles.
    const after = r.outlineReads;
    await r.outlines(font);
    expect(r.outlineReads).toBe(after);
    expect(told).toBe(1);
    off();
  });

  it('counts a read that finds no outlines (settled as unreadable) too', async () => {
    const h = host({ sans: SANS, junk: new Uint8Array([1, 2, 3, 4]) });
    const r = new FontResolver(h.host);
    await r.sync([file('Golden', 'sans'), file('Junk', 'junk')]);
    const before = r.outlineReads;
    await r.outlines(r.font(req('Junk')));
    expect(r.outlineReads).toBe(before + 1);
  });

  it('no exact weight or style (synthetic bold, oblique) or small caps: none', async () => {
    const h = host({ sans: SANS });
    const r = new FontResolver(h.host);
    await r.sync([file('Golden', 'sans')]);
    for (const over of [{ weight: 700 }, { italic: true }, { smallCaps: true }]) {
      const font = r.font(req('Golden', over));
      await r.outlines(font);
      expect(r.outlineFor(font, H), JSON.stringify(over)).toBeUndefined();
    }
  });

  it("a code point the family's face lacks falls to the next loaded family; past them (system faces) none", async () => {
    const h = host({ sans: SANS, mono: MONO });
    const r = new FontResolver(h.host);
    await r.sync([file('Golden', 'sans', 400, { unicodeRange: 'U+0000-0040' }), file('Mono', 'mono')]);
    const font = r.font(req('Golden', { fallbacks: ['Mono'] }));
    await r.outlines(font);
    // 'H' (U+48) is outside Golden's unicode-range: Mono draws it.
    expect(r.outlineFor(font, H)!.face.advance(r.outlineFor(font, H)!.gid)).toBe(1229);
    expect(r.outlineFor(font, '0'.codePointAt(0)!)!.face.upm).toBe(2048);
    // A code point neither face has: the next family is the legacy tail (system faces): none.
    expect(r.outlineFor(font, 0x4e00)).toBeUndefined();
  });

  it('a host with less memory keeps fewer', async () => {
    limitOutlines({ face: 2 * 2 ** 20, total: 4 * 2 ** 20 });
    try {
      const files: Record<string, Uint8Array> = { big: SANS };
      for (let i = 0; i < 4; i++) files[`f${i}`] = SANS;
      const r = new FontResolver(host(files, { pad: 900 * 1024 }).host);
      const list = [0, 1, 2, 3].map((i) => file(`F${i}`, `f${i}`));
      await r.sync(list);
      for (const f of list) await r.outlines(r.font(req(f.family)));
      expect(r.outlineBytes()).toBeGreaterThan(0);
      expect(r.outlineBytes()).toBeLessThanOrEqual(4 * 2 ** 20);
      const q = new FontResolver(host(files, { pad: 2 * 2 ** 20 }).host);
      await q.sync([file('Big', 'big')]);
      await q.outlines(q.font(req('Big')));
      expect(q.outlineBytes()).toBe(0);
    } finally {
      limitOutlines(undefined);
    }
  });

  it('bounds: a face past 16 MB is not kept; the faces kept stay within 48 MB, the oldest let go', async () => {
    expect(OUTLINE_BYTES).toEqual({ face: 16 * 2 ** 20, total: 48 * 2 ** 20 });
    const big = host({ sans: SANS }, { pad: 16 * 2 ** 20 });
    const r = new FontResolver(big.host);
    await r.sync([file('Golden', 'sans')]);
    const font = r.font(req('Golden'));
    await r.outlines(font);
    expect(r.outlinesSettled(font)).toBe(true);
    expect(r.outlineFor(font, H)).toBeUndefined();

    const files: Record<string, Uint8Array> = {};
    const list: FontFile[] = [];
    for (let i = 0; i < 4; i++) {
      files[`f${i}`] = SANS;
      list.push(file(`F${i}`, `f${i}`));
    }
    const h = host(files, { pad: 15 * 2 ** 20 });
    const q = new FontResolver(h.host);
    await q.sync(list);
    const fonts = [0, 1, 2, 3].map((i) => q.font(req(`F${i}`)));
    for (const f of fonts) await q.outlines(f);
    expect(q.outlineBytes()).toBeLessThanOrEqual(48 * 2 ** 20);
    // The first face was let go: unsettled again (a later ask reads it again).
    expect(q.outlinesSettled(fonts[0]!)).toBe(false);
    expect(q.outlineFor(fonts[3]!, H)).toBeDefined();
  });

  it('a face served by URL, a file that fails, or bytes that are no TrueType: settled, none, never throws', async () => {
    const h = host({ url: 'https://example.invalid/f.ttf', junk: new Uint8Array(64) });
    const r = new FontResolver(h.host);
    await r.sync([file('U', 'url'), file('J', 'junk')]);
    for (const fam of ['U', 'J']) {
      const font = r.font(req(fam));
      await r.outlines(font);
      expect(r.outlinesSettled(font)).toBe(true);
      expect(r.outlineFor(font, H)).toBeUndefined();
    }
    expect(r.outlineFor('garbage', H)).toBeUndefined();
    await expect(r.outlines('garbage')).resolves.toBeUndefined();
  });

  it("a presentation's scoped view answers for its embedded face", async () => {
    const h = host({ emb: SANS });
    const r = new FontResolver(h.host);
    await r.sync([file('Deckface', 'emb', 400, { scope: 'p1' })]);
    const env = r.scoped('p1');
    const font = env.font(req('Deckface'));
    await env.outlines!(font);
    expect(env.outlineFor!(font, H)).toBeDefined();
  });

  it('stale-1: counts the asks made before a font’s outlines were read, and lets the bake await every read in flight', async () => {
    const h = host({ sans: SANS, mono: MONO });
    const r = new FontResolver(h.host);
    await r.sync([file('Golden', 'sans'), file('Mono', 'mono')]);
    const font = r.font(req('Golden'));
    const mono = r.font(req('Mono'));
    expect(r.outlineAsks).toBe(0);
    await r.outlinesRead();
    // Fire and forget, as the warp painter asks: each ask of an unsettled font is counted.
    void r.outlines(font);
    void r.outlines(font);
    void r.outlines(mono);
    expect(r.outlineAsks).toBe(3);
    expect(r.outlinesSettled(font) && r.outlinesSettled(mono)).toBe(false);
    await r.outlinesRead();
    expect(r.outlinesSettled(font) && r.outlinesSettled(mono)).toBe(true);
    // Settled: an ask changes nothing.
    await r.outlines(font);
    expect(r.outlineAsks).toBe(3);
    // A scoped view counts on its resolver.
    void r.scoped('deck').outlines?.(r.font(req('Golden', { weight: 700 })));
    expect(r.outlineAsks).toBe(3);
  });
});
