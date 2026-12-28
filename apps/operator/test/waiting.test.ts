import type { JsonStore } from '@ordo/cache';
import {
  DEFAULT_THEME,
  type LiveFixes,
  lyricSlide,
  type Playlist,
  type Presentation,
  type TextObject,
} from '@ordo/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* What waits for the hub on this computer (design/42 step 1). */

const sent: LiveFixes[] = [];
let answer: () => unknown = () => ({ left: [] });
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (_path: string, init: { json: LiveFixes }) => {
    const r = answer();
    sent.push(init.json);
    return r;
  }),
}));
const { ApiFailure } = await import('@ordo/client');
const { emptyLibrary } = await import('../src/core/libraryStore.ts');
const { addedFixes, KEEP_SENT_MS, oldFixes, WaitingList, withWaiting } = await import(
  '../src/core/waiting.ts'
);
const { sendWaiting } = await import('../src/core/sendHome.ts');

const deck = (text: string, rev = 3): Presentation => {
  const sl = lyricSlide(text, DEFAULT_THEME);
  return {
    id: 'p',
    rev,
    title: 'Song',
    kind: 'song',
    meta: { tags: [] },
    sections: [
      {
        id: 's',
        label: 'V1',
        short: 'V1',
        slides: [{ ...sl, id: 'sl', objects: [{ ...(sl.objects[0] as TextObject), id: 't' }] }],
      },
    ],
    arrangements: [],
    archived: false,
  };
};
const words = (p: Presentation) => (p.sections[0]!.slides[0]!.objects[0] as TextObject).text;
const playlist = { id: 'pl', rev: 1, name: 'Sunday', items: [] } as unknown as Playlist;
const lib = (text: string, rev = 3) => ({
  ...emptyLibrary(),
  playlists: [playlist],
  presentations: [deck(text, rev)],
});
const fix = (text: string, was: string[], rev = 3): LiveFixes => ({
  decks: [{ id: 'p', rev, texts: [{ slideId: 'sl', objectId: 't', text, place: 1, was }] }],
});
const store = (): JsonStore & { m: Map<string, unknown> } => {
  const m = new Map<string, unknown>();
  return {
    m,
    get: async (k: string) => structuredClone(m.get(k)),
    set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)),
  } as never;
};
const title = () => 'Song';

beforeEach(() => {
  sent.length = 0;
  answer = () => ({ left: [] });
});

describe('the list of waiting changes', () => {
  it('counts here at once, and gives the same objects while nothing changes', async () => {
    const list = new WaitingList(store(), 'waiting', () => undefined);
    const d = lib('one');
    expect(withWaiting(d, list.list)).toBe(d);
    await list.update((l, id) => addedFixes(l, fix('won', ['one']), title, 1, id));
    const a = withWaiting(d, list.list);
    expect(words(a.presentations[0]!)).toBe('won');
    expect(withWaiting({ ...d }, list.list).presentations[0]).toBe(a.presentations[0]);
    list.dispose();
  });

  it('is there after a restart, and holds what two tabs wrote', async () => {
    const s = store();
    const [a, b] = [
      new WaitingList(s, 'waiting', () => undefined),
      new WaitingList(s, 'waiting', () => undefined),
    ];
    await a.update((l, id) => addedFixes(l, fix('won', ['one']), title, Date.now(), id));
    await b.update((l, id) => [
      ...l,
      { id: id(), at: Date.now(), state: 'waiting', kind: 'ended', service: 'x', seq: 4, title: 'Sunday' },
    ]);
    const c = new WaitingList(s, 'waiting', () => undefined);
    await c.load();
    expect(c.list.map((w) => w.kind)).toEqual(['fixes', 'ended']);
    for (const x of [a, b, c]) x.dispose();
  });

  it('keeps what was sent for two weeks, and counts it here until the copy has the hub’s version', async () => {
    const s = store();
    let now = 1_000;
    const list = new WaitingList(
      s,
      'waiting',
      () => undefined,
      () => now,
    );
    await list.update((l, id) => addedFixes(l, fix('won', ['one']), title, now, id));
    await list.update((l) => l.map((w) => ({ ...w, state: 'confirmed' })));
    expect(words(withWaiting(lib('one', 3), list.list).presentations[0]!)).toBe('won');
    expect(words(withWaiting(lib('theirs', 4), list.list).presentations[0]!)).toBe('theirs');
    now += KEEP_SENT_MS + 1;
    await list.load();
    expect(list.list).toEqual([]);
    list.dispose();
  });

  it('says that it could not be written, and holds the change for this session', async () => {
    const s = store();
    s.set = async () => {
      throw new Error('QuotaExceededError');
    };
    const list = new WaitingList(s, 'waiting', () => undefined);
    await list.update((l, id) => addedFixes(l, fix('won', ['one']), title, 1, id));
    expect(list.failed).toBe(true);
    expect(list.list).toHaveLength(1);
    list.dispose();
  });

  it('takes over what the page of an older version kept', () => {
    const old = {
      decks: [{ id: 'p', rev: 3, texts: [{ slideId: 'sl', objectId: 't', text: 'won', place: 1 }] }],
    };
    expect(oldFixes([old, { nonsense: 1 }])).toEqual([old]);
    expect(oldFixes(undefined)).toEqual([]);
  });
});

describe('sending it to the hub', () => {
  const setup = async () => {
    const list = new WaitingList(store(), 'waiting', () => undefined);
    await list.update((l, id) => addedFixes(l, fix('won', ['one']), title, 1, id));
    const toasts: string[] = [];
    let may = true;
    const send = () =>
      sendWaiting({
        list,
        may: () => may,
        now: () => Date.now(),
        log: () => undefined,
        file: async () => undefined,
        row: (it) => it.id,
        took: () => undefined,
        toast: (t) => toasts.push(t),
      });
    return { list, toasts, send, allow: (on: boolean) => (may = on) };
  };

  it('sends nothing while a service runs here, and then each change once', async () => {
    const t = await setup();
    t.allow(false);
    await t.send();
    expect(sent).toEqual([]);
    t.allow(true);
    await t.send();
    await t.send();
    expect(sent).toEqual([fix('won', ['one'])]);
    expect(t.list.list[0]!.state).toBe('confirmed');
  });

  it('keeps it when the hub does not answer, and lets go of what the hub will never take', async () => {
    const t = await setup();
    answer = () => {
      throw new ApiFailure(503, 'unavailable', 'away');
    };
    await t.send();
    expect(t.list.list[0]!.state).toBe('waiting');
    answer = () => {
      throw new ApiFailure(400, 'bad_request', 'no');
    };
    await t.send();
    expect(t.list.list[0]!.state).toBe('confirmed');
    expect(t.toasts).toHaveLength(1);
  });

  it('shows what somebody else changed since, with both words', async () => {
    const t = await setup();
    const left = {
      deckId: 'p',
      title: 'Song',
      why: 'changed',
      rev: 5,
      texts: [{ slideId: 'sl', objectId: 't', place: 1, ours: 'won', theirs: 'uno' }],
    };
    answer = () => ({ left: [left] });
    await t.send();
    expect(t.list.list[0]).toMatchObject({ state: 'left-out', left: [left] });
    expect(words(withWaiting(lib('uno', 5), t.list.list).presentations[0]!)).toBe('uno');
  });
});
