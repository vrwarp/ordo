/**
 * What guests, and other people, may do through the doors for guests (design/34 §6): a room computer's code, a drop-off
 * link and an edit link. `private.test.ts` asks every route as a stranger; here is what each door does for whom.
 */
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_THEME, newId, type Presentation, type Slide } from '@ordo/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDb } from '../src/db.ts';
import { Dropoffs } from '../src/dropoffs.ts';
import { guestDoorsOf } from '../src/guestdoors.ts';
import { LINK_BYTES } from '../src/guestpictures.ts';
import { Library } from '../src/library.ts';
import { Pairing } from '../src/pairing.ts';
import { Sharing } from '../src/sharing.ts';
import { accountsHub, addPerson, pinIn, placeOf } from './accounts-helpers.ts';
import type { Client, TestHub } from './helpers.ts';
import { deckOf, dropOff, libraryOf, newPicture, sendMedia } from './private-world.ts';
import { textObject } from './prerender-helpers.ts';

const status = async (c: Client, path: string, method = 'GET', json?: unknown) =>
  (await c.fetch(path, { method, ...(json !== undefined ? { json } : {}) })).status;

describe('guests on a hub with accounts', () => {
  let h: TestHub | undefined;
  afterEach(async () => {
    await h?.cleanup();
    h = undefined;
  });
  /** A room computer: nobody is signed in on it. */
  const room = async (code: string) => {
    const at = `${h!.url}/api/v1/pair`;
    const headers = { 'x-ordo': '1', 'x-ordo-app': 'decks', 'content-type': 'application/json' };
    const res = await fetch(`${at}/claim`, { method: 'POST', headers, body: JSON.stringify({ code }) });
    const { id } = (await res.json()) as { id: string };
    const cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const ask = (path = '', method = 'GET') =>
      fetch(`${at}/${id}${path}`, { method, headers: { 'x-ordo': '1', 'x-ordo-app': 'decks', cookie } });
    return { status: res.status, id, ask };
  };
  const newDeck = async (c: Client, o: Parameters<typeof deckOf>[1] = {}, notes?: string) => {
    const d = deckOf('Hers', o);
    if (notes) d.sections[0]!.slides[0]!.notes = notes;
    return c.json<Presentation>('/presentations', { method: 'POST', json: d });
  };
  const pair = (c: Client, deck: string, notes = false) =>
    c.json<{ id: string; code: string }>(`/presentations/${deck}/pair`, { method: 'POST', json: { notes } });
  const share = (c: Client, deck: string, who: Record<string, unknown>, can: string | null) =>
    c.json(`/presentations/${deck}/shares`, { method: 'PUT', json: { with: who, can } });

  it('a code for a room computer is for whoever made it to see and to end', async () => {
    h = await accountsHub();
    const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
    const deck = await newDeck(maria);
    const made = await pair(maria, deck.id);
    expect(await maria.json('/pair/active')).toMatchObject([{ id: made.id, code: made.code }]);
    expect(await emil.json('/pair/active')).toEqual([]);
    expect(await emil.json(`/pair/active?deckId=${deck.id}`)).toEqual([]);
    expect(await status(emil, `/pair/${made.id}`, 'DELETE')).toBe(404);
    const there = await room(made.code);
    expect(there.status).toBe(200);
    expect((await there.ask()).status).toBe(200);
    expect(await status(maria, `/pair/${made.id}`, 'DELETE')).toBe(204);
    expect((await there.ask()).status).toBe(404);
  });

  it('a room computer shows the deck as long as whoever made the code may open it', async () => {
    h = await accountsHub();
    const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
    const deck = await newDeck(maria);
    await share(maria, deck.id, { kind: 'user', id: emil.id }, 'view');
    const [first, second] = [await pair(emil, deck.id), await pair(emil, deck.id)];
    const there = await room(first.code);
    expect((await there.ask()).status).toBe(200);
    await share(maria, deck.id, { kind: 'user', id: emil.id }, null);
    expect((await there.ask()).status).toBe(404);
    // nor is a code any good that was made before
    expect((await room(second.code)).status).toBe(404);
  });

  it('gives a room computer the notes only when whoever made the code may read them', async () => {
    h = await accountsHub();
    const maria = addPerson(h, { name: 'Maria' });
    const looks = addPerson(h, { name: 'Lea', booth: 'view' });
    const deck = await newDeck(maria, {}, 'Between us');
    await share(maria, deck.id, { kind: 'booth' }, 'view');
    expect(JSON.stringify(await looks.json(`/presentations/${deck.id}`))).not.toContain('Between us');
    const hers = await room((await pair(maria, deck.id, true)).code);
    expect(await (await hers.ask()).text()).toContain('Between us');
    const theirs = await room((await pair(looks, deck.id, true)).code);
    const seen = await theirs.ask();
    expect(seen.status).toBe(200);
    expect(await seen.text()).not.toContain('Between us');
  });

  it('a room computer ends its own session, and keeps no file of it', async () => {
    h = await accountsHub();
    const maria = addPerson(h, { name: 'Maria' });
    const picture = await sendMedia(maria, newPicture(), 'x.png');
    const deck = await newDeck(maria, { mediaId: picture.id });
    const there = await room((await pair(maria, deck.id)).code);
    const file = await there.ask(`/files/${picture.original.hash}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('cache-control')).toBe('no-store');
    expect((await there.ask('/end', 'POST')).status).toBe(204);
    expect((await there.ask()).status).toBe(404);
    expect(await maria.json('/pair/active')).toEqual([]);
  });

  it('a new edit PIN ends the room computers that a PIN let in', async () => {
    h = await accountsHub();
    const maria = addPerson(h, { name: 'Maria' });
    const admin = addPerson(h, { name: 'Dora', booth: 'run', admin: true });
    const pin = await pinIn(h, 'decks');
    const booths = await room((await pair(pin, (await newDeck(pin)).id)).code);
    const hers = await room((await pair(maria, (await newDeck(maria)).id)).code);
    expect(await status(admin, '/auth/pins', 'PUT', { editPin: '777123' })).toBeLessThan(300);
    expect((await booths.ask()).status).toBe(404);
    expect((await hers.ask()).status).toBe(200);
  });

  describe('every door ends with whoever opened it', () => {
    /** One of each kind, opened by a guest; `open`: which of them still are. */
    const doorsOf = async (c: Client) => {
      const deck = await newDeck(c);
      const post = <T>(path: string, json: unknown = {}) => c.json<T>(path, { method: 'POST', json });
      type Door = { id: string; secret: string };
      const link = await post<Door>(`/presentations/${deck.id}/links`, {
        can: 'view',
        notes: false,
        days: 7,
      });
      const cast = await post<Door & { key: string }>(`/presentations/${deck.id}/cast`);
      const drop = await post<Door>('/dropoffs', { title: 'x' });
      const there = await room((await pair(c, deck.id)).code);
      const opens = async (path: string, secret: string) =>
        (
          await fetch(`${h!.url}/api/v1${path}/open`, {
            method: 'POST',
            headers: { 'x-ordo': '1', 'x-ordo-app': 'decks', 'content-type': 'application/json' },
            body: JSON.stringify({ secret }),
          })
        ).status === 204;
      const open = async () => ({
        link: await opens(`/shared/${link.id}`, link.secret),
        cast: await opens(`/cast/${cast.id}`, cast.secret),
        drop: await opens(`/dropoff/${drop.id}`, drop.secret),
        room: (await there.ask()).status === 200,
      });
      return { deck, drop, open };
    };
    const ALL = { link: true, cast: true, drop: true, room: true };
    const NONE = { link: false, cast: false, drop: false, room: false };

    it('a new edit PIN ends those of a PIN, not those of a person', async () => {
      h = await accountsHub({ castAppId: 'A1B2C3D4' });
      const maria = addPerson(h, { name: 'Maria' });
      const admin = addPerson(h, { name: 'Dora', booth: 'run', admin: true });
      const [booths, hers] = [await doorsOf(await pinIn(h, 'decks')), await doorsOf(maria)];
      expect([await booths.open(), await hers.open()]).toEqual([ALL, ALL]);
      expect(await status(admin, '/auth/pins', 'PUT', { editPin: '777123' })).toBeLessThan(300);
      expect([await booths.open(), await hers.open()]).toEqual([NONE, ALL]);
    });

    it('signing out everywhere ends one’s own, and nobody else’s; what a guest sent stays', async () => {
      h = await accountsHub({ castAppId: 'A1B2C3D4' });
      const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
      const [hers, his] = [await doorsOf(maria), await doorsOf(emil)];
      const { submission } = await dropOff(h, hers.drop, {
        guestName: 'Kim',
        title: 'Sent',
        sections: deckOf('x').sections,
      });
      expect(await status(maria, '/sessions?others=1', 'DELETE')).toBe(204);
      expect(await hers.open()).toEqual(ALL);
      expect(await status(maria, '/sessions', 'DELETE')).toBe(204);
      expect([await hers.open(), await his.open()]).toEqual([NONE, ALL]);
      expect((await emil.json<{ submissions: { id: string }[] }>('/dropoffs')).submissions).toMatchObject([
        { id: submission.id },
      ]);
    });

    it('an admin who signs somebody out everywhere, or suspends them, ends theirs', async () => {
      h = await accountsHub({ castAppId: 'A1B2C3D4' });
      const admin = addPerson(h, { name: 'Dora', booth: 'run', admin: true });
      const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
      const [hers, his] = [await doorsOf(maria), await doorsOf(emil)];
      expect(await status(admin, `/people/${maria.id}/sessions`, 'DELETE')).toBe(204);
      expect([await hers.open(), await his.open()]).toEqual([NONE, ALL]);
      expect(await status(admin, `/people/${emil.id}`, 'PUT', { state: 'suspended' })).toBe(200);
      expect(await his.open()).toEqual(NONE);
    });

    it('a TV shows the deck, and a drop-off link takes decks, only while their maker may open those', async () => {
      h = await accountsHub({ castAppId: 'A1B2C3D4' });
      const [maria, emil] = [
        addPerson(h, { name: 'Maria' }),
        addPerson(h, { name: 'Emil', booth: 'prepare' }),
      ];
      const deck = await newDeck(maria);
      await share(maria, deck.id, { kind: 'user', id: emil.id }, 'view');
      const p = await emil.json<{ id: string; secret: string }>(`/presentations/${deck.id}/cast`, {
        method: 'POST',
        json: {},
      });
      const { casting } = guestDoorsOf(libraryOf(h).lib);
      expect(casting.check(p.id, p.secret)).toBeGreaterThan(0);
      await share(maria, deck.id, { kind: 'user', id: emil.id }, null);
      expect(() => casting.check(p.id, p.secret)).toThrow('ended');

      const his = await doorsOf(emil);
      const { db } = placeOf(h);
      db.prepare(`UPDATE users SET decks = 0 WHERE id = ?`).run(emil.id);
      expect((await his.open()).drop).toBe(true); // who prepares Booth may make them too
      db.prepare(`UPDATE users SET booth = 'view' WHERE id = ?`).run(emil.id);
      expect((await his.open()).drop).toBe(false);
      expect((await maria.json<{ links: unknown[] }>('/dropoffs')).links).toEqual([]);
    });
  });

  describe('drop-offs', () => {
    const newLink = (c: Client, o = {}) =>
      c.json<{ id: string; secret: string }>('/dropoffs', { method: 'POST', json: { title: 'x', ...o } });
    const accept = (c: Client, id: string) =>
      c.fetch(`/dropoffs/submissions/${id}/accept`, { method: 'POST', json: {} });
    const sent = (words: string, more: Partial<Slide> = {}, receipt?: string) => {
      const { sections } = deckOf('x', { text: words });
      Object.assign(sections[0]!.slides[0]!, more);
      return { guestName: 'Kim', title: 'Sent', sections, ...(receipt ? { receipt } : {}) };
    };

    it('a newer version goes into the deck only by someone who may change that deck', async () => {
      h = await accountsHub();
      const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
      const link = await newLink(maria);
      const first = await dropOff(h, link, sent('One'));
      const { presentation } = (await (await accept(maria, first.submission.id)).json()) as {
        presentation: Presentation;
      };
      await dropOff(h, link, sent('Two', {}, first.receipt));
      expect(JSON.stringify(await emil.json('/dropoffs'))).not.toContain(presentation.id);
      const refused = await accept(emil, first.submission.id);
      expect(refused.status).toBe(403);
      expect(await refused.text()).not.toContain(presentation.id);
      const now = () => maria.json<Presentation>(`/presentations/${presentation.id}`);
      expect((await now()).rev).toBe(presentation.rev);
      await share(maria, presentation.id, { kind: 'user', id: emil.id }, 'view');
      expect((await accept(emil, first.submission.id)).status).toBe(403);
      expect((await accept(maria, first.submission.id)).status).toBe(200);
      expect(JSON.stringify(await now())).toContain('Two');
    });

    it('goes only into a folder that whoever asks for it, and whoever takes it, may add to', async () => {
      h = await accountsHub();
      const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
      const folder = await maria.json<{ id: string }>('/folders', { method: 'POST', json: { name: 'Hers' } });
      expect(await status(emil, '/dropoffs', 'POST', { title: 'x', folderId: folder.id })).toBe(404);
      const link = await newLink(maria, { folderId: folder.id });
      expect(JSON.stringify(await emil.json('/dropoffs'))).not.toContain(folder.id);
      const [a, b] = [await dropOff(h, link, sent('One')), await dropOff(h, link, sent('Two'))];
      const taken = async (c: Client, id: string) =>
        ((await (await accept(c, id)).json()) as { presentation: Presentation }).presentation;
      expect((await taken(maria, a.submission.id)).folderId).toBe(folder.id);
      const his = await taken(emil, b.submission.id);
      expect(his.folderId).toBeUndefined();
      expect(await status(maria, `/presentations/${his.id}`)).toBe(404);
    });

    it('brings no cues, and no pictures of other people', async () => {
      h = await accountsHub();
      const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
      const hers = await sendMedia(maria, newPicture(), 'x.png');
      const link = await newLink(emil);
      const cues = [{ id: 'c', type: 'noteOn', number: 60 }] as never;
      const cue = await dropOff(
        h,
        link,
        sent('One', { midiCues: cues, midi: { kind: 'cues', cues } } as never),
      );
      const full = await emil.json<{ deck: Presentation }>(`/dropoffs/submissions/${cue.submission.id}`);
      expect(JSON.stringify(full.deck)).not.toContain('noteOn');
      // One that was sent before the hub left them out.
      const old = JSON.stringify(full.deck).replace(
        '"objects"',
        `"midiCues":${JSON.stringify(cues)},"objects"`,
      );
      placeOf(h)
        .db.prepare(`UPDATE guest_submissions SET deck_json = ? WHERE id = ?`)
        .run(old, cue.submission.id);
      expect(JSON.stringify(await emil.json(`/dropoffs/submissions/${cue.submission.id}`))).not.toContain(
        'noteOn',
      );
      expect(await (await accept(emil, cue.submission.id)).text()).not.toContain('noteOn');
      const named = await dropOff(h, link, sent('Two', { backgroundMediaId: hers.id }));
      expect((await accept(emil, named.submission.id)).status).toBe(403);
      expect(await status(emil, `/media/${hers.id}`)).toBe(404);
    });

    describe('with pictures', () => {
      type Got = { submission: { id: string; rev: number }; receipt?: string };
      type Seen = { rev: number; deck: Presentation; pictures: { id: string; hash: string; mime: string }[] };
      const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
      /** A guest at their page, with the link's cookie. */
      const guest = async (link: { id: string; secret: string }) => {
        const at = `${h!.url}/api/v1/dropoff/${link.id}`;
        const headers = { 'x-ordo': '1', 'x-ordo-app': 'decks' };
        const json = { ...headers, 'content-type': 'application/json' };
        const opened = await fetch(`${at}/open`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ secret: link.secret }),
        });
        const cookie = opened.headers.getSetCookie()[0]?.split(';')[0] ?? '';
        const piece = (hash: string, bytes: number, offset: number, body: Uint8Array) =>
          fetch(`${at}/pictures/${hash}?offset=${offset}&bytes=${bytes}`, {
            method: 'PUT',
            headers: { ...headers, cookie, 'content-type': 'application/offset+octet-stream' },
            body: new Uint8Array(body),
          });
        const send = (o: Record<string, unknown>) =>
          fetch(`${at}/submit`, { method: 'POST', headers: { ...json, cookie }, body: JSON.stringify(o) });
        return { piece, send };
      };
      const withPicture = (id: string, bytes: Uint8Array, receipt?: string) => ({
        ...sent('One', { backgroundMediaId: id }, receipt),
        pictures: [{ id, hash: sha(bytes), name: 'The hall' }],
      });
      const waiting = () => readdirSync(join(h!.dir, 'dropoffs'), { recursive: true }).map(String);
      const background = (p: Presentation) => p.sections[0]!.slides[0]!.backgroundMediaId;

      it('comes in pieces, waits apart from the library, and is media of whoever accepts it', async () => {
        h = await accountsHub();
        const [maria, emil] = [addPerson(h, { name: 'Maria' }), addPerson(h, { name: 'Emil' })];
        const link = await newLink(maria);
        const g = await guest(link);
        const pic = newPicture();
        const hash = sha(pic);
        const half = Math.floor(pic.length / 2);
        const first = await g.piece(hash, pic.length, 0, pic.subarray(0, half));
        expect(await first.json()).toEqual({ have: half, done: false });
        // One that says nothing new is told where to go on; a deck is not taken before its picture is here.
        expect(await (await g.piece(hash, pic.length, 0, pic.subarray(0, half))).json()).toMatchObject({
          have: half,
        });
        expect((await g.send(withPicture('guests-own', pic))).status).toBe(409);
        const last = await g.piece(hash, pic.length, half, pic.subarray(half));
        expect(await last.json()).toEqual({ have: pic.length, done: true });
        const res = await g.send(withPicture('guests-own', pic));
        expect(res.status).toBe(201);
        const { submission, receipt } = (await res.json()) as Got;

        const at = `/dropoffs/submissions/${submission.id}`;
        const seen = await maria.json<Seen>(at);
        expect(seen.pictures).toMatchObject([{ id: 'guests-own', hash, mime: 'image/png' }]);
        const file = await maria.fetch(`${at}/pictures/${hash}`);
        expect(file.headers.get('content-type')).toBe('image/png');
        expect(file.headers.get('cache-control')).toBe('no-store');
        expect(sha(new Uint8Array(await file.arrayBuffer()))).toBe(hash);
        expect(await status(maria, `/files/${hash}`)).toBe(404);
        expect(await maria.json<unknown[]>('/media')).toEqual([]);

        const { presentation } = (await (await accept(maria, submission.id)).json()) as {
          presentation: Presentation;
        };
        const [media] =
          await maria.json<{ id: string; name: string; original: { hash: string } }[]>('/media');
        expect(media).toMatchObject({ name: 'The hall', original: { hash } });
        expect(background(presentation)).toBe(media!.id);
        expect(await status(maria, `/files/${hash}`)).toBe(200);
        expect(await status(emil, `/files/${hash}`)).toBe(404);

        // The next version with the same picture needs no second copy, neither to send nor in the library.
        expect(await (await g.piece(hash, pic.length, 0, pic.subarray(0, 1))).json()).toEqual({
          have: pic.length,
          done: true,
        });
        expect((await g.send(withPicture('another-id', pic, receipt))).status).toBe(201);
        const again = (await (await accept(maria, submission.id)).json()) as { presentation: Presentation };
        expect(background(again.presentation)).toBe(media!.id);
        expect(await maria.json<unknown[]>('/media')).toHaveLength(1);
      });

      it('is seen by those the deck is shared with', async () => {
        h = await accountsHub();
        const maria = addPerson(h, { name: 'Maria' });
        const booth = addPerson(h, { name: 'Lea', booth: 'view' });
        const g = await guest(await newLink(maria, { targetBooth: true }));
        const pic = newPicture();
        await g.piece(sha(pic), pic.length, 0, pic);
        const { submission } = (await (await g.send(withPicture('p', pic))).json()) as Got;
        expect((await accept(maria, submission.id)).status).toBe(200);
        expect(await status(booth, `/files/${sha(pic)}`)).toBe(200);
      });

      it('is a picture, of the size and the content it was said to have', async () => {
        h = await accountsHub();
        const g = await guest(await newLink(addPerson(h, { name: 'Maria' })));
        const page = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
        const refused = await g.piece(sha(page), page.length, 0, page);
        expect(refused.status).toBe(400);
        expect(await refused.json()).toMatchObject({ error: { code: 'bad_picture' } });
        const [a, b] = [newPicture(), newPicture()];
        expect((await g.piece(sha(a), b.length, 0, b)).status).toBe(400);
        expect((await g.piece(sha(a), a.length - 1, 0, a)).status).toBe(413);
        expect((await g.piece(sha(b), 21 * 1024 * 1024, 0, b)).status).toBe(413);
        expect((await g.piece('..%2f..%2fordo.db', 1, 0, b)).status).toBe(400);
        expect((await g.send(withPicture('p', a))).status).toBe(409);
        expect(waiting().filter((f) => f.endsWith(sha(page)))).toEqual([]);
      });

      it('opens for the inbox only with the deck it came with, and to its own link', async () => {
        h = await accountsHub();
        const maria = addPerson(h, { name: 'Maria' });
        const [one, two] = [await guest(await newLink(maria)), await guest(await newLink(maria))];
        const pic = newPicture();
        const hash = sha(pic);
        await one.piece(hash, pic.length, 0, pic);
        expect((await two.send(withPicture('p', pic))).status).toBe(409);
        const plain = (await (await two.send(sent('One'))).json()) as Got;
        expect(await status(maria, `/dropoffs/submissions/${plain.submission.id}/pictures/${hash}`)).toBe(
          404,
        );
        const stranger = await fetch(
          `${h.url}/api/v1/dropoffs/submissions/${plain.submission.id}/pictures/${hash}`,
        );
        expect(stranger.status).toBe(401);
      });

      it('goes with what was dismissed, and leaves nothing when the deck was not accepted', async () => {
        h = await accountsHub();
        const maria = addPerson(h, { name: 'Maria' });
        const hers = await sendMedia(maria, newPicture(), 'x.png');
        const emil = addPerson(h, { name: 'Emil' });
        const g = await guest(await newLink(maria));
        const pic = newPicture();
        await g.piece(sha(pic), pic.length, 0, pic);
        // Beside the picture it names one of Maria's, which Emil may not open.
        const body = withPicture('p', pic);
        const [slide] = body.sections[0]!.slides;
        body.sections[0]!.slides.push({ ...slide!, id: newId(), backgroundMediaId: hers.id });
        const { submission } = (await (await g.send(body)).json()) as Got;
        expect((await accept(emil, submission.id)).status).toBe(403);
        expect(await emil.json<unknown[]>('/media')).toEqual([]);
        expect(await status(emil, `/files/${sha(pic)}`)).toBe(404);
        expect(waiting().some((f) => f.endsWith(sha(pic)))).toBe(true);

        placeOf(h).db.prepare(`UPDATE guest_pictures SET at = 1`).run();
        expect(await status(maria, '/dropoffs')).toBe(200);
        expect(waiting().some((f) => f.endsWith(sha(pic)))).toBe(true);
        expect(await status(maria, `/dropoffs/submissions/${submission.id}`, 'DELETE')).toBe(204);
        await vi.waitFor(() => expect(waiting()).toEqual([]));
      });

      it('takes no more than a link may hold', async () => {
        h = await accountsHub();
        const maria = addPerson(h, { name: 'Maria' });
        const link = await newLink(maria);
        const g = await guest(link);
        placeOf(h)
          .db.prepare(`INSERT INTO guest_pictures VALUES (?, 'x', ?, 'image/png', 1, 1, ?)`)
          .run(link.id, LINK_BYTES - 10, Date.now());
        const pic = newPicture();
        const full = await g.piece(sha(pic), pic.length, 0, pic);
        expect(full.status).toBe(413);
        expect(await full.json()).toMatchObject({ error: { code: 'pictures_full' } });
        // What nobody sent a deck with in an hour makes room.
        placeOf(h).db.prepare(`UPDATE guest_pictures SET at = 1`).run();
        expect((await g.piece(sha(pic), pic.length, 0, pic)).status).toBe(200);
      });
    });

    it('are accepted as they were looked at: a version sent meanwhile is not', async () => {
      h = await accountsHub();
      const maria = addPerson(h, { name: 'Maria' });
      const link = await newLink(maria);
      const first = await dropOff(h, link, sent('One'));
      const at = `/dropoffs/submissions/${first.submission.id}`;
      const seen = await maria.json<{ rev: number }>(at);
      await dropOff(h, link, sent('Two', {}, first.receipt));
      const take = (rev: number) => maria.fetch(`${at}/accept`, { method: 'POST', json: { rev } });
      expect(await status(maria, `${at}?rev=${seen.rev}`, 'DELETE')).toBe(409);
      const refused = await take(seen.rev);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: { code: 'newer_version' } });
      expect(await maria.json<unknown[]>('/presentations')).toEqual([]);
      const taken = await take((await maria.json<{ rev: number }>(at)).rev);
      expect(await taken.text()).toContain('Two');
      expect((await take(2)).status).toBe(409);
    });

    it('what nobody has looked at stays when its link ends or runs out', async () => {
      h = await accountsHub();
      const maria = addPerson(h, { name: 'Maria' });
      const [ended, late] = [await newLink(maria), await newLink(maria)];
      const [a, b] = [await dropOff(h, ended, sent('One')), await dropOff(h, late, sent('Two'))];
      expect(await status(maria, `/dropoffs/${ended.id}`, 'DELETE')).toBe(204);
      placeOf(h).db.prepare(`UPDATE dropoff_links SET expires_at = 1 WHERE id = ?`).run(late.id);
      const list = await maria.json<{ links: unknown[]; submissions: { id: string }[] }>('/dropoffs');
      expect(list.links).toEqual([]);
      expect(list.submissions.map((s) => s.id).sort()).toEqual([a.submission.id, b.submission.id].sort());
      await expect(dropOff(h, ended, sent('Three'))).rejects.toThrow('404');
      await expect(dropOff(h, late, sent('Three'))).rejects.toThrow('404');
      for (const s of [a, b]) expect((await accept(maria, s.submission.id)).status).toBe(200);
    });
  });

  it('an edit link changes words, and opens no picture of other people', async () => {
    h = await accountsHub();
    const maria = addPerson(h, { name: 'Maria' });
    const secret = await sendMedia(maria, newPicture(), 'x.png');
    const deck = await newDeck(maria, { text: 'Words' });
    const link = await maria.json<{ id: string; secret: string }>(`/presentations/${deck.id}/links`, {
      method: 'POST',
      json: { can: 'edit', notes: false, days: 1 },
    });
    const at = `${h.url}/api/v1/shared/${link.id}`;
    const headers = { 'x-ordo': '1', 'x-ordo-app': 'decks', 'content-type': 'application/json' };
    const opened = await fetch(`${at}/open`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ secret: link.secret }),
    });
    const cookie = opened.headers.getSetCookie()[0]!.split(';')[0]!;
    const slide = deck.sections[0]!.slides[0]!;
    const put = async (objects: unknown[]) =>
      (
        await fetch(`${at}/slides/${slide.id}`, {
          method: 'PUT',
          headers: { ...headers, cookie },
          body: JSON.stringify({ guestName: 'Sam', objects }),
        })
      ).status;
    const box = { x: 0, y: 0, w: 100, h: 100, rotation: 0 };
    const image = {
      id: newId(),
      type: 'image',
      mediaId: secret.id,
      box,
      fit: 'contain',
      opacity: 1,
      radius: 0,
    };
    expect(await put([...slide.objects, image])).toBe(400);
    const file = await fetch(`${at}/files/${secret.original.hash}`, { headers: { ...headers, cookie } });
    expect(file.status).toBe(404);
    expect(await put([{ ...slide.objects[0]!, text: 'New words' }])).toBe(200);
    const now = await maria.json<Presentation>(`/presentations/${deck.id}`);
    expect(now.sections[0]!.slides[0]!.objects).toEqual([{ ...slide.objects[0]!, text: 'New words' }]);
  });
});

describe('an edit link and the slide it changes', () => {
  function setup(slide: Partial<Slide>, meta: Partial<Presentation['meta']> = {}) {
    const lib = new Library(openDb(':memory:'), { timeZone: 'UTC' });
    const sharing = new Sharing(lib);
    const d = { ...deckOf('Hers'), themeId: DEFAULT_THEME.id };
    Object.assign(d.sections[0]!.slides[0]!, slide);
    const deck = lib.savePresentation({ ...d, meta: { ...d.meta, ...meta } }, { create: true });
    const link = sharing.createLink(deck.id, { can: 'edit', notes: false, days: 1 });
    const l = () => sharing.open(link.id, link.secret);
    const id = deck.sections[0]!.slides[0]!.id;
    const now = () => lib.presentations.must(deck.id);
    return { lib, sharing, deck, id, l, now, slide: () => now().sections[0]!.slides[0]! };
  }
  /** What the page sends: the slide it was shown, with other words in one box. */
  const typed = (shown: Slide, id: string, text: string) =>
    shown.objects.map((o) => (o.id === id ? ({ ...o, text } as typeof o) : o));

  it('keeps all that a guest is not shown: what stands behind the words, hidden words, empty frames, where it came from', () => {
    const hidden = {
      ...textObject('hidden', 'Shown\nBehind it'),
      paras: [null, { hidden: true }],
    } as unknown as Slide['objects'][number];
    const from = {
      ...textObject('mine', 'Old words'),
      origin: { src: 'pptx', role: 'body' },
    } as unknown as Slide['objects'][number];
    const s = setup({ objects: [from, hidden] });
    const before = s.slide();
    const shown = s.sharing.view(s.l()).deck.slides[0]!;
    expect(JSON.stringify(shown)).not.toContain('Behind it');
    s.sharing.guestSaveSlide(s.l(), s.id, { objects: typed(shown, 'mine', 'New words') }, 'Sam');
    expect(s.slide().objects).toEqual([{ ...before.objects[0]!, text: 'New words' }, before.objects[1]!]);
    // Words that are partly hidden cannot be typed over by someone who does not see them.
    const again = s.sharing.view(s.l()).deck.slides[0]!;
    expect(() =>
      s.sharing.guestSaveSlide(s.l(), s.id, { objects: typed(again, 'hidden', 'x') }, 'Sam'),
    ).toThrow(/cannot be changed/);
  });

  it('leaves what the layout draws in the layout', () => {
    const plain = textObject('own', 'Mine');
    const layout = {
      id: 'lay',
      name: 'Lay',
      slide: { id: 'lay-slide', objects: [textObject('foot', 'Our church')] },
    };
    const s = setup({ layout: 'lay', objects: [plain] } as never, { layouts: [layout] } as never);
    const v = s.sharing.view(s.l()).deck;
    expect(JSON.stringify(v.slides)).toContain('Our church');
    expect(v.editable).toEqual({ [s.id]: ['own'] });
    s.sharing.guestSaveSlide(s.l(), s.id, { objects: typed(v.slides[0]!, 'own', 'Yours') }, 'Sam');
    expect(s.slide().objects.map((o) => o.id)).toEqual(['own']);
  });

  it('offers every text box of a slide in its order, an empty title too, and not its footer', () => {
    const box = (id: string, text: string, ph?: string) =>
      ({
        ...textObject(id, text),
        ...(ph ? { origin: { src: 'ordo', role: 'body', ph } } : {}),
      }) as unknown as Slide['objects'][number];
    const s = setup({
      objects: [
        box('title', '', 'title'),
        box('points', 'Placeholder one\nPlaceholder two', 'body'),
        box('foot', 'Placeholder footer', 'ftr:0'),
        box('more', 'Placeholder three'),
      ],
    });
    const v = s.sharing.view(s.l()).deck;
    expect(v.editable).toEqual({ [s.id]: ['title', 'points', 'more'] });
    const objects = typed(v.slides[0]!, 'points', 'Placeholder four').map((o) =>
      o.id === 'more' ? { ...o, text: 'Placeholder five' } : o,
    ) as Slide['objects'];
    s.sharing.guestSaveSlide(s.l(), s.id, { objects, rev: v.rev }, 'Sam');
    expect(s.slide().objects.map((o) => (o as { text: string }).text)).toEqual([
      '',
      'Placeholder four',
      'Placeholder footer',
      'Placeholder five',
    ]);
  });

  it('does not type over what somebody else changed since', () => {
    const s = setup({ objects: [textObject('own', 'One')] });
    const v = s.sharing.view(s.l()).deck;
    const p = s.now();
    s.lib.savePresentation(
      {
        ...p,
        sections: [{ ...p.sections[0]!, slides: [{ ...s.slide(), objects: [textObject('own', 'Two')] }] }],
      },
      {},
    );
    const objects = typed(v.slides[0]!, 'own', 'Three');
    expect(() => s.sharing.guestSaveSlide(s.l(), s.id, { objects, rev: v.rev }, 'Sam')).toThrow(/changed/);
    expect((s.slide().objects[0] as { text: string }).text).toBe('Two');
  });

  it('leaves notes alone that the guest did not touch, whoever changed them since', () => {
    const s = setup({ objects: [textObject('own', 'One')], notes: 'First' });
    const link = s.sharing.createLink(s.deck.id, { can: 'edit', notes: true, days: 1 });
    const l = s.sharing.open(link.id, link.secret);
    const v = s.sharing.view(l).deck;
    const p = s.now();
    s.lib.savePresentation(
      { ...p, sections: [{ ...p.sections[0]!, slides: [{ ...s.slide(), notes: 'Second' }] }] },
      {},
    );
    const objects = typed(v.slides[0]!, 'own', 'Two');
    s.sharing.guestSaveSlide(l, s.id, { objects, notes: 'First', rev: v.rev }, 'Sam');
    expect(s.slide()).toMatchObject({ notes: 'Second', objects: [{ text: 'Two' }] });
    expect(() => s.sharing.guestSaveSlide(l, s.id, { notes: 'Third', rev: v.rev }, 'Sam')).toThrow(/changed/);
  });

  it('does not change a locked box, and puts words on a slide that has none', () => {
    const s = setup({ objects: [{ ...textObject('own', 'One'), locked: true }] });
    const v = s.sharing.view(s.l()).deck;
    expect(v.editable).toEqual({ [s.id]: [] });
    const save = (objects: Slide['objects']) => s.sharing.guestSaveSlide(s.l(), s.id, { objects }, 'Sam');
    expect(() => save(typed(v.slides[0]!, 'own', 'Two'))).toThrow(/cannot be changed/);
    save([...v.slides[0]!.objects, textObject('new', 'Added')]);
    expect(s.slide().objects.map((o) => o.id)).toEqual(['own', 'new']);
  });

  it('names the look of a slide that gets a new box, to an edit link alone', () => {
    const look = (r: number) => {
      const c = { r, g: 20, b: 30, a: 1 };
      return { titleFont: 'Caladea', bodyFont: 'Carlito', title: c, body: c, background: c };
    };
    const names = 'dk1 lt1 dk2 lt2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'.split(' ');
    const colors = Object.fromEntries(names.map((n) => [n, look(3).title]));
    const themes = [{ id: 't', name: 'T', colors, look: look(1) }];
    const looks = (slide: object, meta: object) => {
      const s = setup(slide as never, meta as never);
      const view = s.sharing.createLink(s.deck.id, { can: 'view', notes: false, days: 1 });
      expect(s.sharing.view(s.sharing.open(view.id, view.secret)).deck.looks).toBeUndefined();
      return s.sharing.view(s.l()).deck.looks?.[s.id];
    };
    expect(looks({ objects: [] }, {})).toBeUndefined();
    expect(looks({ objects: [], theme: 't' }, { themes })).toEqual(look(1));
    expect(looks({ objects: [], theme: 't' }, { themes, look: look(2) })).toEqual(look(2));
    expect(looks({ objects: [textObject('own', 'One')] }, { look: look(2) })).toBeUndefined();
  });
});

describe('codes for room computers', () => {
  const setup = () => {
    let now = 1_000_000;
    const lib = new Library(openDb(':memory:'), { timeZone: 'UTC' });
    const pairing = new Pairing(lib, new Sharing(lib), () => now);
    const deck = lib.savePresentation(deckOf('Hers'), { create: true });
    return { lib, pairing, deck, pass: (ms: number) => (now += ms) };
  };
  const ALL = { kind: 'all' } as const;

  it('a new code never ends a room that is showing', () => {
    const { pairing, deck } = setup();
    const shows = Array.from({ length: 20 }, (_, i) =>
      pairing.claim(pairing.create(deck.id, {}, ALL).code, `10.0.${i}.1`),
    );
    expect(() => pairing.create(deck.id, {}, ALL)).toThrow(/Disconnect one/);
    for (const c of shows) expect(pairing.view(c.id, c.secret).deck.title).toBe('Hers');
    pairing.revoke(shows[0]!.id, ALL);
    expect(pairing.create(deck.id, {}, ALL).code).toMatch(/^\d{6}$/);
  });

  it('counts wrong codes by network, and all of them together', () => {
    const { pairing, deck, pass } = setup();
    const { code } = pairing.create(deck.id, {}, ALL);
    const wrong = code === '100000' ? '100001' : '100000';
    const guess = (ip: string) => {
      try {
        pairing.claim(wrong, ip);
      } catch (e) {
        return (e as { status: number }).status;
      }
    };
    // Ten addresses of one IPv6 network are one guest.
    for (let i = 1; i <= 10; i++) expect(guess(`2001:db8:1:1::${i}`)).toBe(404);
    expect(guess('2001:db8:1:1::ff')).toBe(429);
    for (let i = 0; i < 50; i++) expect(guess(`2001:db8:2:${i}::1`)).toBe(404);
    expect(guess('2001:db8:3:1::1')).toBe(429);
    // From inside the building only that network's own count matters.
    expect(guess('192.168.1.5')).toBe(404);
    pass(60_001);
    expect(pairing.claim(code, '2001:db8:3:1::1').id).toBeTruthy();
  });
});

it('a drop-off link that ran out does not count', () => {
  let now = 1_000_000;
  const dropoffs = new Dropoffs(new Library(openDb(':memory:'), { timeZone: 'UTC' }), () => now);
  const make = () => dropoffs.createLink({ title: 'x', days: 1 }, { name: 'Maria' });
  const links = Array.from({ length: 30 }, make);
  const send = { guestName: 'Kim', title: 'x', sections: deckOf('x').sections };
  dropoffs.submit(dropoffs.open(links[0]!.id, links[0]!.secret), send);
  expect(make).toThrow(/At most/);
  now += 2 * 86_400_000;
  expect(make().id).toBeTruthy();
});
