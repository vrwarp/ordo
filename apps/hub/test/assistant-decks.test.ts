/** Assistants at work on decks (design/52 §5.2, on trial): what they may change, what they may not see, and what a picture is. */
import { DEFAULT_THEME, lyricSlide, newId, Presentation, type Slide, type TextObject } from '@ordo/domain';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../../../tools/find-chromium.ts';
import { ElementIn, made, patched, said, Wrong } from '../src/assistants/decks/format.ts';
import { Painter, veiled } from '../src/assistants/decks/painter.ts';
import { plainPath } from '../src/assistants/decks/path.ts';
import { Assistants } from '../src/assistants/store.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  type PersonClient,
  placeOf,
} from './accounts-helpers.ts';
import type { TestHub } from './helpers.ts';

const CHROMIUM = await findChromium();
const ESV = 'LICENSED-ESV-WORDS';
const none = async () => {
  throw new Error('no verses here');
};
const text = (more: object = {}) => ({
  type: 'text',
  x: 100,
  y: 100,
  w: 900,
  h: 200,
  text: 'Be still',
  ...more,
});
const make = (e: object) => made(ElementIn.parse(e), none);

describe('how a slide is written', () => {
  it('turns any SVG path into what a shape keeps', () => {
    expect(plainPath('m10 10 h20 v20 H10 z')).toBe('M 10 10 L 30 10 L 30 30 L 10 30 Z');
    expect(plainPath('M0 0 1 1 2 2')).toBe('M 0 0 L 1 1 L 2 2');
    expect(plainPath('M0 0C1 1 2 2 3 3S5 5 6 6')).toBe('M 0 0 C 1 1 2 2 3 3 C 4 4 5 5 6 6');
    // A circle of two arcs, its flags run together; the curves end where the arcs do.
    const circle = plainPath('M0 50a50 50 0 01100 0a50 50 0 01-100 0z')!;
    expect(circle.match(/C/g)).toHaveLength(4);
    expect(circle).toContain('50 0 C');
    expect(circle).toMatch(/0 50 Z$/);
    for (const bad of ['L 1 1', 'M 1', 'M0 0 X 1', '<svg>', '']) expect(plainPath(bad)).toBeUndefined();
  });
  it('takes bold, words that differ, and lines with bullets', async () => {
    const o = (await make(
      text({
        text: 'Be **still**\nand *know*',
        size: 100,
        bullets: true,
        spans: [{ find: 'know', color: '#ff0000', size: 150 }],
      }),
    )) as TextObject;
    expect(o.text).toBe('Be still\nand know');
    expect(o.runs).toEqual([
      { start: 3, end: 8, fontWeight: 700 },
      { start: 13, end: 17, fontStyle: 'italic', color: { r: 255, g: 0, b: 0, a: 1 }, sizeScale: 1.5 },
    ]);
    expect(o.paras).toHaveLength(2);
    await expect(make(text({ spans: [{ find: 'nope', color: '#fff' }] }))).rejects.toThrow(Wrong);
    // An asterisk between numbers is no mark.
    expect(((await make(text({ text: '2 * 3 * 4' }))) as TextObject).text).toBe('2 * 3 * 4');
  });
  it('leaves alone what a change does not name, also what it has no word for', async () => {
    const was = {
      ...((await make(text())) as TextObject),
      warp: { preset: 'textWave1' },
      origin: { src: 'pptx', ph: 'title' },
    } as TextObject;
    const now = await patched(was, { id: was.id, size: 90 }, none);
    expect(now).toEqual({ ...was, style: { ...was.style, fontSizePx: 90 } });
    expect(said(now)).toMatchObject({ type: 'text', size: 90, text: 'Be still', also: ['bent text'] });
  });
  it('makes only what the library takes', async () => {
    const all = [
      {
        type: 'shape',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        shape: 'star5',
        gradient: { colors: ['#fff', '#000000'] },
        shadow: true,
      },
      { type: 'shape', x: 0, y: 0, w: 10, h: 10, path: 'M0 0L1 1', stroke: { color: '#fff' } },
      {
        type: 'table',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        rows: [
          ['a', 'b'],
          ['c', 'd'],
        ],
        line: '#ffffff',
      },
      {
        type: 'chart',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        kind: 'bar',
        categories: ['a'],
        series: [{ values: [1] }],
        values: true,
      },
      {
        type: 'chart',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        kind: 'doughnut',
        categories: ['a', 'b'],
        series: [{ values: [1, 2] }],
      },
      { type: 'image', x: 0, y: 0, w: 10, h: 10, media: 'm', shape: 'ellipse' },
      text(),
    ];
    const objects = await Promise.all(all.map(make));
    const deck = {
      id: 'd',
      rev: 1,
      title: 't',
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 's', label: '', short: '', slides: [{ id: 'x', objects }] }],
      arrangements: [],
      archived: false,
    };
    const kept = Presentation.strict().parse(deck).sections[0]!.slides[0]!.objects;
    // Nothing was dropped on the way (the schemas leave out what they cannot read).
    expect(JSON.parse(JSON.stringify(kept))).toEqual(JSON.parse(JSON.stringify(objects)));
    await expect(make({ type: 'shape', x: 0, y: 0, w: 1, h: 1, shape: 'dragon' })).rejects.toThrow(
      'no shape "dragon"',
    );
  });
});

describe('on a hub where decks are on trial', () => {
  let h: TestHub;
  let maria: PersonClient;
  let ben: PersonClient;
  let key: string;
  const store = () => new Assistants(h.db);
  const at = () => `${h.url.replace('127.0.0.1', 'localhost')}/api/v1/mcp`;
  const letIn = (who: PersonClient, decks: boolean) =>
    store().letIn({ person: who.id, client: 'c', name: 'Claude', audience: at(), decks }).access;
  type Part = { type: string; text?: string; data?: string; mimeType?: string };
  const rpc = async (k: string, method: string, params: object) => {
    const r = await fetch(at(), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${k}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const body = await r.text();
    return JSON.parse(body.startsWith('{') ? body : /^data: (.*)$/m.exec(body)![1]!).result;
  };
  const tool = async (name: string, args: object, k = key) => {
    const r = (await rpc(k, 'tools/call', { name, arguments: args })) as {
      content: Part[];
      isError?: boolean;
    };
    return {
      text: r.content.map((c) => c.text ?? '').join('\n'),
      pictures: r.content.filter((c) => c.type === 'image'),
      refused: !!r.isError,
    };
  };
  const names = async (k: string) =>
    ((await rpc(k, 'tools/list', {})) as { tools: { name: string }[] }).tools.map((t) => t.name);
  /** A new deck with these changes made to it: at rev 2, then. */
  const deckWith = async (
    { title, ...more }: { title: string; changes: object[]; look?: boolean },
    k = key,
  ) => {
    const made = await tool('ordo_create_deck', { title }, k);
    return made.refused ? made : tool('ordo_edit_deck', { deck: deckOf(made.text), rev: 1, ...more }, k);
  };
  /** Changes of a deck as it is now. */
  const change = async (deck: string, changes: object[]) =>
    tool('ordo_edit_deck', {
      deck,
      rev: (await maria.json<Presentation>(`/presentations/${deck}`)).rev,
      look: false,
      changes,
    });
  const deckOf = (t: string) => /deck (\S+)/.exec(t)![1]!;
  const add = (id: string, ...elements: object[]) => ({ do: 'add', id, background: '#101820', elements });

  beforeAll(async () => {
    h = await accountsHub({
      assistantDecks: true,
      ...(CHROMIUM ? { chromium: { path: CHROMIUM, sandbox: false }, toolProbe: undefined } : {}),
    });
    store().save({ enabled: true, lyrics: true });
    maria = addPerson(h, { name: 'Maria', booth: 'view' });
    ben = addPerson(h, { name: 'Ben', booth: 'view' });
    key = letIn(maria, true);
  });
  afterAll(() => h.cleanup());

  it('gives the tools only to an assistant that was let in for them', async () => {
    expect(await names(key)).toContain('ordo_edit_deck');
    // One from before this was turned on may go on reading songs, and no more.
    expect(await names(letIn(ben, false))).toEqual(['ordo_find_songs', 'ordo_read_songs', 'ordo_read_plan']);
    h.db.prepare(`UPDATE users SET decks = 0 WHERE id = ?`).run(ben.id);
    expect(await names(letIn(ben, true))).not.toContain('ordo_edit_deck');
    h.db.prepare(`UPDATE users SET decks = 1 WHERE id = ?`).run(ben.id);
  });

  it('makes a private deck, and says in its history who did it', async () => {
    const r = await deckWith({ title: 'Mine', changes: [add('s1', text())], look: false });
    const id = deckOf(r.text);
    expect(r.text).toContain(`/#/edit/${id}`);
    expect((await ben.fetch(`/presentations/${id}`)).status).toBe(404);
    const [first] = await maria.json<{ savedBy: string }[]>(`/presentations/${id}/revisions`);
    expect(first!.savedBy).toBe('Maria, with Claude');
  });

  it('makes all of a call or nothing, and nothing over somebody’s later change', async () => {
    const id = deckOf(
      (await deckWith({ title: 'All', changes: [add('s1', text({ id: 't' }))], look: false })).text,
    );
    const bad = await tool('ordo_edit_deck', {
      deck: id,
      rev: 2,
      look: false,
      changes: [
        { do: 'remove', slide: 's1' },
        { do: 'change', slide: 'nope' },
      ],
    });
    expect(bad).toMatchObject({
      refused: true,
      text: expect.stringContaining('Nothing was changed. Change 2 (change): There is no slide "nope"'),
    });
    expect((await maria.json<Presentation>(`/presentations/${id}`)).sections[0]!.slides).toHaveLength(1);
    await tool('ordo_edit_deck', {
      deck: id,
      rev: 2,
      look: false,
      changes: [{ do: 'change', slide: 's1', set: [{ id: 't', text: 'Two' }] }],
    });
    const late = await tool('ordo_edit_deck', {
      deck: id,
      rev: 2,
      look: false,
      changes: [{ do: 'remove', slide: 's1' }],
    });
    expect(late).toMatchObject({ refused: true, text: expect.stringContaining('is at rev 3 now') });
  });

  it('changes no deck that others rely on: it offers a copy, which is private', async () => {
    const mine = deckOf(
      (await deckWith({ title: 'Shared', changes: [add('s1', text())], look: false })).text,
    );
    await maria.json(`/presentations/${mine}/shares`, {
      method: 'PUT',
      json: { with: { kind: 'everyone' }, can: 'edit' },
    });
    for (const k of [key, letIn(ben, true)]) {
      const no = await tool('ordo_edit_deck', { deck: mine, rev: 2, changes: [], look: false }, k);
      expect(no).toMatchObject({
        refused: true,
        text: expect.stringContaining('ordo_create_deck (copy_of)'),
      });
    }
    const copy = await tool('ordo_create_deck', { copy_of: mine, title: 'A copy' }, letIn(ben, true));
    expect((await maria.fetch(`/presentations/${deckOf(copy.text)}`)).status).toBe(404);
    expect(
      (await ben.json<Presentation>(`/presentations/${deckOf(copy.text)}`)).sections[0]!.slides,
    ).toHaveLength(1);
  });

  it('tells nobody of a deck they may not open', async () => {
    const id = deckOf(
      (await deckWith({ title: 'Xylophone', changes: [add('s1', text())], look: false })).text,
    );
    const k = letIn(ben, true);
    expect((await tool('ordo_find_decks', { query: 'Xylophone' }, k)).text).toContain('No decks found');
    for (const [name, args] of [
      ['ordo_read_slides', { deck: id }],
      ['ordo_see_slides', { deck: id, slides: [1] }],
      ['ordo_create_deck', { copy_of: id, title: 'x' }],
      ['ordo_edit_deck', { deck: id, rev: 2, changes: [] }],
    ] as const)
      expect(await tool(name, args, k)).toMatchObject({
        refused: true,
        text: expect.stringContaining('There is no deck'),
      });
  });

  it('never gives the words of a licensed Bible, and never writes others over them', async () => {
    const s = lyricSlide(`16 ${ESV}`, DEFAULT_THEME);
    const [box] = s.objects as TextObject[];
    const verse = {
      ...s,
      notes: 'For me alone',
      objects: [
        {
          ...box!,
          id: 'v',
          passage: {
            id: 'r',
            translation: 'ESV',
            book: 'John',
            provider: 'esv.org',
            fetchedAt: '',
            end: 21,
            marks: [{ at: 0, digits: 2, chapter: 3, verse: 16 }],
          },
        },
      ],
    } as Slide;
    const id = newId();
    await maria.json('/presentations', {
      method: 'POST',
      json: {
        id,
        title: 'Verses',
        kind: 'slides',
        meta: { tags: [] },
        sections: [{ id: 'a', label: '', short: '', slides: [verse] }],
        arrangements: [],
        archived: false,
      },
    });
    const t = (await tool('ordo_read_slides', { deck: id, slides: [1] })).text;
    expect(t).not.toContain(ESV);
    expect(t).toContain('For God so loved the world');
    expect(t).toContain('notes: For me alone');
    // The outline only says that there are some.
    expect((await tool('ordo_read_slides', { deck: id })).text).toMatch(/\+ notes$/);
    const no = await change(id, [{ do: 'change', slide: verse.id, set: [{ id: 'v', text: 'Other words' }] }]);
    expect(no).toMatchObject({ refused: true, text: expect.stringContaining('cannot be typed over') });
    await change(id, [{ do: 'change', slide: verse.id, set: [{ id: 'v', size: 99 }] }]);
    const kept = (await maria.json<Presentation>(`/presentations/${id}`)).sections[0]!.slides[0]!
      .objects[0] as TextObject;
    expect(kept.text).toContain(ESV);
    expect(kept.style.fontSizePx).toBe(99);
    expect(JSON.stringify(veiled(verse))).not.toContain(ESV);
  });

  it('takes slides by number, clears one, and knows its fonts', async () => {
    const r = await deckWith({
      title: 'N',
      look: false,
      changes: [
        add('a', text()),
        add('b', text({ id: 'x' })),
        { do: 'move', slide: 2, after: 'start' },
        { do: 'change', slide: 1, clear: true, add: [text({ id: 'y' })] },
      ],
    });
    const p = await maria.json<Presentation>(`/presentations/${deckOf(r.text)}`);
    expect(p.sections[0]!.slides.map((s) => s.id)).toEqual(['b', 'a']);
    // The background stays.
    expect(p.sections[0]!.slides[0]!.objects.map((o) => o.origin?.role ?? o.id)).toEqual(['bg', 'y']);
    const no = await deckWith({
      title: 'F',
      changes: [add('a', text({ font: 'Comic Sans' }))],
    });
    expect(no).toMatchObject({
      refused: true,
      text: expect.stringMatching(/no font "Comic Sans" here. There are: .*Inter/),
    });
  });

  it('draws nothing during a service, and lets the browser go', async () => {
    const painter = new Painter({ live: { mode: () => 'live' } } as never);
    const slide = { id: 's', objects: [] } as Slide;
    await expect(painter.draw({} as Presentation, [slide])).rejects.toThrow('A service is running');
  });

  it('looks a passage up itself', async () => {
    const r = await deckWith({
      title: 'Psalm',
      look: false,
      changes: [add('s1', { type: 'passage', ref: 'Psalm 46:10', x: 0, y: 0, w: 900, h: 400 })],
    });
    const o = (await maria.json<Presentation>(`/presentations/${deckOf(r.text)}`)).sections[0]!.slides[0]!
      .objects[1] as TextObject;
    expect(o.text).toMatch(/^“Be still.*\nPsalm 46:10 \(WEB-P\)$/s);
    expect(o.passage).toMatchObject({ translation: 'web-protestant', book: 'Psalm' });
  });

  it('marks words in a passage, and leaves out what was not asked for', async () => {
    const at = { type: 'passage', ref: 'John 3:16-17', x: 0, w: 900, h: 400 };
    const r = await deckWith({
      title: 'Marked',
      look: false,
      changes: [
        add(
          's1',
          {
            ...at,
            id: 'p',
            y: 0,
            size: 80,
            numbers: false,
            reference: false,
            spans: [{ find: 'eternal life', color: '#ffcc00' }],
          },
          { ...at, id: 'q', y: 500, size: 50 },
        ),
      ],
    });
    const deck = await maria.json<Presentation>(`/presentations/${deckOf(r.text)}`);
    const [, p, q] = deck.sections[0]!.slides[0]!.objects as TextObject[];
    expect(p!.text).not.toMatch(/WEB-P|\d/);
    expect(p!.runs).toHaveLength(1);
    expect(p!.text.slice(p!.runs![0]!.start, p!.runs![0]!.end)).toBe('eternal life');
    expect(q!.text).toMatch(/16.*17.*\nJohn 3:16[-–]17 \(WEB-P\)$/s);
    // The reference is never smaller than what can be read.
    expect(q!.runs!.at(-1)!.sizeScale! * 50).toBeCloseTo(36);
  });

  it('puts a QR code on a slide as the editor makes it', async () => {
    const at = { type: 'qr', id: 'code', x: 1300, y: 300, w: 500, h: 420 };
    const r = await deckWith({
      title: 'Sign up',
      look: false,
      changes: [add('s1', { ...at, text: 'church.example/retreat' })],
    });
    const id = deckOf(r.text);
    const code = async () =>
      (await maria.json<Presentation>(`/presentations/${id}`)).sections[0]!.slides[0]!.objects[1]!;
    expect(await code()).toMatchObject({
      id: 'code',
      qr: 'https://church.example/retreat',
      alt: 'QR code for church.example/retreat',
      // A square, whatever was asked for.
      box: { x: 1300, y: 300, w: 420, h: 420 },
      decor: { parts: [{}, {}] },
    });
    const t = (await tool('ordo_read_slides', { deck: id, slides: [1] })).text;
    expect(t).toContain('"type":"qr"');
    expect(t).toContain('"text":"https://church.example/retreat"');
    const set = (o: object) => change(id, [{ do: 'change', slide: 1, set: [{ id: 'code', ...o }] }]);
    await set({ text: 'https://church.example/new' });
    expect(await code()).toMatchObject({ qr: 'https://church.example/new' });
    expect(await set({ fill: '#ff0000' })).toMatchObject({
      refused: true,
      text: expect.stringContaining('black on white'),
    });
    expect(await set({ text: 'x'.repeat(400) })).toMatchObject({
      refused: true,
      text: expect.stringContaining('too long'),
    });
  });

  it.skipIf(!CHROMIUM)(
    'draws every picture 640 x 360, and says what somebody in the room would notice',
    async () => {
      const r = await deckWith({
        title: 'Look',
        changes: [
          add(
            's1',
            text({ id: 'good', size: 120, color: '#ffffff' }),
            text({
              id: 'long',
              y: 400,
              h: 60,
              size: 90,
              text: 'far too many words for a box that is this low',
              w: 500,
              color: '#ffffff',
            }),
            text({
              id: 'narrow',
              y: 600,
              w: 200,
              h: 300,
              size: 90,
              text: 'Procrastinators',
              color: '#ffffff',
            }),
            text({ id: 'faint', y: 800, x: 1100, size: 20, color: '#1b2833' }),
          ),
        ],
      });
      expect(r.pictures).toHaveLength(1);
      const jpeg = Buffer.from(r.pictures[0]!.data!, 'base64');
      const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
      expect([jpeg.readUInt16BE(sof + 7), jpeg.readUInt16BE(sof + 5)]).toEqual([640, 360]);
      expect(r.text).toMatch(/long .* runs \d+ px past its box/);
      expect(r.text).toMatch(/narrow .* too narrow for "Procrastinators"/);
      expect(r.text).toMatch(/faint .* hard to see/);
      expect(r.text).toMatch(/faint .* is 20 px: too small/);
      expect(r.text).not.toMatch(/- good/);
      expect(r.text).not.toMatch(/edge of the slide/);
    },
  );
});

it('has no such tools where the trial is off', async () => {
  const h = await accountsHub();
  const s = new Assistants(h.db);
  s.save({ enabled: true, lyrics: true });
  const who = addPerson(h, { name: 'Maria', booth: 'view' });
  const url = `${h.url.replace('127.0.0.1', 'localhost')}/api/v1/mcp`;
  const { access } = s.letIn({ person: who.id, client: 'c', name: 'Claude', audience: url, decks: true });
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${access}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  expect(await r.text()).not.toContain('ordo_edit_deck');
  await h.cleanup();
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
);
for (const [mode, start] of [
  ['one process', accountsHub],
  ['two processes', accountsTwoProcesses],
] as const)
  describe(`somebody with Decks and without Booth, ${mode}`, () => {
    const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
    const BACK = 'https://claude.ai/api/mcp/auth_callback';
    let h: Awaited<ReturnType<typeof start>>;
    let dora: PersonClient;
    let base: string;
    let key: string;
    const mcp = async (method: string, params: object) => {
      const r = await fetch(`${base}/api/v1/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const body = await r.text();
      return {
        status: r.status,
        result: r.ok
          ? JSON.parse(body.startsWith('{') ? body : /^data: (.*)$/m.exec(body)![1]!).result
          : undefined,
      };
    };
    const say = async (name: string, args: object = {}) =>
      (await mcp('tools/call', { name, arguments: args })).result.content[0].text as string;
    const sendTo = async () => /curl -T photo.jpg "([^"]+)"/.exec(await say('ordo_add_pictures'))![1]!;
    /** As curl -T does: no type is said. */
    const put = (url: string, body: Buffer) => fetch(url, { method: 'PUT', body: new Uint8Array(body) });
    const db = () => placeOf(h).db;

    beforeAll(async () => {
      h = await start({
        assistantDecks: true,
        fetch: (async () =>
          Response.json({ client_id: CLAUDE, client_name: 'Claude', redirect_uris: [BACK] })) as never,
      });
      base = placeOf(h).url.replace('127.0.0.1', 'localhost');
      new Assistants(db()).save({ enabled: true, lyrics: true });
      dora = addPerson(h, { name: 'Dora', booth: 'none' });
    });
    afterAll(() => ('cleanup' in h ? h.cleanup() : h.close()));

    it('lets an assistant in, for decks alone', async () => {
      const verifier = 'v'.repeat(50);
      const q = new URLSearchParams({
        client_id: CLAUDE,
        redirect_uri: BACK,
        response_type: 'code',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
      const r = await fetch(`${base}/api/v1/mcp/authorize?${q}`, { redirect: 'manual' });
      const ask = r.headers.get('location')!.split('#/assistant/')[1]!;
      const shown = await dora.json<object>(`/assistants/asks/${ask}`);
      expect(shown).toMatchObject({ decks: true });
      expect(shown).not.toHaveProperty('songs');
      const { to } = await dora.json<{ to: string }>(`/assistants/asks/${ask}`, {
        method: 'POST',
        json: { allow: true },
      });
      const t = await fetch(`${base}/api/v1/mcp/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: CLAUDE,
          redirect_uri: BACK,
          code_verifier: verifier,
          code: new URL(to).searchParams.get('code')!,
        }),
      });
      key = ((await t.json()) as { access_token: string }).access_token;
      const { tools } = (await mcp('tools/list', {})).result as { tools: { name: string }[] };
      expect(tools.map((x) => x.name)).toEqual([
        'ordo_find_decks',
        'ordo_read_slides',
        'ordo_see_slides',
        'ordo_add_pictures',
        'ordo_create_deck',
        'ordo_edit_deck',
      ]);
    });

    it('takes a picture through a link, as the person’s own', async () => {
      const r = await put(`${(await sendTo()).split('?')[0]}?name=Our%20church.png`, PNG);
      expect(r.status).toBe(200);
      const m = (await r.json()) as { id: string; name: string };
      expect(m.name).toBe('Our church');
      expect((await dora.fetch(`/media/${m.id}`)).status).toBe(200);
      const other = addPerson(h, { name: 'Ben' });
      expect((await other.fetch(`/media/${m.id}`)).status).toBe(404);
      const deck = /deck (\S+)/.exec(await say('ordo_create_deck', { title: 'With a photo' }))![1]!;
      const made = await say('ordo_edit_deck', {
        deck,
        rev: 1,
        look: false,
        changes: [{ do: 'add', elements: [{ type: 'image', media: m.id, x: 0, y: 0, w: 1920, h: 1080 }] }],
      });
      expect(made).toContain('Changed "With a photo" | deck');
    });

    it('takes nothing but pictures, and nothing without a link that still counts', async () => {
      const url = await sendTo();
      expect(
        (await put(url, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).status,
      ).toBe(415);
      expect((await put(url, Buffer.from('hello'))).status).toBe(415);
      expect((await put(url.replace(/pictures\/[\w-]+/, `pictures/${'x'.repeat(43)}`), PNG)).status).toBe(
        404,
      );
      expect((await put(url, Buffer.alloc(26 * 1024 * 1024, PNG))).status).toBe(413);
      // It ends with the assistant that asked for it.
      db().prepare(`UPDATE users SET decks = 0 WHERE id = ?`).run(dora.id);
      expect((await put(url, PNG)).status).toBe(404);
      expect((await mcp('tools/list', {})).status).toBe(401);
      db().prepare(`UPDATE users SET decks = 1 WHERE id = ?`).run(dora.id);
      expect((await put(url, PNG)).status).toBe(200);
      new Assistants(db()).endOf(dora.id);
      expect((await put(url, PNG)).status).toBe(404);
    });
  });
