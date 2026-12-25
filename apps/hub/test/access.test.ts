/** The access rule (access.ts, design/32 §4) and its records: who may open what, and who is told when that changes. */
import { lyricSlide, newId, type Presentation } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type AccessStore,
  accessOf,
  coversGrants,
  type Grants,
  levelOf,
  makerOf,
  stringsIn,
  type Viewer,
} from '../src/access.ts';
import type { Person, Principal } from '../src/auth.ts';
import { type DB, LIBRARY_FORMAT, NEEDS_FORMAT, openDb, refuseNewerDb } from '../src/db.ts';
import { type Change, Library } from '../src/library.ts';
import { type Maker, makerScope } from '../src/reqctx.ts';

const person = (id: string, o: Partial<Extract<Viewer, { kind: 'person' }>> = {}): Viewer => ({
  kind: 'person',
  id,
  decks: true,
  booth: 'none',
  admin: false,
  teams: [],
  ...o,
});
const PIN: Viewer = { kind: 'pin' };
const NOBODY: Viewer = { kind: 'none' };
const ALL: Viewer = { kind: 'all' };

describe('the rule', () => {
  const church: Grants = { booth: 'edit', everyone: 'edit' };
  const maria: Grants = { owner: 'maria', ownerName: 'Maria' };

  it('a private deck is its owner’s alone', () => {
    expect(levelOf(person('maria'), maria)).toBe('own');
    for (const v of [PIN, NOBODY, person('ben'), person('ruth', { admin: true, booth: 'run' })])
      expect(levelOf(v, maria)).toBeUndefined();
    // the owner in Booth: only what is shared with Booth, whoever is signed in (§4.4)
    expect(levelOf(person('maria', { booth: 'run' }), maria, 'booth')).toBeUndefined();
    // a hub without accounts
    expect(levelOf(ALL, maria)).toBe('own');
  });

  it('nothing is granted by an item without records', () => {
    for (const v of [PIN, NOBODY, person('maria', { admin: true, booth: 'run' })])
      expect(levelOf(v, undefined)).toBeUndefined();
  });

  it('a deck lent to Booth can be edited there, not deleted; the church’s own can', () => {
    const lent: Grants = { ...maria, booth: 'edit' };
    const booth = person('ben', { decks: false, booth: 'prepare' });
    expect(levelOf(PIN, lent)).toBe('edit');
    expect(levelOf(booth, lent)).toBe('edit');
    expect(levelOf(person('ben'), lent)).toBeUndefined();
    expect(levelOf(PIN, { ...maria, booth: 'view' })).toBe('view');
    expect(levelOf(PIN, church)).toBe('own');
    expect(levelOf(booth, church)).toBe('own');
    // someone with Decks only edits what is everyone's, and does not delete it; an admin may
    expect(levelOf(person('ben'), church)).toBe('edit');
    expect(levelOf(person('ben', { admin: true }), church)).toBe('own');
    // without Decks, a share with everyone in Decks gives nothing
    expect(levelOf(booth, { ...maria, everyone: 'edit' })).toBeUndefined();
  });

  it('shares add up: a person, their teams, everyone', () => {
    const g: Grants = { ...maria, users: { ben: 'view' }, teams: { youth: 'edit' }, everyone: 'view' };
    expect(levelOf(person('ben'), g)).toBe('view');
    expect(levelOf(person('ben', { teams: ['youth'] }), g)).toBe('edit');
    expect(levelOf(person('ann', { teams: ['choir'] }), g)).toBe('view');
    expect(levelOf(PIN, g)).toBe('view');
    expect(accessOf(person('ben', { teams: ['youth', 'choir'] }), g)).toEqual({
      can: 'edit',
      owner: { id: 'maria', name: 'Maria' },
      everyone: 'view',
      teams: ['youth'],
    });
    // whom else it is shared with is the owner's to know, in the Share window
    expect(JSON.stringify(accessOf(person('ben'), g))).not.toContain('youth');
  });

  it('its owner is told that people or teams have it, nobody else is', () => {
    const own = accessOf(person('maria'), { ...maria, users: { ben: 'view' } });
    expect(own).toEqual({ can: 'own', owner: { id: 'maria', name: 'Maria' }, mine: true, shared: true });
    expect(accessOf(person('maria'), { ...maria, teams: { youth: 'view' } })?.shared).toBe(true);
    expect(accessOf(person('maria'), maria)?.shared).toBeUndefined();
    expect(
      accessOf(person('ben'), { ...maria, users: { ben: 'view', ann: 'view' } })?.shared,
    ).toBeUndefined();
  });

  it('songs are not listed in Decks', () => {
    const song: Grants = { booth: 'edit', song: true };
    expect(levelOf(person('ben', { booth: 'run' }), song, 'decks')).toBeUndefined();
    expect(levelOf(person('ben', { booth: 'run' }), song, 'booth')).toBe('own');
    expect(levelOf(person('ben'), song)).toBeUndefined();
  });

  it('media kept with a deck is seen by whoever sees a deck that names it', () => {
    const held: Grants = { ...maria, held: true, for: [{ ...maria, booth: 'edit' }] };
    expect(levelOf(PIN, held)).toBe('view');
    expect(levelOf(PIN, { ...held, for: [maria] })).toBeUndefined();
    expect(levelOf(person('maria'), held)).toBe('own');
    expect(levelOf(person('ruth', { admin: true }), held)).toBeUndefined();
  });

  it('whose a new thing is', () => {
    const p = (o: Partial<Person>): Principal => ({
      kind: 'session',
      role: 'edit',
      sessionId: 's',
      cap: 'full',
      person: {
        id: 'ben',
        name: 'Ben',
        email: '',
        decks: true,
        booth: 'none',
        admin: false,
        teams: [],
        ...o,
      },
    });
    const mine: Maker = { owner: 'ben', booth: false, everyone: false };
    const booths: Maker = { owner: null, booth: true, everyone: false };
    expect(makerOf(p({}), 'decks')).toEqual(mine);
    // an app that forgot to say which it is makes a private thing
    expect(makerOf(p({ booth: 'run' }), undefined)).toEqual(mine);
    expect(makerOf(p({ booth: 'run' }), 'booth')).toEqual(booths);
    // saying Booth without having it does not make something the church's
    expect(makerOf(p({}), 'booth')).toEqual(mine);
    const pin = { kind: 'session', role: 'operate', sessionId: 's', cap: 'full' } as const;
    expect(makerOf(pin, 'booth')).toEqual(booths);
    expect(makerOf(pin, 'decks')).toEqual({ ...booths, everyone: true });
  });

  it('notices who loses', () => {
    expect(coversGrants({ ...maria, booth: 'edit' }, maria)).toBe(true);
    expect(coversGrants(maria, { ...maria, booth: 'view' })).toBe(false);
    expect(coversGrants({ ...maria, booth: 'view' }, { ...maria, booth: 'edit' })).toBe(false);
    expect(coversGrants({ owner: 'ben' }, maria)).toBe(false);
    expect(coversGrants({ owner: 'ben', users: { maria: 'edit' } }, maria)).toBe(true);
    expect(
      coversGrants({ ...maria, teams: { a: 'edit' } }, { ...maria, teams: { a: 'edit', b: 'view' } }),
    ).toBe(false);
  });
});

describe('the strings of a JSON text', () => {
  it('are all found, whatever stands beside them', () => {
    const v = {
      'a b': 'two words',
      t: 'say "id1" \\',
      x: ['id2', { y: '', 'k\\"': 'id3' }],
      long: 'z'.repeat(300),
    };
    const got = stringsIn(JSON.stringify(v));
    for (const id of ['id2', 'id3', 'a b', 't', 'x']) expect(got).toContain(id);
    expect([...got].some((s) => s.includes('zzz'))).toBe(false);
    expect([...stringsIn('"unfinished')]).toEqual([]);
    expect([...stringsIn('"a","b\\\\","c"')]).toEqual(['a', 'b\\\\', 'c']);
  });
});

describe('the records', () => {
  let db: DB;
  let lib: Library;
  let access: AccessStore;
  let sent: Change[];
  const open = (accounts = true) => {
    lib = new Library(db, { timeZone: 'UTC', accounts });
    access = lib.access;
    lib.onChange((c) => sent.push(...c));
  };
  const as = <T>(m: Maker, fn: () => T): T => makerScope.run(m, fn);
  const MARIA: Maker = { owner: 'maria', booth: false, everyone: false };
  const BOOTH: Maker = { owner: null, booth: true, everyone: false };
  const deck = (m: Maker, o: Partial<Presentation> = {}): Presentation => {
    const p = as(m, () =>
      lib.savePresentation(
        {
          id: newId(),
          rev: 1,
          title: 'Sermon draft',
          kind: 'slides',
          sections: [{ id: newId(), label: 'Slides', short: 'S', slides: [lyricSlide('Grace')] }],
          ...o,
        } as Presentation,
        { create: true },
      ),
    );
    lib.emit([{ kind: 'presentation', id: p.id, rev: p.rev, entity: p }]);
    return p;
  };
  const folder = (m: Maker, parentId?: string) => {
    const f = as(m, () =>
      lib.folders.insert({ id: newId(), name: 'Youth', ...(parentId ? { parentId } : {}) }),
    );
    lib.emit([{ kind: 'folder', id: f.id, rev: f.rev, entity: f }]);
    return f;
  };
  const media = (m: Maker, hash = 'a'.repeat(64)) => {
    lib.addFile({ hash, bytes: 1, mime: 'image/png', path: `media/${hash}` });
    return as(m, () =>
      lib.media.insert({
        id: newId(),
        name: 'photo.png',
        kind: 'image',
        original: { hash, bytes: 1, mime: 'image/png', path: `media/${hash}` },
        state: 'ready',
      } as never),
    );
  };
  const maria = person('maria');
  const ben = person('ben');

  beforeEach(() => {
    db = openDb(':memory:');
    sent = [];
    open();
    db.prepare(
      `INSERT INTO users (id, name, email, decks, created_at) VALUES ('maria', 'Maria', 'm@example.org', 1, 0)`,
    ).run();
  });
  afterEach(() => db.close());

  it('refuses to make an item without knowing whose it is', () => {
    expect(() => lib.folders.insert({ id: newId(), name: 'x' })).toThrow(/no maker/);
    // and the row did not stay behind
    expect(lib.folders.list()).toEqual([]);
  });

  it('a snapshot holds what its reader may see, and what each thing is to them', () => {
    const mine = deck(MARIA);
    const church = deck(BOOTH, { title: 'Announcements' });
    const song = deck(BOOTH, { title: 'Song', kind: 'song' });
    const snap = (viewer: Viewer, app?: 'booth' | 'decks') => {
      const s = lib.snapshot({ withTokens: false, viewer, app });
      return s.presentations.map((p) => p.id).sort();
    };
    expect(snap(maria)).toEqual([mine.id]);
    expect(snap(ben)).toEqual([]);
    expect(snap(PIN)).toEqual([church.id, song.id].sort());
    expect(snap(PIN, 'decks')).toEqual([church.id]);
    expect(lib.snapshot({ withTokens: false, viewer: maria }).access?.presentations[mine.id]).toEqual({
      can: 'own',
      mine: true,
      owner: { id: 'maria', name: 'Maria' },
    });
    const all = lib.snapshot({ withTokens: false });
    expect(all.presentations.length).toBe(3);
    expect(all.access).toBeUndefined();
    // Decks only: no playlists, no outputs
    const decks = lib.snapshot({ withTokens: false, viewer: ben });
    expect(decks.settings.outputs).toEqual([]);
    expect(decks.settings.general).toEqual(all.settings.general);
  });

  it('sharing tells who gains, and ends old copies when someone loses', () => {
    const d = deck(MARIA);
    const before = lib.seq();
    sent.length = 0;
    access.share('presentation', d.id, { kind: 'user', id: 'ben' }, 'view');
    lib.emit([]);
    expect(sent).toMatchObject([{ kind: 'presentation', id: d.id, was: { owner: 'maria' } }]);
    expect(levelOf(ben, sent[0]!.grants)).toBe('view');
    expect(levelOf(ben, sent[0]!.was)).toBeUndefined();
    // ben's older copy is patched: he gained
    expect(lib.changesSince(before, { withTokens: false, viewer: ben })?.changes).toMatchObject([
      { id: d.id, access: { can: 'view' } },
    ]);
    const had = lib.seq();
    access.share('presentation', d.id, { kind: 'user', id: 'ben' }, null);
    lib.emit([]);
    expect(levelOf(ben, sent.at(-1)!.was)).toBe('view');
    expect(levelOf(ben, sent.at(-1)!.grants)).toBeUndefined();
    // his older copy still holds the deck: read in full, not patched
    expect(lib.changesSince(had, { withTokens: false, viewer: ben })).toBeUndefined();
    expect(lib.changesSince(lib.seq(), { withTokens: false, viewer: ben })?.changes).toEqual([]);
  });

  it('a stranger’s changes do not name what they may not see, deleted or not', () => {
    const from = lib.seq();
    const d = deck(MARIA);
    const gone = deck(MARIA);
    lib.presentations.delete(gone.id);
    lib.emit([{ kind: 'presentation', id: gone.id, deleted: true }]);
    expect(levelOf(maria, sent.at(-1)!.grants)).toBe('own');
    const res = lib.changesSince(from, { withTokens: false, viewer: ben });
    expect(JSON.stringify(res)).not.toContain(d.id);
    expect(JSON.stringify(res)).not.toContain(gone.id);
    expect(lib.changesSince(from, { withTokens: false, viewer: maria })?.changes).toMatchObject([
      { id: d.id },
      { id: gone.id, deleted: true },
    ]);
  });

  it('a folder’s shares reach everything inside, and moving a deck changes who sees it', () => {
    const top = folder(MARIA);
    const sub = folder(MARIA, top.id);
    const d = deck(MARIA, { folderId: sub.id });
    sent.length = 0;
    access.share('folder', top.id, { kind: 'team', id: 'youth' }, 'edit');
    lib.emit([]);
    const youth = person('ben', { teams: ['youth'] });
    expect(sent.map((c) => c.id).sort()).toEqual([top.id, sub.id, d.id].sort());
    for (const c of sent) expect(levelOf(youth, c.grants)).toBe('edit');
    // someone else's deck in it: the folder's owner may change it, the deck's owner owns it
    const guest = deck({ owner: 'ben', booth: false, everyone: false }, { folderId: sub.id });
    expect(access.level(maria, 'presentation', guest.id)).toBe('edit');
    expect(access.level(person('ben'), 'presentation', guest.id)).toBe('own');
    sent.length = 0;
    const moved = lib.savePresentation({ ...lib.presentations.must(d.id), folderId: undefined }, {});
    lib.emit([{ kind: 'presentation', id: d.id, rev: moved.rev, entity: moved }]);
    expect(levelOf(youth, sent[0]!.was)).toBe('edit');
    expect(levelOf(youth, sent[0]!.grants)).toBeUndefined();
  });

  it('a folder that is its own grandparent does not hang the rule', () => {
    const a = folder(MARIA);
    const b = folder(MARIA, a.id);
    lib.folders.update(a.id, { ...a, parentId: b.id });
    expect(access.level(maria, 'folder', a.id)).toBe('own');
    access.share('folder', a.id, { kind: 'booth' }, 'view');
    expect(access.level(PIN, 'folder', b.id)).toBe('view');
  });

  it('a file opens only for someone who may see what names it', () => {
    const h = 'b'.repeat(64);
    const m = media(MARIA, h);
    expect(access.mayOpenFile(maria, h)).toBe(true);
    expect(access.mayOpenFile(PIN, h)).toBe(false);
    const d = deck(MARIA);
    const withPhoto = lib.savePresentation(
      {
        ...lib.presentations.must(d.id),
        sections: [{ ...d.sections[0]!, slides: [photoSlide(m.id)] }],
      } as never,
      {},
    );
    access.share('presentation', d.id, { kind: 'booth' }, 'edit');
    sent.length = 0;
    lib.emit([{ kind: 'presentation', id: d.id, rev: withPhoto.rev, entity: withPhoto }]);
    expect(access.mayOpenFile(PIN, h)).toBe(true);
    // Booth is told of the photo with the deck, and may look at it only
    expect(levelOf(PIN, sent.find((c) => c.id === m.id)?.grants)).toBe('view');
    // gone from the deck, it still shows in the deck's history
    const without = lib.savePresentation({ ...withPhoto, sections: d.sections }, {});
    lib.emit([{ kind: 'presentation', id: d.id, rev: without.rev, entity: without }]);
    expect(access.level(PIN, 'media', m.id)).toBeUndefined();
    expect(access.mayOpenFile(PIN, h)).toBe(true);
    // what someone just sent is theirs to open and name
    const sentFile = 'c'.repeat(64);
    lib.addFile({ hash: sentFile, bytes: 1, mime: 'image/png', path: 'media/c' });
    expect(access.mayOpenFile(ben, sentFile)).toBe(false);
    access.uploaded(ben, sentFile);
    expect(access.mayOpenFile(ben, sentFile)).toBe(true);
    expect(access.mayOpenFile(maria, sentFile)).toBe(false);
  });

  it('a deck may not name what its editor may not see', () => {
    const h = 'd'.repeat(64);
    const m = media(MARIA, h);
    const json = JSON.stringify({ sections: [photoSlide(m.id)] });
    expect(access.mayNotName(ben, json)).toEqual([m.id]);
    expect(access.mayNotName(ben, JSON.stringify({ ref: h }))).toEqual([h]);
    expect(access.mayNotName(maria, json)).toEqual([]);
    // an id nobody has is no news
    expect(access.mayNotName(ben, JSON.stringify({ mediaId: newId() }))).toEqual([]);
    // a file nobody has is answered like one somebody has: the difference would tell which files are here
    expect(access.mayNotName(ben, JSON.stringify({ ref: 'e'.repeat(64) }))).toEqual(['e'.repeat(64)]);
  });

  it('everything from before accounts is the church’s, and a second start changes nothing', () => {
    db.close();
    db = openDb(':memory:');
    open(false);
    const d = deck(BOOTH);
    const song = deck(BOOTH, { kind: 'song' });
    db.exec(`DELETE FROM owners; DELETE FROM shares; DELETE FROM deck_names_done;`);
    open();
    expect(lib.unowned).toBe(0);
    expect(access.grants('presentation', d.id)).toEqual({ booth: 'edit', everyone: 'edit' });
    expect(access.grants('presentation', song.id)).toEqual({ booth: 'edit', song: true });
    expect(access.marked()).toBe(false);
  });

  it('the first private deck keeps older builds out, and accounts off keeps it closed', () => {
    deck(BOOTH);
    expect(access.marked()).toBe(false);
    const d = deck(MARIA);
    expect(access.marked()).toBe(true);
    expect(() => refuseNewerDb(db, LIBRARY_FORMAT - 1)).toThrow(/newer ordo/);
    expect(() => refuseNewerDb(db)).not.toThrow();
    db.prepare(`UPDATE meta SET value = 'what' WHERE key = ?`).run(NEEDS_FORMAT);
    expect(() => refuseNewerDb(db)).toThrow(/newer ordo/);
    // accounts switched off: the private deck does not open for a PIN
    open(false);
    expect(access.on).toBe(true);
    const pin = access.viewer({ kind: 'session', role: 'operate', sessionId: 's', cap: 'full' });
    expect(access.level(pin, 'presentation', d.id)).toBeUndefined();
    // a row lost from a library with private decks is a fault: closed, never the church's
    db.prepare(`DELETE FROM owners WHERE id = ?`).run(d.id);
    open();
    expect(lib.unowned).toBe(1);
    expect(access.level(maria, 'presentation', d.id)).toBeUndefined();
  });
});

/** A slide with one picture on it. */
function photoSlide(mediaId: string) {
  const s = lyricSlide('x');
  return { ...s, backgroundMediaId: mediaId };
}
