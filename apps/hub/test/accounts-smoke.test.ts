/** The routes' guards on a hub with accounts, in one process and in two (design/34 §6). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LibrarySnapshot } from '@ordo/protocol';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  pinIn,
  type PersonClient,
} from './accounts-helpers.ts';
import { type Client, song, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';

for (const mode of ['one process', 'two processes'] as const)
  describe(`guards: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let maria: PersonClient;
    let ben: PersonClient;
    let pin: Client;
    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub() : await accountsTwoProcesses();
      maria = addPerson(h, { name: 'Maria' });
      ben = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
      pin = await pinIn(h, 'booth');
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    const make = (c: Client) =>
      c.json<{ id: string; rev: number }>('/presentations', {
        method: 'POST',
        json: { ...song('Draft'), kind: 'slides' },
      });

    it('a deck made in Decks is private: 404 for everyone else, whatever they ask of it', async () => {
      const d = await make(maria);
      expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(200);
      for (const c of [ben, pin]) {
        for (const [method, path] of [
          ['GET', ''],
          ['PUT', ''],
          ['DELETE', ''],
          ['GET', '/revisions'],
          ['GET', '/comments'],
          ['GET', '/links'],
        ]) {
          const res = await c.fetch(`/presentations/${d.id}${path}`, {
            method,
            ...(method === 'PUT' ? { json: {} } : {}),
          });
          expect(res.status, `${method} ${path}`).toBe(404);
          // the same words as for a deck that never was
          const never = await c.fetch(`/presentations/nope${path}`, {
            method,
            ...(method === 'PUT' ? { json: {} } : {}),
          });
          expect(JSON.stringify(await refusal(res)).replaceAll(d.id, 'nope')).toBe(
            JSON.stringify(await refusal(never)),
          );
        }
        const s = await c.json<LibrarySnapshot>('/library/snapshot');
        expect(JSON.stringify(s)).not.toContain(d.id);
      }
    });

    it('a deck made in Booth is Booth’s, and not in Decks', async () => {
      const d = await make(ben);
      const s = await pin.json<LibrarySnapshot>('/library/snapshot');
      expect(s.access?.presentations[d.id]).toEqual({ can: 'team', booth: 'edit' });
      expect((await maria.fetch(`/presentations/${d.id}`)).status).toBe(404);
    });

    it('a person with Decks only has no way to Booth’s routes', async () => {
      for (const p of ['/playlists', '/backup/list', '/diagnostics/export', '/themes/x/revisions'])
        expect((await maria.fetch(p)).status, p).toBe(403);
      // the operate PIN is not an admin here
      expect((await pin.fetch('/backup/list')).status).toBe(403);
    });
  });
