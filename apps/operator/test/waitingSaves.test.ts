import type { JsonStore } from '@ordo/cache';
import {
  DEFAULT_THEME,
  type Font,
  lyricSlide,
  type Media,
  type Playlist,
  type Presentation,
  type TextObject,
} from '@ordo/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* What was imported or changed without the hub waits for it, and goes there once (design/42 step 5). */

type Call = { path: string; method: string; json?: unknown; change?: string };
const calls: Call[] = [];
let answer: (c: Call) => unknown = () => undefined;
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(
    async (
      path: string,
      init: { method?: string; json?: unknown; headers?: Record<string, string> } = {},
    ) => {
      const c: Call = {
        path,
        method: init.method ?? 'GET',
        ...(init.json !== undefined ? { json: structuredClone(init.json) } : {}),
        ...(init.headers?.['x-ordo-change'] ? { change: init.headers['x-ordo-change'] } : {}),
      };
      calls.push(c);
      return answer(c);
    },
  ),
}));
const { ApiFailure } = await import('@ordo/client');
const { emptyLibrary } = await import('../src/core/libraryStore.ts');
const { addedFixes, addedSave, forPage, isSave, WaitingList, withWaiting } = await import(
  '../src/core/waiting.ts'
);
const { decided } = await import('../src/core/decide.ts');
const { sendWaiting, setOn } = await import('../src/core/sendHome.ts');

const FILE = 'a'.repeat(64);
const deck = (text: string, rev = 3, id = 'p', more = 'last'): Presentation => {
  const slide = (n: number, t: string) => {
    const sl = lyricSlide(t, DEFAULT_THEME);
    return {
      ...sl,
      id: `sl${n}`,
      lyricObjectId: `t${n}`,
      objects: [{ ...(sl.objects[0] as TextObject), id: `t${n}` }],
    };
  };
  return {
    id,
    rev,
    title: 'Song',
    kind: 'song',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'V1', short: 'V1', slides: [slide(1, text), slide(2, more)] }],
    arrangements: [],
    archived: false,
  };
};
const words = (p: Presentation) => p.sections[0]!.slides.map((s) => (s.objects[0] as TextObject).text);
const store = (): JsonStore & { m: Map<string, unknown> } => {
  const m = new Map<string, unknown>();
  return {
    m,
    get: async (k: string) => structuredClone(m.get(k)),
    set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)),
    delete: async (k: string) => void m.delete(k),
  } as never;
};
const list = (s = store()) => new WaitingList(s, 'waiting', () => undefined);
const save = (l: InstanceType<typeof WaitingList>, entity: Presentation, hubs?: Presentation) =>
  l.update((x, id) => addedSave(x, { what: 'presentation', entity }, hubs, Date.now(), id));

function sender(l: InstanceType<typeof WaitingList>) {
  const toasts: string[] = [];
  const took: unknown[] = [];
  let may = true;
  return {
    toasts,
    took,
    allow: (on: boolean) => (may = on),
    send: () =>
      sendWaiting({
        list: l,
        may: () => may,
        now: () => Date.now(),
        log: () => undefined,
        toast: (t) => toasts.push(t),
        file: async () => new Blob(['x']),
        row: (it) => it.id,
        took: (s) => took.push(s.entity),
      }),
  };
}

beforeEach(() => {
  calls.length = 0;
  answer = () => undefined;
});

describe('a save that waits', () => {
  it('counts here at once, on top of the hub’s, and is there after a restart', async () => {
    const s = store();
    const a = list(s);
    await save(a, deck('ours', 4), deck('one'));
    await save(a, deck('new', 1, 'n'));
    const lib = { ...emptyLibrary(), presentations: [deck('one')] };
    const now = withWaiting(lib, a.list).presentations;
    expect(now.map((p) => [p.id, words(p)[0]])).toEqual([
      ['p', 'ours'],
      ['n', 'new'],
    ]);
    const b = list(s);
    await b.load();
    expect(withWaiting(lib, b.list).presentations.map((p) => words(p)[0])).toEqual(['ours', 'new']);
    for (const x of [a, b]) x.dispose();
  });

  it('is one change however often it is saved, made from what the hub had', async () => {
    const s = store();
    const l = list(s);
    await save(l, deck('two', 4), deck('one'));
    const first = l.list[0]!.id;
    await save(l, deck('three', 5), deck('one'));
    expect(l.list).toHaveLength(1);
    const [w] = l.list;
    expect(w!.id).not.toBe(first);
    if (!isSave(w!)) throw new Error('no save');
    expect(words(w.base as Presentation)[0]).toBe('one');
    // The text of a version that was replaced is not kept.
    expect([...s.m.keys()].sort()).toEqual(['waiting', `waiting:${w.id}`].sort());
    l.dispose();
  });

  it('takes the words fixed in a service into it', async () => {
    const l = list();
    await save(l, deck('two', 4), deck('one'));
    await l.update((x, id) =>
      addedFixes(
        x,
        {
          decks: [
            {
              id: 'p',
              rev: 4,
              texts: [{ slideId: 'sl1', objectId: 't1', text: 'live', place: 1, was: ['two'] }],
            },
          ],
        },
        () => 'Song',
        Date.now(),
        id,
      ),
    );
    expect(l.list).toHaveLength(1);
    const lib = { ...emptyLibrary(), presentations: [deck('one')] };
    expect(words(withWaiting(lib, l.list).presentations[0]!)[0]).toBe('live');
    l.dispose();
  });
});

describe('sending it to the hub', () => {
  it('sends pictures first, then decks with their files, then playlists', async () => {
    const l = list();
    const pl = { id: 'pl', rev: 1, name: 'Sat', items: [] } as unknown as Playlist;
    const m = {
      id: 'm',
      rev: 1,
      name: 'Lake',
      tags: [],
      kind: 'image',
      original: { hash: FILE, bytes: 1, mime: 'image/png', path: '' },
      state: 'ready',
      isBackground: false,
      loop: false,
    } as unknown as Media;
    const now = Date.now();
    await l.update((x, id) => addedSave(x, { what: 'playlist', entity: pl }, undefined, now, id));
    await save(l, { ...deck('new', 1, 'n'), source: { kind: 'pptx', fileId: FILE } } as never);
    await l.update((x, id) => addedSave(x, { what: 'media', entity: m }, undefined, now, id));
    const t = sender(l);
    answer = (c) => (c.path === '/files/have' ? { have: [] } : c.path.startsWith('/media') ? m : c.json);
    await t.send();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /media',
      'GET /media/m',
      'POST /files/have',
      'POST /files/kept',
      'POST /presentations?atLeast=1',
      'POST /playlists?atLeast=1',
    ]);
    expect(l.list.every((w) => w.state === 'confirmed')).toBe(true);
    expect(t.took).toHaveLength(3);
    calls.length = 0;
    await t.send();
    expect(calls).toEqual([]);
    l.dispose();
  });

  it('sends nothing while a service runs here, and the same change again after it was cut off', async () => {
    const l = list();
    await save(l, deck('ours', 4), deck('one'));
    const t = sender(l);
    t.allow(false);
    await t.send();
    expect(calls).toEqual([]);
    t.allow(true);
    answer = () => {
      throw new ApiFailure(0, 'network', 'gone');
    };
    await t.send();
    expect(l.list[0]!.state).toBe('waiting');
    answer = (c) => c.json;
    await t.send();
    expect(calls.map((c) => c.change)).toEqual([calls[0]!.change, calls[0]!.change]);
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/presentations/p?atLeast=4', json: { rev: 3 } });
    expect(l.list[0]!.state).toBe('confirmed');
    l.dispose();
  });

  it('puts both together when somebody changed another slide', async () => {
    const l = list();
    await save(l, deck('ours', 4), deck('one'));
    const t = sender(l);
    const theirs = deck('one', 9, 'p', 'theirs');
    answer = (c) => {
      if (c.method === 'GET') return theirs;
      if ((c.json as Presentation).rev !== 9) throw new ApiFailure(409, 'conflict', 'changed');
      return c.json;
    };
    await t.send();
    expect(words(calls.at(-1)!.json as Presentation)).toEqual(['ours', 'theirs']);
    expect(l.list[0]!.state).toBe('confirmed');
    l.dispose();
  });

  it('leaves the hub’s where both changed the same, keeps ours and says so; the same for one that was deleted', async () => {
    const l = list();
    await save(l, deck('ours', 4), deck('one'));
    const t = sender(l);
    answer = (c) => {
      if (c.method === 'GET') return deck('theirs', 9);
      throw new ApiFailure(409, 'conflict', 'changed');
    };
    await t.send();
    expect(l.list[0]).toMatchObject({ state: 'left-out', why: 'changed' });
    expect(t.toasts).toHaveLength(1);
    const lib = { ...emptyLibrary(), presentations: [deck('theirs', 9)] };
    expect(words(withWaiting(lib, l.list).presentations[0]!)[0]).toBe('theirs');

    const l2 = list(store());
    await save(l2, deck('ours', 4), deck('one'));
    answer = () => {
      throw new ApiFailure(404, 'not_found', 'gone');
    };
    await sender(l2).send();
    expect(l2.list[0]).toMatchObject({ state: 'left-out', why: 'gone' });
    for (const x of [l, l2]) x.dispose();
  });

  it('sends what fits when one line clashes, and ours for that line alone once somebody takes it', async () => {
    const l = list();
    await save(l, deck('ours', 4, 'p', 'only ours'), deck('one'));
    let hubs = deck('theirs', 9);
    answer = (c) => {
      if (c.method === 'GET') return hubs;
      if ((c.json as Presentation).rev !== hubs.rev) throw new ApiFailure(409, 'conflict', 'changed');
      hubs = { ...(c.json as Presentation), rev: hubs.rev + 1 };
      return hubs;
    };
    const t = sender(l);
    await t.send();
    expect(words(hubs)).toEqual(['theirs', 'only ours']);
    const [w] = l.list;
    if (!w || !isSave(w)) throw new Error('no save');
    expect(w.clashes).toMatchObject([{ slideId: 'sl1', ours: { text: 'ours' }, theirs: { text: 'theirs' } }]);
    const kept = decided(l.list, w.id, 'theirs', w.clashes![0]!.key, hubs, Date.now(), () => 'n');
    expect(kept).toMatchObject([{ state: 'confirmed', let: true }]);
    // Church goes on with it in the meantime: only the line that was asked about is ours.
    hubs = { ...hubs, title: 'Another title', rev: 20 };
    await l.update((x) => decided(x, w.id, 'ours', w.clashes![0]!.key, hubs, Date.now(), () => 'n'));
    await t.send();
    expect([hubs.title, ...words(hubs)]).toEqual(['Another title', 'ours', 'only ours']);
    expect(l.list.map((x) => x.state)).toEqual(['confirmed', 'confirmed']);
    l.dispose();
  });

  it('sends a font under the name it has here; one of a PowerPoint stays until its deck has gone, and the hub reads it there', async () => {
    const l = list();
    const font = (id: string, scope?: string): Font => ({
      id,
      family: id,
      weight: 700,
      style: 'normal',
      file: { hash: FILE, bytes: 1, mime: 'font/ttf', path: FILE },
      source: 'upload',
      ...(scope ? { scope } : {}),
    });
    await l.update((x) => addedSave(x, { what: 'font', entity: font('Stick') }, undefined, 1));
    await l.update((x) => addedSave(x, { what: 'font', entity: font('Own', 'p') }, undefined, 1));
    await save(l, deck('ours', 1));
    expect(withWaiting(emptyLibrary(), l.list).fonts.map((f) => f.family)).toEqual(['Stick', 'Own']);
    // Nobody has to hear of the deck's own.
    expect(forPage(l.list).map((w) => w.title)).toEqual(['Stick', 'Song']);
    answer = (c) => {
      if (c.path.startsWith('/presentations')) throw new ApiFailure(0, 'network', 'gone');
      return c.path === '/fonts/upload' ? [font('hub')] : { have: [] };
    };
    const t = sender(l);
    await t.send();
    expect(l.list.map((w) => [w.title, w.state])).toEqual([
      ['Stick', 'confirmed'],
      ['Own', 'waiting'],
      ['Song', 'waiting'],
    ]);
    answer = (c) => c.json;
    await t.send();
    expect(l.list.every((w) => w.state === 'confirmed')).toBe(true);
    expect(calls.filter((c) => c.path === '/fonts/upload')).toHaveLength(1);
    l.dispose();
  });

  it('puts back what was deleted at church when somebody says so', async () => {
    const l = list();
    await save(l, deck('ours', 4), deck('one'));
    answer = (c) => {
      if (c.method === 'PUT') throw new ApiFailure(404, 'not_found', 'gone');
      return c.json;
    };
    const t = sender(l);
    await t.send();
    expect(l.list[0]).toMatchObject({ state: 'left-out', why: 'gone' });
    await l.update((x) => decided(x, l.list[0]!.id, 'ours', undefined, undefined, Date.now(), () => 'n'));
    await t.send();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', json: { id: 'p' } });
    expect(l.list.every((x) => x.state === 'confirmed')).toBe(true);
    l.dispose();
  });

  it('goes on with what was saved here while it was being sent', async () => {
    const l = list();
    await save(l, deck('ours', 4), deck('one'));
    let more: Promise<void> | undefined;
    answer = (c) => {
      more ??= save(l, deck('later', 5), deck('one'));
      return { ...(c.json as Presentation), rev: 4 };
    };
    await sender(l).send();
    await more;
    const puts = calls.filter((c) => c.method === 'PUT').map((c) => c.json as Presentation);
    expect(puts.map((p) => [words(p)[0], p.rev])).toEqual([
      ['ours', 3],
      ['later', 4],
    ]);
    l.dispose();
  });
});

describe('what people set on a picture or video', () => {
  const film = { id: 'm', rev: 1, name: 'Film', tags: ['pptx'], loop: false, isBackground: false } as Media;

  it('is not what the hub found out about it, so the same change sent by a second laptop saves nothing', () => {
    const prepared: Media = { ...film, rev: 3, audio: { gainDb: 0, loudnessLufs: -21.7 } };
    expect(setOn(prepared, film)).toEqual({});
  });
  it('is its name, tags, loop, sound and lights', () => {
    expect(setOn(film, { ...film, name: 'Other', audio: { gainDb: -3 } })).toEqual({
      name: 'Other',
      audio: { gainDb: -3 },
    });
  });
});
