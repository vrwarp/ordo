import type { Presentation, Slide } from '@ordo/domain';
import { thumbKey } from '@ordo/domain/thumbs.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFill, type FillDeps, wantedThumbs } from '../src/services/thumbFill.ts';
import { keepable, type ThumbKeeper } from '../src/services/thumbs.ts';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import type { ThumbJob } from '../src/workers/thumb.worker.ts';

/** Thumbnails kept for everyone (design/52): their key, when one is looked for, and Booth's making of those that lack. */
const text = (id: string, words: string, fontFamily = 'Open Sans') =>
  ({
    id,
    type: 'text',
    text: words,
    box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
    style: { fontFamily, fallbackFonts: [] },
  }) as never;
const slide = (id: string, words = id): Slide => ({ id, objects: [text('t', words)] });
const deck = (id: string, slides: Slide[], updatedAt = '2027-01-01'): Presentation =>
  ({
    id,
    kind: 'slides',
    title: id,
    updatedAt,
    meta: {},
    arrangements: [],
    sections: [{ id: 'x', slides }],
  }) as never;
const font = (family: string, hash: string, scope?: string) => ({
  family,
  file: { hash },
  ...(scope ? { scope } : {}),
});

describe('the key', () => {
  const base = { slide: slide('a', 'Hello'), isSong: false, images: {}, fonts: [font('Open Sans', 'f1')] };
  const key = thumbKey(base);
  it('follows all that decides the picture', () => {
    expect(thumbKey({ ...base, slide: slide('a', 'Bye') })).not.toBe(key);
    expect(thumbKey({ ...base, bg: 'sky' })).not.toBe(key);
    expect(thumbKey({ ...base, images: { m: 'h' } })).not.toBe(key);
    expect(thumbKey({ ...base, fonts: [font('Open Sans', 'f2')] })).not.toBe(key);
    expect(thumbKey({ ...base, scope: 'd', fonts: [...base.fonts, font('Open Sans', 'own', 'd')] })).not.toBe(
      key,
    );
  });
  it('and nothing else: another font, another deck’s own, the notes, whether it is hidden', () => {
    expect(
      thumbKey({ ...base, fonts: [...base.fonts, font('Lora', 'x'), font('Open Sans', 'y', 'e')] }),
    ).toBe(key);
    expect(thumbKey({ ...base, slide: { ...base.slide, id: 'b', notes: 'Smile', hidden: true } })).toBe(key);
  });
});

describe('what is kept', () => {
  const job: ThumbJob = { slide: slide('a'), isSong: false, images: {}, width: 640, height: 360, of: 'd' };
  it('a deck’s slide as it is; not in a look, larger, of a guest, or of no deck', () => {
    expect(keepable(job)).toBe(true);
    const { of: _o, ...none } = job;
    for (const j of [none, { ...job, look: {} as never }, { ...job, width: 1280 }, { ...job, guest: true }])
      expect(keepable(j as ThumbJob)).toBe(false);
  });
});

describe('the page’s thumbnails', () => {
  class FakeWorker {
    static made: FakeWorker[] = [];
    posted: { t: string; id?: number }[] = [];
    onmessage: ((e: { data: unknown }) => void) | null = null;
    constructor() {
      FakeWorker.made.push(this);
    }
    postMessage(m: { t: string; id?: number }) {
      this.posted.push(m);
    }
    terminate() {}
    answer(id: number, whole: boolean) {
      this.onmessage?.({ data: { t: 'done', id, blob: new Blob(['x']), ...(whole ? { whole } : {}) } });
    }
    renders = () => this.posted.filter((m) => m.t === 'render').map((m) => m.id!);
  }
  beforeEach(() => {
    FakeWorker.made = [];
    vi.resetModules();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('location', { href: 'http://op.test/' });
    URL.createObjectURL = () => 'blob:1';
  });
  afterEach(() => vi.unstubAllGlobals());
  const job: ThumbJob = { slide: slide('a'), isSong: false, images: {}, width: 640, height: 360, of: 'd' };
  async function page(has: boolean) {
    const { thumbs } = await import('../src/services/thumbs.ts');
    const drew: string[] = [];
    const keeper: ThumbKeeper = {
      read: async () => (has ? new Blob(['kept']) : undefined),
      drew: (j) => void drew.push(j.slide.id),
    };
    thumbs.keepWith(async () => keeper);
    return { thumbs, drew };
  }

  it('one that is kept starts no worker and reads no font', async () => {
    const { thumbs } = await page(true);
    expect(await thumbs.get(job)).toBe('blob:1');
    expect(FakeWorker.made).toHaveLength(0);
  });

  it('one that is not is drawn, and given when it is whole', async () => {
    const { thumbs, drew } = await page(false);
    for (const [s, whole] of [
      ['a', true],
      ['b', false],
    ] as const) {
      const p = thumbs.get({ ...job, slide: slide(s) });
      await vi.waitFor(() => expect(FakeWorker.made[0]?.renders().length).toBe(s === 'a' ? 1 : 2));
      FakeWorker.made[0]!.answer(FakeWorker.made[0]!.renders().at(-1)!, whole);
      expect(await p).toBe('blob:1');
    }
    expect(drew).toEqual(['a']);
  });

  it('one nobody waits for is drawn after all that somebody does', async () => {
    const { thumbs } = await page(false);
    const { of: _o, ...own } = job;
    void thumbs.get({ ...own, slide: slide('1') });
    void thumbs.fill({ ...job, slide: slide('later') });
    void thumbs.get({ ...own, slide: slide('2') });
    const w = FakeWorker.made[0]!;
    expect(w.renders()).toHaveLength(2);
    w.answer(w.renders()[0]!, true);
    expect(w.renders()).toHaveLength(2);
    w.answer(w.renders()[1]!, true);
    expect(w.renders()).toHaveLength(3);
  });
});

describe('Booth’s making of what is missing', () => {
  const lib = (presentations: Presentation[], playlists: never[] = []) => ({
    ...emptyLibrary(),
    presentations,
    playlists,
  });
  function rig(l: ReturnType<typeof lib>, o: Partial<FillDeps> = {}) {
    const hub = new Set<string>();
    const drawn: string[] = [];
    const given: string[] = [];
    const pass = createFill({
      lib: () => l,
      next: () => undefined,
      hold: () => undefined,
      may: () => true,
      keyOf: (j) => `${j.of}/${j.slide.id}`,
      missing: async (of) =>
        of
          .map(({ id, keys }) => ({ id, keys: keys.filter((k) => !hub.has(k)) }))
          .filter((m) => m.keys.length),
      draw: async (j) => {
        drawn.push(`${j.of}/${j.slide.id}`);
        return new Blob(['x']);
      },
      give: async (_of, key) => {
        given.push(key);
        hub.add(key);
      },
      isHere: async () => false,
      keepHere: async () => undefined,
      fetch: async () => undefined,
      sleep: async () => undefined,
      now: () => 0,
      ...o,
    });
    return { pass, hub, drawn, given };
  }
  const two = lib([
    deck('old', [slide('o1'), slide('o2')], '2026-01-01'),
    deck('new', [slide('n1'), slide('n2')]),
  ]);

  it('makes each once: a cover of every deck first, the newest deck first; then has nothing to do', async () => {
    const r = rig(two);
    expect(await r.pass()).toEqual({ held: false, made: 4 });
    expect(r.given).toEqual(['new/n1', 'old/o1', 'new/n2', 'old/o2']);
    expect(await r.pass()).toEqual({ held: false, made: 0 });
    expect(r.drawn).toHaveLength(4);
  });

  it('looks again only at the deck that changed', async () => {
    let asked = 0;
    const r = rig(two, {
      keyOf: (j) => {
        asked++;
        return `${j.of}/${j.slide.id}`;
      },
    });
    await r.pass();
    asked = 0;
    await r.pass();
    expect(asked).toBe(0);
    two.presentations[0] = deck('old', [slide('o1'), slide('o3')]);
    await r.pass();
    expect(r.given.at(-1)).toBe('old/o3');
    two.presentations[0] = deck('old', [slide('o1'), slide('o2')], '2026-01-01');
  });

  it('leaves what the hub has, and decks it may not change', async () => {
    const r = rig(two, { may: (of) => of === 'new' });
    r.hub.add('new/n1');
    await r.pass();
    expect(r.given).toEqual(['new/n2']);
  });

  it('stops for a service, sends nothing that was in hand, and goes on where it was', async () => {
    let service = false;
    const r = rig(two, {
      hold: () => (service ? 'service' : undefined),
      draw: async () => {
        if (r.given.length === 1) service = true;
        return new Blob(['x']);
      },
    });
    expect(await r.pass()).toEqual({ held: true, made: 1 });
    expect(r.given).toEqual(['new/n1']);
    service = false;
    r.given.push('');
    await r.pass();
    expect(new Set(r.given)).toEqual(new Set(['new/n1', '', 'old/o1', 'new/n2', 'old/o2']));
  });

  it('gives up on a slide that cannot be drawn whole after three tries', async () => {
    const tries: string[] = [];
    const r = rig(lib([deck('d', [slide('bad')])]), {
      draw: async (j) => {
        tries.push(j.slide.id);
        return undefined;
      },
    });
    for (let i = 0; i < 5; i++) await r.pass();
    expect(tries).toHaveLength(3);
    expect(r.given).toEqual([]);
  });

  it('the next plan comes first, over what runs behind it, and is kept on this computer too', async () => {
    const plan = {
      id: 'pl',
      title: 'Sunday',
      items: [{ id: 'i', kind: 'presentation', presentationId: 'old' }],
    };
    const all = [...wantedThumbs(two, plan as never)];
    expect(all.slice(0, 2).map((w) => [w.of, w.job.slide.id, w.here])).toEqual([
      ['old', 'o1', true],
      ['old', 'o2', true],
    ]);
  });
});
