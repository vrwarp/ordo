import type { Media, Presentation, ResolvedPlan } from '@ordo/domain';
import { sha256Blob } from '@ordo/importers/sha256.ts';
import { describe, expect, it } from 'vitest';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { addedSave, isSave, type SaveChange, type Waiting } from '../src/core/waiting.ts';
import { joinedWaiting, newerIn, openWeekend, packWeekend, type Weekend } from '../src/core/weekendFile.ts';

/* A weekend in one file (design/42 step 6, T6.3). */

const deck = (title: string, rev = 1, id = 'p'): Presentation => ({
  id,
  rev,
  title,
  kind: 'slides',
  meta: { tags: [] },
  sections: [],
  arrangements: [],
  archived: false,
});
const film = new Blob([new Uint8Array(5000).fill(7)], { type: 'video/mp4' });
const weekend = async (): Promise<Weekend> => ({
  at: 5,
  sessions: ['Saturday'],
  library: { ...emptyLibrary(), presentations: [deck('Talk')], media: [] as Media[] },
  waiting: addedSave(
    [],
    { what: 'presentation', entity: deck('New', 1, 'n') },
    undefined,
    3,
    () => 'change-1',
  ),
  files: new Map([[await sha256Blob(film), film]]),
});

describe('T6.3 the file', () => {
  it('gives back what went in, with every file', async () => {
    const w = await weekend();
    const r = await openWeekend(await packWeekend(w));
    expect(r.library.presentations.map((p) => p.title)).toEqual(['Talk']);
    expect(r.waiting.map((x) => [x.id, x.title])).toEqual([['change-1', 'New']]);
    const [[hash, b]] = [...r.files] as [[string, Blob]];
    expect(await sha256Blob(b)).toBe(hash);
    expect(b.type).toBe('video/mp4');
  });

  it('takes along everything that can wait for the hub, and a service that has gone there already', async () => {
    const w = await weekend();
    const resolved: ResolvedPlan = {
      plan: { id: 'pl', rev: 1, name: 'Saturday', items: [], archived: false } as never,
      presentations: {},
      media: {},
      fonts: [],
      looks: [],
      manifestId: 'm',
      files: [],
    };
    const common = (id: string) => ({ id, at: 4, state: 'waiting' as const, title: 'Saturday' });
    const record = { id: 'service-1', startedAt: 1, endedAt: 2 };
    const waiting: Waiting[] = [
      ...w.waiting,
      { ...common('f'), kind: 'fixes', fixes: { decks: [] } as never },
      { ...common('e'), kind: 'ended', service: 's', seq: 3 },
      { ...common('r'), kind: 'record', record: { ...record, copy: resolved } },
      { ...common('sent'), state: 'confirmed', kind: 'record', record },
    ];
    const r = await openWeekend(await packWeekend({ ...w, waiting }));
    expect(r.waiting.map((x) => [x.id, x.kind])).toEqual(waiting.map((x) => [x.id, x.kind]));
  });

  it('holds nothing of the screens or of who is signed in', async () => {
    const text = await (await packWeekend(await weekend())).text();
    for (const word of ['settings', 'outputs', 'token', 'access']) expect(text).not.toContain(`"${word}"`);
  });

  it('reads one from when a plan was called a playlist', async () => {
    const w = await weekend();
    const pl = { id: 'pl', rev: 1, name: 'Saturday', items: [] };
    const { plans: _p, ...library } = w.library;
    const waiting = [
      { id: 'c', at: 4, state: 'waiting', title: 'Saturday', kind: 'save', what: 'playlist', entity: pl },
    ];
    const old = { v: 1, at: 5, sessions: [], library: { ...library, playlists: [pl] }, waiting, files: [] };
    const body = new Blob([JSON.stringify(old)]);
    const n = new Uint8Array(new Uint32Array([body.size]).buffer);
    const r = await openWeekend(new Blob(['ORDOWEEK', n, await sha256Blob(body), body]));
    expect(r.library.plans).toMatchObject([pl]);
    expect(r.waiting).toMatchObject([{ id: 'c', what: 'plan', entity: pl }]);
  });

  it('refuses one that is cut short, changed, longer, from a newer version or something else', async () => {
    const file = await packWeekend(await weekend());
    const bytes = new Uint8Array(await file.arrayBuffer());
    const changed = (at: number) => {
      const b = bytes.slice();
      b[at]! ^= 1;
      return new Blob([b]);
    };
    for (const bad of [
      file.slice(0, 40),
      file.slice(0, 200),
      file.slice(0, file.size - 1),
      new Blob([file, 'x']),
      changed(20),
      changed(120),
      changed(bytes.length - 10),
    ])
      await expect(openWeekend(bad)).rejects.toThrow('damaged');
    await expect(openWeekend(new Blob(['PK a zip']))).rejects.toThrow('not a file that Booth saved');
    const body = new Blob([JSON.stringify({ v: 3 })]);
    const n = new Uint8Array(new Uint32Array([body.size]).buffer);
    await expect(openWeekend(new Blob(['ORDOWEEK', n, await sha256Blob(body), body]))).rejects.toThrow(
      'newer version',
    );
  });
});

it('takes from the file what is newer than here, and leaves the rest', () => {
  const mine = { ...emptyLibrary(), presentations: [deck('a', 3, 'a'), deck('b', 1, 'b')] };
  const file = {
    ...emptyLibrary(),
    presentations: [deck('a old', 2, 'a'), deck('b new', 2, 'b'), deck('c', 1, 'c')],
  };
  expect(newerIn(mine, file).map((x) => x.entity.id)).toEqual(['b', 'c']);
});

describe('what waits on both', () => {
  const same = (a: SaveChange, b: SaveChange) => JSON.stringify(a.entity) === JSON.stringify(b.entity);
  const save = (l: readonly Waiting[], title: string, at: number, id: string) =>
    addedSave(l, { what: 'presentation', entity: deck(title) }, undefined, at, () => id);
  const states = (l: readonly Waiting[]) => l.map((w) => [w.id, w.state]);

  it('is one where it is the same, and says what the hub has', () => {
    const a = save([], 'one', 1, 'x');
    expect(states(joinedWaiting(a, a, same))).toEqual([['x', 'waiting']]);
    expect(states(joinedWaiting(a, [{ ...a[0]!, state: 'confirmed' }], same))).toEqual([['x', 'confirmed']]);
  });

  it('goes on from what was given, and keeps both where each laptop changed the same deck', () => {
    const given = save([], 'one', 1, 'x').map((w) => ({ ...w, out: true }) as Waiting);
    const later = save(given, 'two', 2, 'y');
    expect(isSave(later[0]!) && later[0]!.given?.id).toBe('x');
    expect(states(joinedWaiting(given, later, same))).toEqual([['y', 'waiting']]);
    const other = save(given, 'other', 3, 'z');
    const both = joinedWaiting(later, other, same);
    expect(states(both)).toEqual([
      ['z', 'waiting'],
      ['y', 'left-out'],
    ]);
  });
});
