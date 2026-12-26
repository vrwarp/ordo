/**
 * The records of access where a review found them wanting (design/34 §4 and §6), by the hub's answers, in one process and in
 * two: a deleted folder's id, slide files of older versions, songs that nobody finds, and whose a job is. The records by
 * themselves are access.test.ts's.
 */
import { newId, type Presentation } from '@ordo/domain';
import { buildDeck, solid, sp } from '@ordo/pptx-scene/test-util.ts';
import type { Job, LibrarySnapshot, SharesRes } from '@ordo/protocol';
import Database from 'better-sqlite3';
import JSZip from 'jszip';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobQueue } from '../src/jobs.ts';
import { makerScope } from '../src/reqctx.ts';
import {
  ACCOUNTS_ON,
  addPerson,
  addTeam,
  type PersonClient,
  pinIn,
  placeOf,
  signIn,
} from './accounts-helpers.ts';
import { type Client, startHub, tempDir } from './helpers.ts';
import { refusal } from './phones-helpers.ts';
import { waitJob } from './pptx-helpers.ts';
import { bigSlide, fullOf, uploadSlideFile } from './prerender-helpers.ts';
import { type AnyHub, closeHub, deckOf, libraryOf, MODES } from './private-world.ts';

const make = (c: Client, o: Record<string, unknown> = {}) =>
  c.json<Presentation>('/presentations', { method: 'POST', json: { ...deckOf('A deck'), ...o } });
const folder = (c: Client, o: Record<string, unknown> = {}) =>
  c.json<{ id: string; rev: number }>('/folders', { method: 'POST', json: { name: 'A folder', ...o } });
const answer = async (c: Client, path: string, method = 'GET', json?: unknown) => {
  const res = await c.fetch(path, { method, ...(json !== undefined ? { json } : {}) });
  return res.ok ? { status: res.status } : { status: res.status, ...(await refusal(res)) };
};
const share = (c: Client, id: string, w: object, can: 'view' | 'edit' | null, kind = 'presentations') =>
  c.json<SharesRes>(`/${kind}/${id}/shares`, { method: 'PUT', json: { with: w, can } });
const BOOTH = { kind: 'booth' } as const;
const EVERYONE = { kind: 'everyone' } as const;
const user = (p: { id: string }) => ({ kind: 'user' as const, id: p.id });

for (const [mode, start] of MODES)
  describe(`the records of access: ${mode}`, () => {
    let h: AnyHub;
    let maria: PersonClient;
    let emil: PersonClient;
    let ruth: PersonClient;
    let ben: PersonClient;
    let pin: Client;
    let inDecks: Client;
    beforeAll(async () => {
      h = await start();
      maria = addPerson(h, { name: 'Maria', booth: 'prepare' });
      emil = addPerson(h, { name: 'Emil' });
      ruth = addPerson(h, { name: 'Ruth', admin: true });
      ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
      pin = await pinIn(h, 'booth');
      inDecks = await pinIn(h, 'decks');
    });
    afterAll(() => closeHub(h));
    const access = () => libraryOf(h).lib.access;
    const jobs = (): JobQueue => ('base' in h ? h.lib.jobs : h.jobs);
    /** Does Booth list it, or its owner in Decks? */
    const listed = async (id: string) => {
      const snap = (c: Client) => c.json<LibrarySnapshot>('/library/snapshot');
      const has = (s: LibrarySnapshot) => s.presentations.some((p) => p.id === id);
      const hers = await snap(maria);
      return { booth: has(await snap(pin)), maria: has(hers) && hers.access?.presentations[id]?.can };
    };

    it('nobody makes a folder again that a deck still lies in, its former owner and Booth neither', async () => {
      const f = await folder(emil);
      await share(emil, f.id, user(maria), 'edit', 'folders');
      const d = await make(maria, { folderId: f.id });
      expect((await answer(emil, `/presentations/${d.id}`)).status).toBe(200);
      await emil.fetch(`/folders/${f.id}`, { method: 'DELETE' });
      const church = await folder(ben);
      const inIt = await make(maria, { folderId: church.id });
      await pin.fetch(`/folders/${church.id}`, { method: 'DELETE' });
      for (const [id, deck] of [
        [f.id, d.id],
        [church.id, inIt.id],
      ])
        for (const c of [emil, ruth, ben, pin]) {
          expect(await answer(c, '/folders', 'POST', { id, name: 'Mine now' })).toMatchObject({
            status: 409,
          });
          expect((await answer(c, `/presentations/${deck}`)).status).toBe(404);
        }
      // the deck itself is saved as before, and may leave
      const saved = await maria.json<Presentation>(`/presentations/${d.id}`, {
        method: 'PUT',
        json: { ...d, title: 'Later' },
      });
      expect(saved.folderId).toBe(f.id);
      // a folder that is still there is renamed and moved as ever
      const g = await folder(maria);
      await make(maria, { folderId: g.id });
      const top = await folder(maria);
      const moved = { name: 'Renamed', parentId: top.id, rev: g.rev };
      expect((await answer(maria, `/folders/${g.id}`, 'PUT', moved)).status).toBe(200);
    });

    it('the slide files of a version from before accounts open with the deck, and with nothing else', async () => {
      const full = fullOf(bigSlide('old', 300, `Old ${mode}`));
      await uploadSlideFile(maria, full.pages);
      const section = { ...deckOf('x').sections[0]!, slides: [full.standIn] };
      const d = await make(maria, { sections: [section], arrangements: [] });
      await share(maria, d.id, user(emil), 'edit');
      const now = await maria.json<Presentation>(`/presentations/${d.id}`, {
        method: 'PUT',
        json: { ...d, sections: deckOf('y').sections },
      });
      // as the first start with accounts leaves it: only what the current version names is recorded
      libraryOf(h).lib.db.prepare(`DELETE FROM deck_names WHERE deck = ? AND now = 0`).run(d.id);
      const files = [full.name, ...full.pages.pages.map((p) => p.name)];
      for (const f of files) {
        expect((await emil.fetch(`/files/${f}`)).status, f).toBe(200);
        for (const c of [pin, ruth, ben]) expect((await c.fetch(`/files/${f}`)).status).toBe(404);
      }
      // a slide taken from the old version is saved into the deck again
      const back = { ...now, sections: [...now.sections, { ...section, id: newId() }] };
      expect(await answer(emil, `/presentations/${d.id}`, 'PUT', back)).toMatchObject({ status: 200 });
    });

    describe('a song is always in Booth', () => {
      const toSong = (c: Client, p: Presentation) =>
        answer(c, `/presentations/${p.id}`, 'PUT', { ...p, kind: 'song' });
      const always = { status: 409, code: 'last_share' };

      it('a deck Booth does not have becomes none', async () => {
        const d = await make(maria);
        expect(await toSong(ruth, { ...d })).toMatchObject({ status: 404 });
        expect(await toSong(maria, d)).toMatchObject({ status: 400, code: 'booths_own' });
        await share(maria, d.id, BOOTH, 'edit');
        expect(await toSong(maria, d)).toMatchObject({ status: 200 });
        expect(await listed(d.id)).toEqual({ booth: true, maria: 'view' });
      });

      it('a church song that everyone had as a deck stays in Booth', async () => {
        const d = await make(inDecks);
        expect(await toSong(pin, d)).toMatchObject({ status: 200 });
        for (const c of [pin, ben, maria])
          expect(
            await answer(c, `/presentations/${d.id}/shares`, 'PUT', { with: BOOTH, can: null }),
          ).toMatchObject({
            ...always,
            message: 'A song is always in Booth. Turn it back into slides first.',
          });
        // slides again, it still lives there
        const p = await pin.json<Presentation>(`/presentations/${d.id}`);
        expect((await answer(pin, `/presentations/${d.id}`, 'PUT', { ...p, kind: 'slides' })).status).toBe(
          200,
        );
        expect(
          await answer(ben, `/presentations/${d.id}/shares`, 'PUT', { with: BOOTH, can: null }),
        ).toMatchObject({ ...always, message: expect.stringContaining('lives in Booth') });
      });

      it('one that Booth had by its folder stays when it leaves the folder, or the folder leaves Booth', async () => {
        const f = await folder(ben);
        const church = await make(inDecks, { folderId: f.id });
        expect(await toSong(pin, church)).toMatchObject({ status: 200 });
        const p = await pin.json<Presentation>(`/presentations/${church.id}`);
        expect(
          (await answer(pin, `/presentations/${p.id}`, 'PUT', { ...p, folderId: undefined })).status,
        ).toBe(200);
        expect((await listed(church.id)).booth).toBe(true);

        const g = await folder(maria);
        await share(maria, g.id, BOOTH, 'view', 'folders');
        const hers = await make(maria, { folderId: g.id });
        expect(await toSong(maria, hers)).toMatchObject({ status: 200 });
        await share(maria, g.id, BOOTH, null, 'folders');
        expect(await listed(hers.id)).toEqual({ booth: true, maria: 'view' });
        // no more than Booth had before
        expect(
          await answer(pin, `/presentations/${hers.id}/shares`, 'PUT', { with: BOOTH, can: null }),
        ).toMatchObject({ ...always, message: expect.stringContaining('Someone who can edit it') });
      });

      it('a person’s song is taken out by nobody, its owner neither, until it is slides again', async () => {
        const d = await make(maria);
        await share(maria, d.id, BOOTH, 'edit');
        expect(await toSong(maria, d)).toMatchObject({ status: 200 });
        for (const c of [pin, ben, maria])
          expect(
            await answer(c, `/presentations/${d.id}/shares`, 'PUT', { with: BOOTH, can: null }),
          ).toMatchObject(always);
        expect(await listed(d.id)).toEqual({ booth: true, maria: 'view' });
        const p = await maria.json<Presentation>(`/presentations/${d.id}`);
        expect((await answer(maria, `/presentations/${d.id}`, 'PUT', { ...p, kind: 'slides' })).status).toBe(
          200,
        );
        expect(await listed(d.id)).toEqual({ booth: true, maria: 'own' });
        await share(pin, d.id, BOOTH, null);
        expect(await listed(d.id)).toEqual({ booth: false, maria: 'own' });
      });
    });

    describe('jobs', () => {
      /** A job of these tests' own, queued as this person's or Booth's request would. */
      const queue = (
        owner: string | null,
        payload: Record<string, unknown>,
        run: () => Promise<unknown> = async () => ({}),
      ) => {
        const kind = `test-${newId()}`;
        jobs().register(kind, run);
        return makerScope.run({ owner, booth: !owner, everyone: false }, () => jobs().enqueue(kind, payload));
      };
      const ended = async (id: string): Promise<Job> => {
        await expect.poll(() => jobs().get(id).state).toMatch(/done|failed/);
        return jobs().get(id);
      };
      const sees = async (c: Client, id: string) => (await c.fetch(`/jobs/${id}`)).status === 200;

      it('one on a deck is seen by whoever has the deck, for as long as they have it', async () => {
        const d = await make(maria);
        // the owner's own request from the Booth app
        const own = await ended(queue(null, { presentationId: d.id }).id);
        expect(await sees(ben, own.id)).toBe(false);
        expect(await sees(pin, own.id)).toBe(false);
        expect(await sees(maria, own.id)).toBe(true);
        await share(maria, d.id, BOOTH, 'edit');
        const booths = await ended(queue(null, { presentationId: d.id }).id);
        const list = async (c: Client) => (await c.json<Job[]>('/jobs')).map((j) => j.id);
        expect(await list(ben)).toContain(booths.id);
        await share(maria, d.id, BOOTH, null);
        expect(await list(ben)).not.toContain(booths.id);
        expect(await sees(pin, booths.id)).toBe(false);
        expect(await list(maria)).toContain(booths.id);
        // the deck gone, its job is not Booth's again
        await maria.fetch(`/presentations/${d.id}`, { method: 'DELETE' });
        expect(await sees(pin, booths.id)).toBe(false);
        expect(await sees(maria, booths.id)).toBe(true);
        // a church deck's is Booth's as before
        const church = await make(ben);
        expect(await sees(pin, (await ended(queue(null, { presentationId: church.id }).id)).id)).toBe(true);
      });

      /** An import that waits before it stores its deck. */
      const heldImport = (owner: string) => {
        const { lib } = libraryOf(h);
        const p = deckOf('Imported');
        let go = () => {};
        const gate = new Promise<void>((r) => (go = r));
        const job = queue(owner, {}, async () => {
          await gate;
          const saved = lib.savePresentation(p, { create: true });
          lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
          return { presentationId: saved.id };
        });
        return { id: job.id, deck: p.id, go };
      };
      const running = (id: string) => expect.poll(() => jobs().get(id).state).toBe('running');

      it('an import whose owner is handed over and removed meanwhile makes the new owner’s deck', async () => {
        const greta = addPerson(h, { name: 'Greta' });
        const job = heldImport(greta.id);
        await running(job.id);
        await ruth.json(`/people/${greta.id}/hand-over`, { method: 'POST', json: { to: emil.id } });
        expect((await ruth.fetch(`/people/${greta.id}`, { method: 'DELETE' })).status).toBe(204);
        job.go();
        expect((await ended(job.id)).state).toBe('done');
        expect(access().ownerOf('presentation', job.deck)).toBe(emil.id);
        expect((await emil.fetch(`/presentations/${job.deck}`)).status).toBe(200);
      });

      it('an import whose owner is removed meanwhile fails, and leaves no deck behind', async () => {
        const greta = addPerson(h, { name: 'Greta' });
        const job = heldImport(greta.id);
        await running(job.id);
        expect((await ruth.fetch(`/people/${greta.id}`, { method: 'DELETE' })).status).toBe(204);
        job.go();
        expect((await ended(job.id)).state).toBe('failed');
        expect(libraryOf(h).lib.presentations.has(job.deck)).toBe(false);
      });
    });

    it('a share waits for a sign-in that is written meanwhile, and the sign-in for the share', async () => {
      const f = await folder(maria);
      await make(maria, { folderId: f.id });
      const youth = addTeam(h, 'Youth');
      const other = new Database(join(libraryOf(h).cfg.dataDir, 'ordo.db'), { timeout: 0 });
      const store = access();
      const real = store.rememberTree.bind(store);
      let wrote = 0;
      // between what the share reads and what it writes, the other process would write
      store.rememberTree = (...a) => {
        real(...a);
        try {
          other.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('test', 'x')`).run();
          wrote++;
        } catch {
          // it waits its turn
        }
      };
      try {
        expect(
          await answer(maria, `/folders/${f.id}/shares`, 'PUT', {
            with: { kind: 'team', id: youth },
            can: 'edit',
          }),
        ).toEqual({ status: 200 });
        expect(wrote).toBe(0);
      } finally {
        store.rememberTree = real;
        other.close();
      }
    });
  });

describe('accounts turned on later, and off again', () => {
  const PINNED = { devPin: '111111:222222' };

  it('a folder deleted before accounts is not made again by a stranger who knew its id', async () => {
    const dataDir = tempDir();
    let h = await startHub({ dataDir, ...PINNED });
    const booth = await pinIn(h, 'booth');
    const f = await folder(booth);
    const d = await make(booth, { folderId: f.id });
    await booth.fetch(`/folders/${f.id}`, { method: 'DELETE' });
    await h.cleanup();

    h = await startHub({ dataDir, accounts: ACCOUNTS_ON, ...PINNED });
    const maria = addPerson(h, { name: 'Maria' });
    const emil = addPerson(h, { name: 'Emil' });
    const ruth = addPerson(h, { name: 'Ruth', admin: true });
    expect((await emil.json<Presentation>(`/presentations/${d.id}`)).folderId).toBe(f.id);
    await ruth.json(`/presentations/${d.id}/owner`, { method: 'PUT', json: { to: maria.id } });
    await share(maria, d.id, EVERYONE, null);
    await share(maria, d.id, BOOTH, null);
    expect((await answer(emil, '/folders', 'POST', { id: f.id, name: 'Mine now' })).status).toBe(409);
    expect((await answer(emil, `/presentations/${d.id}`)).status).toBe(404);
    await h.cleanup();
  });

  it('an import that waited while accounts were turned on makes the church’s deck', async () => {
    const dataDir = tempDir();
    let h = await startHub({ dataDir, ...PINNED });
    // the hub stops before it began: a stand-in here, the import after the restart
    h.jobs.register('pptx-native', async () => ({}));
    const zip = new JSZip();
    const shapes = sp({ id: 2, x: 0, y: 0, cx: 360_000, cy: 360_000, fill: solid('336699') });
    for (const [k, v] of buildDeck({ slides: [{ shapes }] })) zip.file(k, v);
    const form = new FormData();
    form.append('file', new Blob([(await zip.generateAsync({ type: 'uint8array' })) as never]), 'Old.pptx');
    const job = await (await pinIn(h, 'decks')).json<Job>('/import/document', { method: 'POST', body: form });
    await waitJob(h, job.id);
    h.db.prepare(`UPDATE jobs SET state = 'queued', result = NULL WHERE id = ?`).run(job.id);
    await h.cleanup();

    h = await startHub({ dataDir, accounts: ACCOUNTS_ON, ...PINNED });
    const again = await waitJob(h, job.id);
    expect(again.state, again.error).toBe('done');
    const { presentationId } = again.result as { presentationId: string };
    const pin = await pinIn(h, 'booth');
    expect((await answer(pin, `/presentations/${presentationId}`)).status).toBe(200);
    expect((await answer(pin, `/jobs/${job.id}`)).status).toBe(200);
    expect(h.lib.access.church('presentation', presentationId)).toBe(true);
    await h.cleanup();
  });

  it('a first deck that lost its place in Booth stays closed to the edit PIN', async () => {
    const dataDir = tempDir();
    let h = await startHub({ dataDir, accounts: ACCOUNTS_ON, ...PINNED });
    const maria = addPerson(h, { name: 'Maria' });
    const f = await folder(maria);
    await share(maria, f.id, BOOTH, 'edit', 'folders');
    h.lib.db.prepare(`DELETE FROM meta WHERE key = 'needs_format'`).run();
    const d = await make(maria, { folderId: f.id });
    expect(h.lib.access.marked()).toBe(false);
    await signIn(h, maria.id, 'decks').json(`/presentations/${d.id}`, {
      method: 'PUT',
      json: { ...d, folderId: undefined },
    });
    await h.cleanup();
    h = await startHub({ dataDir, ...PINNED });
    const edit = await pinIn(h, 'decks', '222222');
    expect((await answer(edit, `/presentations/${d.id}`)).status).toBe(404);
    const all = await edit.json<LibrarySnapshot>('/library/snapshot');
    expect(JSON.stringify(all)).not.toContain(d.id);
    expect(placeOf(h).db.prepare(`SELECT COUNT(*) AS n FROM presentations`).get()).toEqual({ n: 1 });
    await h.cleanup();
  });
});
