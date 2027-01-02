/**
 * A deck's embedded faces load when something draws in that deck, not at sign-in (B3 embedded fonts, deepen round 2,
 * lib/scopedFaces.ts). Counted work: how many face files a drawer reads for a library of many imported decks.
 */
import type { Slide } from '@ordo/domain';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createScopedFaces, facesIn } from '../src/lib/scopedFaces.ts';
import type { ThumbFont, ThumbIn, ThumbOut } from '../src/workers/thumb.worker.ts';

/** 50 imported decks with 4 embedded faces each, and 10 library faces. */
const DECKS = 50;
const PER_DECK = 4;
const LIBRARY = 10;
function library(): ThumbFont[] {
  const out: ThumbFont[] = [];
  for (let i = 0; i < LIBRARY; i++)
    out.push({ family: `Lib ${i}`, weight: 400, style: 'normal', hash: `lib${i}`, url: `/f/lib${i}` });
  for (let d = 0; d < DECKS; d++)
    for (let i = 0; i < PER_DECK; i++)
      out.push({
        family: `Deck face ${i}`,
        weight: 400,
        style: 'normal',
        hash: `d${d}f${i}`,
        url: `/f/d${d}f${i}`,
        scope: `deck-${d}`,
      });
  return out;
}

describe('facesIn / createScopedFaces', () => {
  it('the library faces always; a deck’s only once wanted; a deck wanted again or with no face syncs nothing', () => {
    const all = library();
    expect(facesIn(all, undefined)).toHaveLength(LIBRARY);
    expect(facesIn(all, 'deck-3')).toHaveLength(LIBRARY + PER_DECK);
    expect(facesIn(all, new Set(['deck-3', 'deck-4']))).toHaveLength(LIBRARY + 2 * PER_DECK);
    const synced: number[] = [];
    const s = createScopedFaces<ThumbFont>((l) => synced.push(l.length));
    s.list(all);
    expect(synced).toEqual([LIBRARY]);
    expect(s.want('deck-3')).toBe(true);
    expect(s.want('deck-3')).toBe(false);
    expect(s.want(undefined)).toBe(false);
    expect(s.want('no-such-deck')).toBe(false);
    expect(synced).toEqual([LIBRARY, LIBRARY + PER_DECK]);
    // a new list keeps the decks wanted so far
    s.list(all);
    expect(synced.at(-1)).toBe(LIBRARY + PER_DECK);
    // a deck wanted before its faces were listed is in the next list
    const later = createScopedFaces<ThumbFont>((l) => synced.push(l.length));
    later.want('deck-9');
    later.list(all);
    expect(synced.at(-1)).toBe(LIBRARY + PER_DECK);
  });
});

describe('thumbnail worker: a deck’s faces are read with its first thumbnail (B3 perf)', () => {
  const reads: string[] = [];
  const scope: {
    postMessage: (m: ThumbOut) => void;
    onmessage: ((ev: { data: ThumbIn }) => void) | null;
    fonts: { add(f?: unknown): void; delete(f?: unknown): void };
  } = { postMessage: () => undefined, onmessage: null, fonts: { add() {}, delete() {} } };
  const done = new Map<number, ThumbOut>();
  class FakeFontFace {
    async load() {
      return this;
    }
  }
  class FakeOffscreenCanvas {
    width: number;
    height: number;
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
    }
    getContext() {
      return new Proxy(
        { font: '10px x', letterSpacing: '0px', globalAlpha: 1 } as Record<string | symbol, unknown>,
        {
          get: (t, k) =>
            k === 'measureText' ? (s: string) => ({ width: s.length * 10 }) : k in t ? t[k] : () => undefined,
          set: (t, k, v) => {
            t[k] = v;
            return true;
          },
        },
      );
    }
    async convertToBlob() {
      return {};
    }
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    vi.stubGlobal('self', scope);
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    vi.stubGlobal('FontFace', FakeFontFace);
    vi.stubGlobal('fetch', async (url: string) => {
      reads.push(String(url));
      return { ok: true, blob: async () => new Blob([new Uint8Array(4)]) };
    });
    scope.postMessage = (m) => {
      if (m.t === 'done') done.set(m.id, m);
    };
    await import('../src/workers/thumb.worker.ts');
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  let nextId = 1;
  /** `families`: what the slide's text names (any string of a slide may be a family, lib/fontDemand.ts). */
  async function render(families: string[], fontScope?: string) {
    const id = nextId++;
    const slide = { id: 's1', objects: [], families } as unknown as Slide;
    const job = {
      slide,
      isSong: false,
      images: {},
      width: 64,
      height: 36,
      ...(fontScope ? { fontScope } : {}),
    };
    scope.onmessage!({ data: { t: 'render', id, job } });
    await vi.waitFor(() => expect(done.has(id)).toBe(true));
  }
  const fontReads = () => reads.filter((u) => u.startsWith('/f/'));

  it('the list at sign-in reads nothing; a thumbnail reads the families of its slide, a deck’s own for that deck, once', async () => {
    scope.onmessage!({ data: { t: 'fonts', fonts: library() } });
    await render([]);
    // before: every face of the library, and before that all 210 (every deck's)
    expect(fontReads()).toEqual([]);
    await render(['Lib 3', 'lib 4', 'Deck face 0']);
    expect(fontReads()).toEqual(['/f/lib3', '/f/lib4']);
    const own = ['Deck face 0', 'Deck face 1', 'Deck face 2', 'Deck face 3'];
    await render(own, 'deck-7');
    expect(fontReads().slice(2)).toEqual(['/f/d7f0', '/f/d7f1', '/f/d7f2', '/f/d7f3']);
    await render(own, 'deck-7');
    await render(['Lib 3']);
    expect(fontReads()).toHaveLength(2 + PER_DECK);
  });

  it('a removed font match is out of the worker’s faces before the next thumbnail; an ordinary face stays', async () => {
    const drawn = new Set<unknown>();
    scope.fonts.add = (f) => void drawn.add(f);
    scope.fonts.delete = (f) => void drawn.delete(f);
    const row = { weight: 400, style: 'normal' as const };
    const own = { ...row, family: 'Match Test Own', hash: 'own', url: '/f/own' };
    const match = {
      ...row,
      family: 'Match Test Avenir',
      hash: 'geom',
      url: '/f/geom',
      standIn: true as const,
      substitute: true as const,
    };
    scope.onmessage!({ data: { t: 'fonts', fonts: [own, match] } });
    await render([own.family, match.family]);
    expect(drawn.size).toBe(2);
    scope.onmessage!({ data: { t: 'fonts', fonts: [own] } });
    await render([]);
    expect(drawn.size).toBe(1);
    scope.onmessage!({ data: { t: 'fonts', fonts: [] } });
    await render([]);
    expect(drawn.size).toBe(1);
  });
});
