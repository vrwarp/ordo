/** The access rule (access.ts, design/34 §4) and its records: who may open what, and who is told when that changes. */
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
import { type DB, LIBRARY_FORMAT, NEEDS_FORMAT, NOT_PRIVATE, openDb, refuseNewerDb } from '../src/db.ts';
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

  it('a deck lent to Booth can be edited there, not deleted; Booth’s own goes to the trash, and only an admin gives it away', () => {
    const lent: Grants = { ...maria, booth: 'edit' };
    const booth = person('ben', { decks: false, booth: 'prepare' });
    expect(levelOf(PIN, lent)).toBe('edit');
    expect(levelOf(booth, lent)).toBe('edit');
    expect(levelOf(person('ben'), lent)).toBeUndefined();
    expect(levelOf(PIN, { ...maria, booth: 'view' })).toBe('view');
    expect(levelOf(PIN, church)).toBe('team');
    expect(levelOf(booth, church)).toBe('team');
    expect(levelOf({ ...booth, admin: true } as Viewer, church)).toBe('own');
    // someone with Decks only edits what is everyone's, and does not delete it; an admin may
    expect(levelOf(person('ben'), church)).toBe('edit');
    expect(levelOf(person('ben', { admin: true }), church)).toBe('own');
    // without Decks, a share with everyone in Decks gives nothing
    expect(levelOf(booth, { ...maria, everyone: 'edit' })).toBeUndefined();
  });

  it('a team’s deck is its members’ to keep, and its managers’ and admins’ to give away', () => {
    const g: Grants = { owner: 'team:youth', ownerName: 'Youth' };
    expect(levelOf(person('ben', { teams: ['youth'] }), g)).toBe('team');
    expect(levelOf(person('ben', { teams: ['youth'], manages: ['youth'] }), g)).toBe('own');
    expect(levelOf(person('ben', { teams: ['youth', 'choir'], manages: ['choir'] }), g)).toBe('team');
    expect(levelOf(person('ruth', { teams: ['youth'], admin: true }), g)).toBe('own');
    // an admin who is not in it does not see it, and Booth has it only when it is shared
    for (const v of [PIN, NOBODY, person('ann'), person('ruth', { admin: true, booth: 'run' })])
      expect(levelOf(v, g)).toBeUndefined();
    expect(levelOf(person('ben', { teams: ['youth'], booth: 'run' }), g, 'booth')).toBeUndefined();
    expect(levelOf(PIN, { ...g, booth: 'edit' })).toBe('edit');
    expect(accessOf(person('ben', { teams: ['youth'] }), g)).toMatchObject({
      can: 'team',
      share: true,
      owner: { id: 'team:youth', name: 'Youth' },
    });
  });

  it('shares add up: a person, their teams, everyone', () => {
    const g: Grants = { ...maria, users: { ben: 'view' }, teams: { youth: 'edit' }, everyone: 'view' };
    expect(levelOf(person('ben'), g)).toBe('view');
    expect(levelOf(person('ben', { teams: ['youth'] }), g)).toBe('edit');
    expect(levelOf(person('ann', { teams: ['choir'] }), g)).toBe('view');
    expect(levelOf(PIN, g)).toBe('view');
    expect(accessOf(person('ben', { teams: ['youth', 'choir'] }), g)).toEqual({
      can: 'edit',
      share: true,
      owner: { id: 'maria', name: 'Maria' },
      everyone: 'view',
      teams: ['youth'],
    });
    // whom else it is shared with is the owner's to know, in the Share window
    expect(JSON.stringify(accessOf(person('ben'), g))).not.toContain('youth');
  });

  it('whoever may edit it may share it, unless they only have it through Booth, or it is a song', () => {
    const may = (v: Parameters<typeof accessOf>[0], g: Grants) => accessOf(v, g)?.share;
    const ben = person('ben', { booth: 'run' });
    expect(may(ben, { ...maria, users: { ben: 'edit' } })).toBe(true);
    expect(may(ben, { ...maria, users: { ben: 'view' }, booth: 'edit' })).toBeUndefined();
    expect(may(PIN, { ...maria, booth: 'edit' })).toBeUndefined();
    expect(may(PIN, { ...maria, everyone: 'edit' })).toBeUndefined();
    expect(may(person('ben'), { booth: 'edit', song: true, users: { ben: 'edit' } })).toBeUndefined();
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

  it('songs are changed in Booth only, and looked at by everyone with Decks', () => {
    const song: Grants = { booth: 'edit', song: true };
    for (const v of [PIN, person('ben'), person('ben', { booth: 'run' }), person('ruth', { admin: true })])
      expect(levelOf(v, song, 'decks')).toBe('view');
    expect(levelOf(person('ben', { decks: false }), song, 'decks')).toBeUndefined();
    expect(levelOf(person('ben', { decks: false }), song)).toBeUndefined();
    expect(levelOf(person('ben'), song, 'booth')).toBeUndefined();
    // not more by a share: of the folder it lies in, say
    expect(levelOf(person('ben'), { ...song, everyone: 'edit', users: { ben: 'edit' } })).toBe('view');
    expect(levelOf(person('ben', { booth: 'run' }), song, 'booth')).toBe('team');
    expect(levelOf(person('ben'), song)).toBe('view');
    // a person's: Booth has it to change, or else its owner, never none and never both
    const hers: Grants = { ...maria, song: true };
    expect(levelOf(person('maria'), hers, 'decks')).toBe('own');
    expect(levelOf(person('maria'), { ...hers, booth: 'edit' }, 'decks')).toBe('view');
    expect(levelOf(PIN, { ...hers, booth: 'edit' }, 'booth')).toBe('edit');
    for (const v of [PIN, person('ben'), person('ruth', { admin: true, booth: 'run' })])
      for (const app of [undefined, 'decks', 'booth'] as const) expect(levelOf(v, hers, app)).toBeUndefined();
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
    // a song is only looked at in Decks, by everyone there
    expect(coversGrants({ ...church, song: true }, church)).toBe(false);
    expect(coversGrants(church, { ...church, song: true })).toBe(true);
    const booths: Grants = { booth: 'edit' };
    expect(coversGrants(booths, { ...booths, song: true })).toBe(false);
    expect(coversGrants({ ...booths, song: true }, { ...booths, song: true })).toBe(true);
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
    lib.files.addFile({ hash, bytes: 1, mime: 'image/png', path: `media/${hash}` });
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
    expect(snap(maria)).toEqual([mine.id, song.id].sort());
    expect(snap(ben)).toEqual([song.id]);
    expect(snap(PIN)).toEqual([church.id, song.id].sort());
    expect(snap(PIN, 'decks')).toEqual([church.id, song.id].sort());
    expect(lib.snapshot({ withTokens: false, viewer: maria }).access?.presentations[mine.id]).toEqual({
      can: 'own',
      mine: true,
      owner: { id: 'maria', name: 'Maria' },
    });
    const all = lib.snapshot({ withTokens: false });
    expect(all.presentations.length).toBe(3);
    expect(all.access).toBeUndefined();
    // Decks only: no plans, no outputs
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

  it('what a process did not come to tell is told by the next one, once', () => {
    const f = folder(MARIA);
    const d = deck(MARIA, { folderId: f.id });
    access.share('folder', f.id, { kind: 'user', id: 'ben' }, 'view');
    lib.emit([]);
    const had = lib.seq();
    const untold = () => (db.prepare(`SELECT COUNT(*) AS n FROM access_untold`).get() as { n: number }).n;
    expect(untold()).toBe(0);
    // Ended in the moment after the change: nobody heard of it, and the sequence is as it was.
    access.share('folder', f.id, { kind: 'user', id: 'ben' }, null);
    access.notePeople(['ruth']);
    expect(untold()).toBeGreaterThan(1);
    sent = [];
    const notices: unknown[] = [];
    open();
    lib.onChange((_c, _s, n) => notices.push(n));
    // A stored copy of before is not called up to date, also not by a request that comes first.
    expect(lib.changesSince(had, { withTokens: false, viewer: ben })).toBeUndefined();
    // Something else that is told meanwhile takes nothing away.
    lib.emit([]);
    expect(untold()).toBeGreaterThan(1);
    lib.tellUntold();
    const deckTold = sent.filter((c) => c.id === d.id);
    expect(deckTold).toHaveLength(1);
    expect(levelOf(ben, deckTold[0]!.was)).toBe('view');
    expect(levelOf(ben, deckTold[0]!.grants)).toBeUndefined();
    expect(notices).toEqual([undefined, { reload: ['ruth'] }]);
    expect(untold()).toBe(0);
    // Not again at the start after that.
    sent = [];
    open();
    lib.tellUntold();
    expect(sent).toEqual([]);
  });

  it('without accounts nothing is written down', () => {
    db.close();
    db = openDb(':memory:');
    open(false);
    const f = folder(BOOTH);
    access.rememberTree('folder', f.id);
    access.notePeople(['ruth']);
    expect(db.prepare(`SELECT * FROM access_untold`).all()).toEqual([]);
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
    lib.files.addFile({ hash: sentFile, bytes: 1, mime: 'image/png', path: 'media/c' });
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
    expect(() => refuseNewerDb(db, 0)).toThrow(/newer ordo/);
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

  it('a team’s deck keeps out the builds that know only people as owners', () => {
    // As in a library from before its playlists were plans: that mark alone keeps all of them out.
    db.prepare(`DELETE FROM meta WHERE key IN (?, ?)`).run(NEEDS_FORMAT, NOT_PRIVATE);
    deck(MARIA);
    expect(() => refuseNewerDb(db, 1)).not.toThrow();
    deck({ owner: 'team:youth', booth: false, everyone: false });
    expect(() => refuseNewerDb(db, 1)).toThrow(/newer ordo/);
    expect(() => refuseNewerDb(db, LIBRARY_FORMAT)).not.toThrow();
  });

  it('a start moves what only everyone had into Booth, once, and lifts a person’s deck out of its folder', () => {
    const f = folder(EVERYONES);
    const all = deck(EVERYONES);
    const hers = deck(MARIA);
    // as 0.21 left them: no share with Booth, and her deck in the church's folder
    db.prepare(`DELETE FROM shares WHERE with_kind = 'booth'`).run();
    db.prepare(
      `UPDATE presentations SET folder_id = ?1, json = json_set(json, '$.folderId', ?1) WHERE id = ?2`,
    ).run({ 1: f.id, 2: hers.id });
    const seq = lib.seq();
    open();
    expect(lib.changesSince(seq, { withTokens: false, viewer: PIN })).toBeUndefined();
    expect(access.sharesOf('presentation', all.id)).toContainEqual({ with: { kind: 'booth' }, can: 'edit' });
    expect(access.folderOf('presentation', hers.id)).toBeUndefined();
    expect(access.ownerOf('presentation', hers.id)).toBe('maria');
    // Booth and everyone keep it
    expect(access.level(PIN, 'presentation', hers.id)).toBe('edit');
    expect(access.level(ben, 'presentation', hers.id)).toBe('edit');
    lib.emit([]);
    const again = lib.seq();
    open();
    expect(lib.changesSince(again, { withTokens: false, viewer: PIN })?.changes).toEqual([]);
  });

  const EVERYONES: Maker = { owner: null, booth: true, everyone: true };
  const save = (p: Presentation, o: Partial<Presentation>) => {
    const saved = lib.savePresentation({ ...lib.presentations.must(p.id), ...o }, {});
    lib.emit([{ kind: 'presentation', id: p.id, rev: saved.rev, entity: saved }]);
    return saved;
  };

  it('a copy that still lists a deck which became a song is read again in full', () => {
    const d = deck(EVERYONES);
    const had = lib.seq();
    expect(lib.changesSince(had, { withTokens: false, viewer: ben, app: 'decks' })?.changes).toEqual([]);
    save(d, { kind: 'song' });
    expect(lib.changesSince(had, { withTokens: false, viewer: ben, app: 'decks' })).toBeUndefined();
  });

  describe('whatever becomes private in any way marks the library', () => {
    const offAndPin = (id: string, kind: 'presentation' | 'folder' | 'media' = 'presentation') => {
      expect(access.marked()).toBe(true);
      open(false);
      const pin = access.viewer({ kind: 'session', role: 'edit', sessionId: 's', cap: 'full' });
      expect(access.level(pin, kind, id)).toBeUndefined();
    };
    const unmark = () => db.prepare(`DELETE FROM meta WHERE key = ?`).run(NEEDS_FORMAT);
    /** Hers, and Booth's to edit. */
    const lentFolder = () => {
      const f = folder(MARIA);
      access.share('folder', f.id, { kind: 'booth' }, 'edit');
      unmark();
      return f;
    };

    it('a deck that leaves the folder Booth had it by', () => {
      const f = lentFolder();
      const d = deck(MARIA, { folderId: f.id });
      expect(access.marked()).toBe(false);
      save(d, { folderId: undefined });
      offAndPin(d.id);
    });

    it('a deck whose folder is deleted', () => {
      const f = lentFolder();
      const d = deck(MARIA, { folderId: f.id });
      lib.folders.delete(f.id);
      lib.emit([{ kind: 'folder', id: f.id, deleted: true }]);
      offAndPin(d.id);
      unmark();
      open();
      expect(access.marked()).toBe(true);
    });

    it('a folder that leaves the folder Booth had it by', () => {
      const f = lentFolder();
      const sub = folder(MARIA, f.id);
      expect(access.marked()).toBe(false);
      const moved = lib.folders.update(sub.id, { ...sub, parentId: undefined });
      lib.emit([{ kind: 'folder', id: sub.id, rev: moved.rev, entity: moved }]);
      offAndPin(sub.id, 'folder');
    });

    it('a picture kept with no deck, and one that no deck of Booth’s shows any more', () => {
      const m = media(MARIA);
      offAndPin(m.id, 'media');
      unmark();
      open();
      expect(access.marked()).toBe(true);
      const d = deck(EVERYONES);
      const slides = [photoSlide(m.id)];
      const shown = save(d, { sections: [{ ...d.sections[0]!, slides }] } as never);
      unmark();
      open();
      expect(access.marked()).toBe(false);
      save(shown, { sections: d.sections });
      offAndPin(m.id, 'media');
    });

    it('found at the next start, when the hub stopped before it was written down', () => {
      const d = deck(MARIA);
      unmark();
      open();
      offAndPin(d.id);
    });
  });

  it('the id of a folder is spent while a deck or folder still names it, and for good for strangers', () => {
    const f = folder(EVERYONES);
    const sub = folder(EVERYONES, f.id);
    const d = deck(MARIA, { folderId: sub.id });
    const remove = (id: string) => {
      lib.folders.delete(id);
      lib.emit([{ kind: 'folder', id, deleted: true }]);
    };
    remove(f.id);
    remove(sub.id);
    // also with nothing known of the folder: it was deleted before accounts
    db.exec(`DELETE FROM gone_items`);
    for (const v of [PIN, maria, ben]) expect(access.mayMakeAs(v, 'folder', sub.id)).toBe(false);
    save(d, { folderId: undefined });
    expect(access.mayMakeAs(ben, 'folder', sub.id)).toBe(true);
    // the folder inside a folder
    const top = folder(MARIA);
    const inner = folder(MARIA, top.id);
    remove(top.id);
    expect(access.mayMakeAs(maria, 'folder', top.id)).toBe(false);
    lib.folders.update(inner.id, { ...inner, parentId: undefined });
    expect(access.mayMakeAs(maria, 'folder', top.id)).toBe(true);
    expect(access.mayMakeAs(ben, 'folder', top.id)).toBe(false);
    // a hub without accounts makes folders as ever
    expect(access.mayMakeAs(ALL, 'folder', top.id)).toBe(true);
  });

  it('thousands of deletions push out what is known of old decks, never of folders', () => {
    const f = folder(MARIA);
    const d = deck(MARIA);
    lib.folders.delete(f.id);
    lib.presentations.delete(d.id);
    db.transaction(() => {
      const ins = db.prepare(`INSERT INTO gone_items (kind, id, grants, at) VALUES (?, ?, '{}', 0)`);
      for (let i = 0; i < 5000; i++) ins.run(i % 2 ? 'media' : 'folder', `x${i}`);
      for (let i = 0; i < 2600; i++) ins.run('media', `y${i}`);
    })();
    const last = deck(MARIA);
    lib.presentations.delete(last.id);
    expect(access.goneGrants('presentation', last.id)).toBeDefined();
    expect(access.goneGrants('presentation', d.id)).toBeUndefined();
    expect(access.mayMakeAs(ben, 'folder', f.id)).toBe(false);
  });

  it('files of older versions open with the deck, also of versions saved before names were recorded', () => {
    const [head, page, use] = ['1', '2', '3'].map((x) => x.repeat(64)) as [string, string, string];
    const d = deck(BOOTH);
    db.prepare(`INSERT INTO file_refs (presentation_id, hash, first_rev, last_rev) VALUES (?, ?, 1, 1)`).run(
      d.id,
      head,
    );
    db.prepare(`INSERT INTO slide_head_pages (head, pos, page) VALUES (?, 0, ?)`).run(head, page);
    for (const h of [head, page]) {
      expect(access.mayOpenFile(PIN, h)).toBe(true);
      expect(access.mayOpenFile(ben, h)).toBe(false);
      expect(access.mayNotOpen(PIN, [h])).toEqual([]);
    }
    expect(access.mayOpenFile(PIN, use)).toBe(false);
  });

  it('the files of media are known after an insert, a change, a deletion and one that was undone', () => {
    const [a, b, c] = ['4', '5', '6'].map((x) => x.repeat(64)) as [string, string, string];
    const m = media(MARIA, a);
    for (let i = 0; i < 20; i++) media(MARIA, i.toString(16).padStart(64, '7'));
    /** The answers of this store, which must be those of one that reads everything now. */
    const opens = () => {
      const fresh = new Library(db, { timeZone: 'UTC', accounts: true }).access;
      const now = [a, b, c].map((h) => access.mayOpenFile(maria, h));
      expect(now).toEqual([a, b, c].map((h) => fresh.mayOpenFile(maria, h)));
      return now;
    };
    expect(opens()).toEqual([true, false, false]);
    const file = (hash: string) => ({ hash, bytes: 1, mime: 'image/png', path: `media/${hash}` });
    lib.files.addFile(file(b));
    lib.files.addFile(file(c));
    lib.media.update(m.id, { ...m, original: file(b) } as never);
    // one row is read again, not all of them
    const all = db.prepare(`SELECT id, json FROM media`);
    const q = access as unknown as { q(sql: string): unknown };
    const real = q.q.bind(access);
    const read: string[] = [];
    q.q = (sql) => {
      read.push(sql);
      return real(sql);
    };
    expect(access.mayOpenFile(maria, b)).toBe(true);
    expect(read).not.toContain(all.source);
    q.q = real;
    expect(opens()).toEqual([false, true, false]);
    // asked in the middle of a step that is then undone
    expect(() =>
      db.transaction(() => {
        lib.media.update(m.id, { ...m, original: file(c) } as never);
        expect(access.mayOpenFile(maria, c)).toBe(true);
        throw new Error('undone');
      })(),
    ).toThrow('undone');
    expect(opens()).toEqual([false, true, false]);
    lib.media.delete(m.id);
    expect(opens()).toEqual([false, false, false]);
  });

  it('an import that waits when accounts are turned on is the church’s; a job on a deck or a finished one is left', () => {
    db.close();
    db = openDb(':memory:');
    open(false);
    const d = deck(BOOTH);
    const job = (id: string, state: string, payload: object) =>
      db
        .prepare(
          `INSERT INTO jobs (id, kind, class, state, progress, payload, log, created_at, updated_at)
             VALUES (?, 'x', 'light', ?, 0, ?, '[]', '2026-01-01', '2026-01-01')`,
        )
        .run(id, state, JSON.stringify(payload));
    job('waits', 'queued', { hash: 'x' });
    job('ran', 'running', {});
    job('over', 'done', {});
    job('on a deck', 'queued', { presentationId: d.id });
    open();
    expect([...access.visible(PIN, 'job')!.keys()].sort()).toEqual(['ran', 'waits']);
    expect(access.jobMaker('waits', { hash: 'x' })).toEqual(EVERYONES);
    expect(access.jobMaker('on a deck', { presentationId: d.id })).toEqual(EVERYONES);
  });

  it('a start finds the songs that no list shows: a person’s for its owner', () => {
    const lists = (viewer: Viewer, app: 'booth' | 'decks') =>
      lib.snapshot({ withTokens: false, viewer, app }).presentations.map((p) => p.id);
    const f = folder(EVERYONES);
    const church = deck(EVERYONES, { kind: 'song' });
    const inFolder = deck(MARIA, { kind: 'song', folderId: f.id });
    const hers = deck(MARIA, { kind: 'song' });
    db.prepare(`DELETE FROM shares WHERE kind = 'presentation'`).run();
    db.prepare(
      `INSERT INTO shares (kind, id, with_kind, with_id, can) VALUES ('presentation', ?, 'everyone', '', 'edit')`,
    ).run(church.id);
    // Booth has its own whatever the shares say
    expect(lists(PIN, 'booth').sort()).toEqual([church.id, inFolder.id].sort());
    const seq = lib.seq();
    open();
    expect(lists(PIN, 'booth').sort()).toEqual([church.id, inFolder.id].sort());
    // it had them before the start wrote it down too, so there is nothing to tell
    expect(lib.changesSince(seq, { withTokens: false, viewer: PIN })?.changes).toEqual([]);
    // Booth had this one by its folder only
    lib.folders.delete(f.id);
    lib.emit([{ kind: 'folder', id: f.id, deleted: true }]);
    expect(lists(PIN, 'booth')).toContain(inFolder.id);
    // its owner took this one out of Booth, so it is not given to Booth unasked
    expect(lists(PIN, 'booth')).not.toContain(hers.id);
    // Decks has it, and may look at Booth's
    expect(lists(maria, 'decks').sort()).toEqual([church.id, inFolder.id, hers.id].sort());
    expect(levelOf(maria, access.grants('presentation', hers.id), 'decks')).toBe('own');
    expect(levelOf(maria, access.grants('presentation', church.id), 'decks')).toBe('view');
    // and the next start has nothing to do
    lib.emit([]);
    const again = lib.seq();
    open();
    expect(lib.changesSince(again, { withTokens: false, viewer: PIN })?.changes).toEqual([]);
  });

  describe('songs in Decks', () => {
    it('a page from when Decks had none reads the library again, once', () => {
      deck(BOOTH, { kind: 'song' });
      db.prepare(`DELETE FROM meta WHERE key = 'songs_in_decks'`).run();
      const seq = lib.seq();
      const since = (at: number) => lib.changesSince(at, { withTokens: false, viewer: ben, app: 'decks' });
      open();
      expect(since(seq)).toBeUndefined();
      lib.emit([]);
      const again = lib.seq();
      open();
      expect(since(again)?.changes).toEqual([]);
    });

    it('a song that becomes slides of Booth leaves Decks, and its pages are told', () => {
      const s = deck(BOOTH, { kind: 'song' });
      const had = lib.seq();
      save(s, { kind: 'slides' });
      expect(lib.snapshot({ withTokens: false, viewer: ben, app: 'decks' }).presentations).toEqual([]);
      expect(lib.changesSince(had, { withTokens: false, viewer: ben, app: 'decks' })).toBeUndefined();
    });
  });
});

/** A slide with one picture on it. */
function photoSlide(mediaId: string) {
  const s = lyricSlide('x');
  return { ...s, backgroundMediaId: mediaId };
}
