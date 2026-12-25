/**
 * Whose page asks (protocol `HEADER_PERSON`, design/34 §6): the tabs of a browser share one cookie, so a tab left open
 * asks with the session of whoever signed in after its person. The hub gives it nothing of theirs.
 */
import { ACCOUNT_CODES, HEADER_PERSON, NOBODY } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  pinIn,
  placeOf,
  type PersonClient,
} from './accounts-helpers.ts';
import { type Client, connectWs, song, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses } from './phones-helpers.ts';

for (const mode of ['one process', 'two processes'] as const)
  describe(`a page of somebody else: ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let maria: PersonClient;
    let ben: PersonClient;
    let pin: Client;
    beforeAll(async () => {
      h = mode === 'one process' ? await accountsHub() : await accountsTwoProcesses();
      maria = addPerson(h, { name: 'Maria' });
      ben = addPerson(h, { name: 'Ben' });
      pin = await pinIn(h, 'decks');
    });
    afterAll(async () => ('base' in h ? h.close() : h.cleanup()));
    const as = (c: Client, person: string | undefined, path: string, init: RequestInit = {}) =>
      c.fetch(path, { ...init, headers: { ...(person === undefined ? {} : { [HEADER_PERSON]: person }) } });

    it('gets no library and saves nothing, but may ask who is here now', async () => {
      expect((await as(ben, ben.id, '/library/snapshot')).status).toBe(200);
      expect((await as(ben, undefined, '/library/snapshot')).status).toBe(200);
      expect((await as(pin, NOBODY, '/library/snapshot')).status).toBe(200);
      for (const [c, page] of [
        [ben, maria.id],
        [ben, NOBODY],
        [pin, maria.id],
      ] as const) {
        const res = await as(c, page, '/library/snapshot');
        expect(res.status).toBe(401);
        expect(await refusal(res)).toMatchObject({ code: ACCOUNT_CODES.otherPerson });
        expect((await as(c, page, '/auth/me')).status).toBe(200);
      }
      const save = await ben.fetch('/presentations', {
        method: 'POST',
        json: { ...song('Hers'), kind: 'slides' },
        headers: { [HEADER_PERSON]: maria.id },
      });
      expect(save.status).toBe(401);
      expect(JSON.stringify(await ben.json('/library/snapshot'))).not.toContain('Hers');
    });

    it('its socket is refused before it hears anything', async () => {
      const connect = (c: Client, person?: string) =>
        connectWs(placeOf(h).url, {
          cookie: c.cookie,
          hello: { role: 'edit', app: 'decks', ...(person === undefined ? {} : { person }) },
        });
      for (const [c, page, ok] of [
        [ben, ben.id, true],
        [ben, undefined, true],
        [pin, NOBODY, true],
        [ben, maria.id, false],
        [ben, NOBODY, false],
        [pin, maria.id, false],
      ] as const) {
        const ws = await connect(c, page);
        const first = await ws.next((m) => m.t === 'welcome' || m.t === 'bye');
        expect(first.t).toBe(ok ? 'welcome' : 'bye');
        if (!ok) {
          expect(first.reason).toBe('unauthorized');
          expect(ws.messages.filter((m) => m.t !== 'bye')).toEqual([]);
        }
        ws.ws.close();
      }
    });
  });
