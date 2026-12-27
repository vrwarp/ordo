/** The library's loops become decks, and loops of the playlists that showed them (design/37 §6). */
import { newId, type Playlist, type PlaylistItem, type Presentation } from '@ordo/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loopsMoved, LoopsMove, moveLoops } from '../src/loopsmove.ts';
import { accountsHub, addPerson } from './accounts-helpers.ts';
import { login, OPERATE_PIN, song, startHub, tempDir, type TestHub } from './helpers.ts';
import { deckOf } from './private-world.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() } as never;

/** A hub as it was before: one loop in a playlist with everything an item has, one loop nobody uses, and a song. */
async function before() {
  hub = await startHub();
  const { db, lib } = hub;
  db.prepare(`DELETE FROM meta WHERE key = 'loops_in_playlists'`).run();
  lib.loopsMoved = false;
  const loop = (title: string, ms?: number): Presentation => {
    const p = lib.savePresentation({ ...song(title), kind: 'slides' }, { create: true });
    const old = { ...p, kind: 'loop', ...(ms ? { loop: { defaultSlideMs: ms } } : {}) } as Presentation;
    old.sections[0]!.slides[0]!.durationMs = 3000;
    db.prepare(`UPDATE presentations SET kind = 'loop', json = ? WHERE id = ?`).run(
      JSON.stringify(old),
      p.id,
    );
    return old;
  };
  const welcome = loop('Welcome', 6000);
  const spare = loop('Spare');
  const hymn = lib.savePresentation(song('Hymn'), { create: true });
  const op = await login(hub.url, OPERATE_PIN);
  const items: PlaylistItem[] = [
    {
      id: 'w',
      kind: 'presentation',
      presentationId: welcome.id,
      hiddenSlides: [welcome.sections[0]!.slides[1]!.id],
      keepBackground: true,
      clicks: true,
      skipped: true,
      countdownTimer: { kind: 'countdownTo', timeOfDay: '10:00', label: 'Soon' },
    },
    { id: 'h', kind: 'presentation', presentationId: hymn.id },
  ];
  const pl = await op.json<Playlist>('/playlists', { method: 'POST', json: { name: 'Sunday', items } });
  return { db, lib, op, welcome, spare, hymn, pl };
}

const LOOP = (deck: Presentation) => ({
  id: 'w',
  kind: 'loop',
  defaultSlideMs: 6000,
  skipped: true,
  countdownTimer: { kind: 'countdownTo', timeOfDay: '10:00', label: 'Soon' },
  entries: [
    {
      id: 'w-1',
      kind: 'presentation',
      presentationId: deck.id,
      hiddenSlides: [deck.sections[0]!.slides[1]!.id],
      keepBackground: true,
    },
  ],
});

describe('moving the loops into the playlists', () => {
  it('turns the item into a loop with everything it had, and the deck into slides with its times', async () => {
    const { lib, welcome, spare, hymn, pl } = await before();
    expect(moveLoops(lib)).toEqual({ decks: 2, playlists: 1 });
    const now = lib.playlists.must(pl.id);
    expect(now.items).toEqual([LOOP(welcome), pl.items[1]]);
    // An open tab with the old one is told, and cannot write over it.
    expect(now.rev).toBe(pl.rev + 1);
    for (const old of [welcome, spare]) {
      const p = lib.presentations.must(old.id);
      expect(p.kind).toBe('slides');
      expect(p).not.toHaveProperty('loop');
      expect(p.sections).toEqual(old.sections);
      expect(p.rev).toBeGreaterThan(old.rev);
      expect(p.updatedAt).toBe(old.updatedAt);
    }
    expect(lib.presentations.must(hymn.id)).toEqual(hymn);
  });

  it('changes the versions that are kept too, so that an old one brings back a loop', async () => {
    const { lib, op, welcome, pl } = await before();
    moveLoops(lib);
    const cur = lib.playlists.must(pl.id);
    await op.json(`/playlists/${pl.id}`, { method: 'PUT', json: { ...cur, items: [] } });
    const r = await op.json<{ playlist: Playlist }>(`/playlists/${pl.id}/restore/${pl.rev}`, {
      method: 'POST',
    });
    expect((r.playlist ?? r).items[0]).toMatchObject(LOOP(welcome));
  });

  it('is done once, and not at all in a library that never had a loop', async () => {
    const { db, lib, pl } = await before();
    expect(loopsMoved(db)).toBe(false);
    moveLoops(lib);
    const { rev } = lib.playlists.must(pl.id);
    expect(loopsMoved(db)).toBe(true);
    const run = vi.fn();
    await new LoopsMove(lib, { run } as never, { known: () => true, live: () => 'idle', log }).run();
    expect(run).not.toHaveBeenCalled();
    expect(moveLoops(lib)).toEqual({ decks: 0, playlists: 0 });
    expect(lib.playlists.must(pl.id).rev).toBe(rev);
  });

  it('waits for the end of a service, and does nothing without its backup', async () => {
    const { lib, welcome } = await before();
    let mode = 'live';
    let known = false;
    const run = vi.fn(async () => ({ file: 'b.tar' }));
    const m = new LoopsMove(lib, { run } as never, { known: () => known, live: () => mode, log });
    await m.run();
    known = true;
    await m.run();
    expect(run).not.toHaveBeenCalled();
    mode = 'idle';
    run.mockRejectedValueOnce(new Error('disk full'));
    await m.run();
    expect(lib.presentations.must(welcome.id).kind).toBe('loop');
    // A service begins while the backup is made.
    run.mockImplementationOnce(async () => {
      mode = 'live';
      return { file: 'b.tar' };
    });
    await m.run();
    expect(lib.presentations.must(welcome.id).kind).toBe('loop');
    mode = 'idle';
    await m.run();
    expect(lib.presentations.must(welcome.id).kind).toBe('slides');
  });

  it('is all or nothing', async () => {
    const { db, lib, welcome, pl } = await before();
    const spy = vi.spyOn(lib, 'saveAsWas').mockImplementation(() => {
      throw new Error('stopped');
    });
    expect(() => moveLoops(lib)).toThrow('stopped');
    spy.mockRestore();
    expect(lib.playlists.must(pl.id)).toEqual(pl);
    expect(lib.presentations.must(welcome.id).kind).toBe('loop');
    expect(loopsMoved(db)).toBe(false);
  });

  it('happens by itself when the hub starts, with a backup of what was before', async () => {
    const dir = tempDir();
    const first = await startHub({ dataDir: dir });
    const p = first.lib.savePresentation(song('Welcome'), { create: true });
    const pl = first.lib.playlists.insert({
      id: newId(),
      rev: 1,
      name: 'Sunday',
      items: [{ id: 'w', kind: 'presentation', presentationId: p.id }],
    });
    first.db
      .prepare(`UPDATE presentations SET kind = 'loop', json = ? WHERE id = ?`)
      .run(JSON.stringify({ ...p, kind: 'loop', loop: { defaultSlideMs: 5000 } }), p.id);
    first.db.prepare(`DELETE FROM meta WHERE key = 'loops_in_playlists'`).run();
    await first.cleanup();
    hub = await startHub({ dataDir: dir });
    const { lib, backups } = hub;
    await vi.waitFor(() => expect(lib.presentations.must(p.id).kind).toBe('slides'), 10_000);
    expect(lib.playlists.must(pl.id).items[0]).toMatchObject({ kind: 'loop', defaultSlideMs: 5000 });
    expect((await backups.list()).files.length).toBeGreaterThan(0);
  });
});

describe('the old kind comes back', () => {
  it('as a deck, from an older page or an older version', async () => {
    const { lib, op, welcome } = await before();
    moveLoops(lib);
    const cur = lib.presentations.must(welcome.id);
    const saved = await op.json<Presentation>(`/presentations/${welcome.id}`, {
      method: 'PUT',
      json: { ...cur, title: 'Welcome again', kind: 'loop', loop: { defaultSlideMs: 6000 } },
    });
    expect(saved).toMatchObject({ title: 'Welcome again', kind: 'slides' });
    expect(saved).not.toHaveProperty('loop');
    const made = await op.json<Presentation>('/presentations', {
      method: 'POST',
      json: { ...song('New'), id: newId(), kind: 'loop', loop: { defaultSlideMs: 6000 } },
    });
    expect(made.kind).toBe('slides');
  });

  it('out of the trash', async () => {
    hub = await accountsHub();
    const { db, lib } = hub;
    const tom = addPerson(hub, { name: 'Tom', booth: 'run', app: 'booth' });
    const p = await tom.json<Presentation>('/presentations', { method: 'POST', json: deckOf('Welcome') });
    db.prepare(`UPDATE presentations SET kind = 'loop', json = ? WHERE id = ?`).run(
      JSON.stringify({ ...lib.presentations.must(p.id), kind: 'loop', loop: { defaultSlideMs: 5000 } }),
      p.id,
    );
    db.prepare(`DELETE FROM meta WHERE key = 'loops_in_playlists'`).run();
    lib.loopsMoved = false;
    const items = [{ id: 'w', kind: 'presentation', presentationId: p.id }];
    const pl = await tom.json<Playlist>('/playlists', { method: 'POST', json: { name: 'Sunday', items } });
    expect((await tom.fetch(`/presentations/${p.id}`, { method: 'DELETE' })).status).toBeLessThan(300);
    // A playlist goes on naming a deck in the trash, so its loop is moved too.
    expect(moveLoops(lib)).toEqual({ decks: 1, playlists: 1 });
    expect(lib.playlists.must(pl.id).items[0]).toMatchObject({ kind: 'loop', defaultSlideMs: 5000 });
    const { id } = db.prepare(`SELECT id FROM trash`).get() as { id: string };
    const back = await tom.fetch(`/trash/${id}/restore`, { method: 'POST' });
    expect(back.status, await back.text()).toBeLessThan(300);
    expect(lib.presentations.must(p.id)).toMatchObject({ kind: 'slides', title: 'Welcome' });
  });
});
