/**
 * C4 (track B): the browser's embedded-face step (`browserEmbeddedFaces`), with an injected decode. The hub's rules
 * (`apps/hub/src/pptx/embeddedFonts.ts`): refs in the deck's order, at most `EMBEDDED_FONT_LIMITS.parts`, a part not in
 * the zip or past the spill budget skipped ('size'), a part over `EOT_LIMITS.inBytes` refused 'size' unread, refusals
 * recorded, a passing failure (decode rejects, the decoded bound, the time budget) abandons the whole step.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildDeck } from '@ordo/pptx-scene/test-util.ts';
import { EOT_LIMITS, type EotTaskOutput } from './fonts/eot.ts';
import { embeddedFaceKey, sameEmbeddedFaces } from './fonts/keys.ts';
import { EMBEDDED_FONT_LIMITS } from './fonts/limits.ts';
import { browserEmbeddedFaces, EmbeddedFontsAbandoned, type FaceDecode } from './pptx-embedded.ts';
import { sha256Hex } from './sha256.ts';
import { BoundedZip, zipSource } from './zip-bounded.ts';

const FONT_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';
const enc = new TextEncoder();
const dec = new TextDecoder();
const SLOTS = ['regular', 'bold', 'italic', 'boldItalic'] as const;

/** A deck listing `n` faces (typeface `F<i>`, one slot each in turn), each part `bytes(i)`. */
function deckParts(n: number, bytes: (i: number) => Uint8Array, omit = new Set<number>()) {
  const parts = buildDeck({ slides: [{ shapes: '' }] });
  let list = '';
  let rels = '';
  for (let i = 0; i < n; i++) {
    const slot = SLOTS[i % 4]!;
    list += `<p:embeddedFont><p:font typeface="F${i}"/><p:${slot} r:id="rIdF${i}"/></p:embeddedFont>`;
    rels += `<Relationship Id="rIdF${i}" Type="${FONT_REL}" Target="fonts/font${i}.fntdata"/>`;
    if (!omit.has(i)) parts.set(`ppt/fonts/font${i}.fntdata`, bytes(i));
  }
  const edit = (k: string, f: (s: string) => string) => parts.set(k, enc.encode(f(dec.decode(parts.get(k)))));
  edit('ppt/presentation.xml', (x) =>
    x.replace(/(<p:sldSz)/, `<p:embeddedFontLst>${list}</p:embeddedFontLst>$1`),
  );
  edit('ppt/_rels/presentation.xml.rels', (x) => x.replace('</Relationships>', `${rels}</Relationships>`));
  return parts;
}

/** The zip and the XML parts with every other part an empty placeholder (as `pptx-client.ts` `readXml`). */
async function open(parts: Map<string, Uint8Array>) {
  const z = new JSZip();
  for (const [k, v] of parts) z.file(k, v);
  const zip = await BoundedZip.open(zipSource(await z.generateAsync({ type: 'uint8array' })));
  const xml = new Map<string, Uint8Array>();
  for (const [k, v] of parts) xml.set(k, /\.(xml|rels)$/i.test(k) ? v : new Uint8Array(0));
  return { zip, xml };
}

/** A decode that "decodes" a part to its own bytes reversed, with fsType 0; calls recorded. */
function fakeDecode(calls: string[] = []): FaceDecode {
  return async (buf, part) => {
    calls.push(part);
    return { ttf: buf.slice().reverse(), fsType: 0, subset: false, from: 'eot', mtx: false } as EotTaskOutput;
  };
}

const keepAll = () => true;

describe('browserEmbeddedFaces', () => {
  it('a deck without refs decodes nothing', async () => {
    const calls: string[] = [];
    const { zip, xml } = await open(buildDeck({ slides: [{ shapes: '' }] }));
    const r = await browserEmbeddedFaces(zip, xml, fakeDecode(calls), { keepTtf: keepAll });
    expect(r).toMatchObject({ faces: [], refused: [] });
    expect(calls).toEqual([]);
  });

  it('decodes each ref in order, one at a time; family from the deck, weight and style from the slot, sha256 of the TTF', async () => {
    const calls: string[] = [];
    let busy = 0;
    let most = 0;
    const decode: FaceDecode = async (buf, part) => {
      busy++;
      most = Math.max(most, busy);
      await new Promise((r) => setTimeout(r, 1));
      busy--;
      return fakeDecode(calls)(buf, part);
    };
    const { zip, xml } = await open(deckParts(4, (i) => new Uint8Array([i, 1, 2, 3])));
    const r = await browserEmbeddedFaces(zip, xml, decode, { keepTtf: keepAll });
    expect(most).toBe(1);
    expect(calls).toEqual([0, 1, 2, 3].map((i) => `ppt/fonts/font${i}.fntdata`));
    expect(r.faces.map(({ ttf: _t, ...f }) => f)).toEqual([
      {
        family: 'F0',
        weight: 400,
        style: 'normal',
        hash: sha256Hex(new Uint8Array([3, 2, 1, 0])),
        bytes: 4,
        fsType: 0,
        subset: false,
      },
      {
        family: 'F1',
        weight: 700,
        style: 'normal',
        hash: sha256Hex(new Uint8Array([3, 2, 1, 1])),
        bytes: 4,
        fsType: 0,
        subset: false,
      },
      {
        family: 'F2',
        weight: 400,
        style: 'italic',
        hash: sha256Hex(new Uint8Array([3, 2, 1, 2])),
        bytes: 4,
        fsType: 0,
        subset: false,
      },
      {
        family: 'F3',
        weight: 700,
        style: 'italic',
        hash: sha256Hex(new Uint8Array([3, 2, 1, 3])),
        bytes: 4,
        fsType: 0,
        subset: false,
      },
    ]);
  });

  it('at most EMBEDDED_FONT_LIMITS.parts refs; a part missing from the zip is not a ref (the deck names no part)', async () => {
    const calls: string[] = [];
    const n = EMBEDDED_FONT_LIMITS.parts + 3;
    const { zip, xml } = await open(deckParts(n, (i) => new Uint8Array([i & 0xff, i >> 8])));
    const r = await browserEmbeddedFaces(zip, xml, fakeDecode(calls), { keepTtf: keepAll });
    expect(EMBEDDED_FONT_LIMITS.parts).toBe(64);
    expect(calls).toHaveLength(64);
    expect(r.faces).toHaveLength(64);
    expect(r.faces.at(-1)!.family).toBe('F63');
  });

  it('a part over EOT_LIMITS.inBytes is refused for its size without being read or decoded', async () => {
    const calls: string[] = [];
    const { zip, xml } = await open(deckParts(2, (i) => new Uint8Array(i === 0 ? 8 : 16)));
    const big = new Map(zip.entries);
    big.set('ppt/fonts/font0.fntdata', {
      ...big.get('ppt/fonts/font0.fntdata')!,
      uncompressedSize: EOT_LIMITS.inBytes + 1,
    });
    const fat = Object.assign(Object.create(Object.getPrototypeOf(zip)), zip, { entries: big }) as BoundedZip;
    const r = await browserEmbeddedFaces(fat, xml, fakeDecode(calls), { keepTtf: keepAll });
    expect(calls).toEqual(['ppt/fonts/font1.fntdata']);
    expect(r.refused).toEqual([
      { part: 'ppt/fonts/font0.fntdata', typeface: 'F0', slot: 'regular', code: 'size' },
    ]);
    expect(r.faces.map((f) => f.family)).toEqual(['F1']);
  });

  it('a refusal is recorded with its code and the face skipped', async () => {
    const decode: FaceDecode = async (buf, part) =>
      part.endsWith('font1.fntdata') ? { refused: 'restricted', message: 'no' } : fakeDecode()(buf, part);
    const { zip, xml } = await open(deckParts(3, (i) => new Uint8Array([i])));
    const r = await browserEmbeddedFaces(zip, xml, decode, { keepTtf: keepAll });
    expect(r.refused).toEqual([
      { part: 'ppt/fonts/font1.fntdata', typeface: 'F1', slot: 'bold', code: 'restricted' },
    ]);
    expect(r.faces.map((f) => f.family)).toEqual(['F0', 'F2']);
  });

  it('a passing failure abandons the step: the decode rejects (timeout, no worker)', async () => {
    const { zip, xml } = await open(deckParts(2, (i) => new Uint8Array([i])));
    for (const why of ['timeout', 'no worker']) {
      const decode: FaceDecode = async () => {
        throw new EmbeddedFontsAbandoned(why);
      };
      await expect(browserEmbeddedFaces(zip, xml, decode, { keepTtf: keepAll })).rejects.toThrow(
        EmbeddedFontsAbandoned,
      );
    }
    const crash: FaceDecode = async () => {
      throw new Error('worker crashed');
    };
    await expect(browserEmbeddedFaces(zip, xml, crash, { keepTtf: keepAll })).rejects.toThrow(
      EmbeddedFontsAbandoned,
    );
  });

  it('a passing failure abandons the step: the decoded bound (a smaller one injected)', async () => {
    const { zip, xml } = await open(deckParts(3, () => new Uint8Array(10)));
    await expect(
      browserEmbeddedFaces(zip, xml, fakeDecode(), { keepTtf: keepAll, decodedBytes: 25 }),
    ).rejects.toThrow(/decoded fonts are at their limit/);
    const ok = await browserEmbeddedFaces(zip, xml, fakeDecode(), { keepTtf: keepAll, decodedBytes: 30 });
    expect(ok.faces).toHaveLength(3);
    expect(EMBEDDED_FONT_LIMITS.decodedBytes).toBe(256 * 1024 * 1024);
  });

  it('a passing failure abandons the step: the time budget, also during a decode that never answers', async () => {
    const { zip, xml } = await open(deckParts(2, (i) => new Uint8Array([i])));
    const never: FaceDecode = () => new Promise(() => {});
    const t0 = performance.now();
    await expect(browserEmbeddedFaces(zip, xml, never, { keepTtf: keepAll, budgetMs: 50 })).rejects.toThrow(
      /budget/,
    );
    expect(performance.now() - t0).toBeLessThan(5_000);
    let t = 0;
    const slow: FaceDecode = async (buf, part) => {
      t += 30;
      return fakeDecode()(buf, part);
    };
    // Each decode takes 30 (injected clock): the third starts at 60, past a budget of 50.
    const three = await open(deckParts(3, (i) => new Uint8Array([i])));
    await expect(
      browserEmbeddedFaces(three.zip, three.xml, slow, { keepTtf: keepAll, budgetMs: 50, now: () => t }),
    ).rejects.toThrow(EmbeddedFontsAbandoned);
    expect(t).toBe(60);
  });

  it('a signal stops the step', async () => {
    const { zip, xml } = await open(deckParts(2, (i) => new Uint8Array([i])));
    const ac = new AbortController();
    ac.abort();
    await expect(
      browserEmbeddedFaces(zip, xml, fakeDecode(), { keepTtf: keepAll, signal: ac.signal }),
    ).rejects.toThrow();
  });

  it('keeps the TTF only for the families keepTtf names (case as the deck spells it)', async () => {
    const { zip, xml } = await open(deckParts(3, (i) => new Uint8Array([i])));
    const r = await browserEmbeddedFaces(zip, xml, fakeDecode(), { keepTtf: (f) => f === 'F1' });
    expect(r.faces.map((f) => f.ttf !== undefined)).toEqual([false, true, false]);
  });
});

describe('embedded face keys', () => {
  const f = {
    family: 'A',
    weight: 400,
    style: 'normal' as const,
    hash: 'a'.repeat(64),
    fsType: 0,
    subset: false,
  };
  it('one key per face, every field in it', () => {
    const k = embeddedFaceKey(f);
    for (const g of [
      { ...f, family: 'B' },
      { ...f, weight: 700 },
      { ...f, style: 'italic' as const },
      { ...f, hash: 'b'.repeat(64) },
      { ...f, fsType: 8 },
      { ...f, subset: true },
    ])
      expect(embeddedFaceKey(g)).not.toBe(k);
    expect(embeddedFaceKey({ ...f, bytes: 9 } as typeof f)).toBe(k);
  });
  it('the same faces in any order; a missing, extra or repeated one differs', () => {
    const a = embeddedFaceKey(f);
    const b = embeddedFaceKey({ ...f, weight: 700 });
    expect(sameEmbeddedFaces([a, b], [b, a])).toBe(true);
    expect(sameEmbeddedFaces([], [])).toBe(true);
    expect(sameEmbeddedFaces([a], [a, b])).toBe(false);
    expect(sameEmbeddedFaces([a, a], [a, b])).toBe(false);
    expect(sameEmbeddedFaces([a, b], [a])).toBe(false);
  });
});
