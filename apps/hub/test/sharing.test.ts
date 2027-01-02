import { newId, type Presentation, type Slide } from '@ordo/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import type { Library } from '../src/library.ts';
import { sharedSlide, Sharing } from '../src/sharing.ts';
import { type Client, client, EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub } from './helpers.ts';

/** Comments and links to one deck (design/31 W11, ADR 0022). */
type Link = { id: string; secret: string; can: string; expiresAt: string };
type Shared = { title: string; slides: Slide[]; pictures: Record<string, string>; fonts: unknown[] };
type Comment = { id: string; slideId: string; text: string; name: string; guest?: true; replyTo?: string };

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** A tenth of a second of silence. */
function wav(): Uint8Array<ArrayBuffer> {
  const b = Buffer.alloc(44 + 1600);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + 1600, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16_000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(1600, 40);
  return new Uint8Array(b);
}

let hub: TestHub;
let editor: Client;
beforeAll(async () => {
  hub = await startHub();
  editor = await login(hub.url, EDIT_PIN);
});
afterAll(() => hub.cleanup());

async function picture(name: string, tail: string): Promise<{ id: string; hash: string }> {
  const form = new FormData();
  // Bytes after the end of a PNG are ignored: a file of its own for each picture.
  form.append('file', new Blob([PNG, tail], { type: 'image/png' }), name);
  const r = (await editor.json('/media', { method: 'POST', body: form })) as never;
  const m = (Array.isArray(r) ? r[0] : r) as { id: string; original: { hash: string } };
  return { id: m.id, hash: m.original.hash };
}
const image = (mediaId: string) => ({
  id: newId(),
  type: 'image',
  mediaId,
  box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
  fit: 'contain',
  opacity: 1,
});

async function deck(slides: Partial<Slide>[]): Promise<Presentation> {
  return editor.json('/presentations', {
    method: 'POST',
    json: {
      id: newId(),
      rev: 1,
      title: 'Sunday',
      kind: 'slides',
      meta: { tags: ['private tag'] },
      sections: [
        {
          id: newId(),
          label: 'S',
          short: 'S',
          slides: slides.map((s) => ({ id: newId(), objects: [], ...s })),
        },
      ],
      arrangements: [],
      archived: false,
    },
  });
}
const link = (p: Presentation, o: Record<string, unknown> = {}): Promise<Link> =>
  editor.json(`/presentations/${p.id}/links`, {
    method: 'POST',
    json: { can: 'comment', notes: false, days: 7, ...o },
  });
async function guest(l: Link): Promise<Client> {
  const c = client(hub.url);
  const r = await c.fetch(`/shared/${l.id}/open`, { method: 'POST', json: { secret: l.secret } });
  expect(r.status).toBe(204);
  return c;
}
const status = async (c: Client, path: string, init?: Parameters<Client['fetch']>[1]) =>
  (await c.fetch(path, init)).status;

describe('a link to one deck', () => {
  it('shows the slides without the notes, the hidden ones and their files', async () => {
    const [shown, secret] = [await picture('a.png', 'a'), await picture('b.png', 'b')];
    const p = await deck([
      { objects: [image(shown.id)] as never, notes: 'say this quietly' },
      { hidden: true, objects: [image(secret.id)] as never, notes: 'hidden words' },
    ]);
    const l = await link(p);
    const g = await guest(l);
    const v = (await g.json(`/shared/${l.id}`)) as Shared;
    expect(v.title).toBe('Sunday');
    expect(v.slides).toHaveLength(1);
    expect(v.pictures).toEqual({ [shown.id]: shown.hash });
    const all = JSON.stringify(v);
    for (const word of ['quietly', 'hidden words', 'private tag', secret.id, secret.hash])
      expect(all).not.toContain(word);
    expect(await status(g, `/shared/${l.id}/files/${shown.hash}`)).toBe(200);
    // A file of the library, even one of this deck, that the guest is not shown.
    expect(await status(g, `/shared/${l.id}/files/${secret.hash}`)).toBe(404);

    const withNotes = await link(p, { notes: true });
    const v2 = (await (await guest(withNotes)).json(`/shared/${withNotes.id}`)) as Shared;
    expect(v2.slides[0]!.notes).toBe('say this quietly');
    expect(JSON.stringify(v2)).not.toContain('hidden words');
  });

  it('shows an empty box as nothing: what it asks for is for editors', async () => {
    const box = {
      id: newId(),
      type: 'text',
      text: '',
      prompt: 'Sermon title',
      box: { x: 0, y: 0, w: 900, h: 200, rotation: 0 },
      style: { fontFamily: 'Inter', fontSizePx: 60, color: { r: 0, g: 0, b: 0, a: 1 } },
      opacity: 1,
      origin: { src: 'ordo', ph: 'title' },
    };
    const p = await deck([{ objects: [box] as never }]);
    expect(JSON.stringify(p)).toContain('Sermon title');
    const l = await link(p);
    const v = (await (await guest(l)).json(`/shared/${l.id}`)) as Shared;
    expect(v.slides).toHaveLength(1);
    expect(JSON.stringify(v)).not.toContain('Sermon title');
  });

  it('says that a slide has a sound, and nothing of which', async () => {
    const form = new FormData();
    form.append('file', new Blob([wav()], { type: 'audio/wav' }), 'Our secret song.wav');
    const r = (await editor.json('/media', { method: 'POST', body: form })) as never;
    const song = (Array.isArray(r) ? r[0] : r) as { id: string; original: { hash: string } };
    const audio = { mediaId: song.id, start: 'auto' as const };
    const p = await deck([
      { audio },
      {},
      { audio: { ...audio, muted: true } },
      { hidden: true, audio },
      { audio: { mediaId: 'gone' } },
    ]);
    const l = await link(p);
    const g = await guest(l);
    const v = (await g.json(`/shared/${l.id}`)) as Shared & { sounds?: string[] };
    expect(v.sounds).toEqual([p.sections[0]!.slides[0]!.id]);
    const all = JSON.stringify(v);
    for (const word of ['secret song', song.id, song.original.hash, 'gone', '"audio"'])
      expect(all).not.toContain(word);
    expect(await status(g, `/shared/${l.id}/files/${song.original.hash}`)).toBe(404);
    const quiet = await link(await deck([{}]));
    expect(await (await guest(quiet)).json(`/shared/${quiet.id}`)).not.toHaveProperty('sounds');
  });

  it('opens nothing else of the hub', async () => {
    const p = await deck([{}]);
    const other = await deck([{}]);
    const l = await link(p);
    const l2 = await link(other);
    const g = await guest(l);
    for (const path of [
      '/presentations',
      `/presentations/${p.id}`,
      `/presentations/${p.id}/comments`,
      `/presentations/${p.id}/links`,
      '/library/snapshot',
      '/media',
      '/settings',
      '/bible',
      '/bible/credits',
      '/live',
      '/live/summary',
      `/files/${'a'.repeat(64)}`,
    ])
      expect(await status(g, path), path).toBe(401);
    // One link's secret is no other link's.
    expect(await status(g, `/shared/${l2.id}`)).toBe(404);
    expect(await status(g, `/shared/${l2.id}/open`, { method: 'POST', json: { secret: l.secret } })).toBe(
      404,
    );
    // Without the secret, and with a wrong one, a link looks as if it never was.
    const nobody = client(hub.url);
    expect(await status(nobody, `/shared/${l.id}`)).toBe(404);
    expect(await status(nobody, `/shared/${l.id}/open`, { method: 'POST', json: { secret: 'x' } })).toBe(404);
    expect(await status(nobody, '/shared/nothing')).toBe(404);
  });

  it('gives its secret once, in a cookie no page and no other path reads', async () => {
    const l = await link(await deck([{}]));
    const r = await fetch(`${hub.url}/api/v1/shared/${l.id}/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: l.secret }),
    });
    const cookie = r.headers.getSetCookie()[0]!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toContain(`Path=/api/v1/shared/${l.id}`);
    const p = await deck([{}]);
    await link(p);
    expect(JSON.stringify(await editor.json(`/presentations/${p.id}/links`))).not.toContain('secret');
  });

  it('ends at once when it is ended, the deck is archived or deleted, or the edit PIN changes', async () => {
    const p = await deck([{}]);
    const [one, two] = [await link(p), await link(p)];
    const [g1, g2] = [await guest(one), await guest(two)];
    expect(await status(g1, `/shared/${one.id}`)).toBe(200);
    await editor.fetch(`/presentations/${p.id}/links/${one.id}`, { method: 'DELETE' });
    expect(await status(g1, `/shared/${one.id}`)).toBe(404);
    expect(await status(g2, `/shared/${two.id}`)).toBe(200);
    const saved = (await editor.json(`/presentations/${p.id}`)) as Presentation;
    await editor.json(`/presentations/${p.id}`, { method: 'PUT', json: { ...saved, archived: true } });
    expect(await status(g2, `/shared/${two.id}`)).toBe(404);

    const q = await deck([{}]);
    const three = await link(q);
    const g3 = await guest(three);
    const operator = await login(hub.url, OPERATE_PIN);
    await operator.json('/auth/pins', { method: 'PUT', json: { editPin: '333333' } });
    expect(await status(g3, `/shared/${three.id}`)).toBe(404);
    editor = await login(hub.url, '333333');

    const four = await link(q);
    const g4 = await guest(four);
    await editor.fetch(`/presentations/${q.id}`, { method: 'DELETE' });
    expect(await status(g4, `/shared/${four.id}`)).toBe(404);
  });

  it('is made by an editor only, for 90 days at most', async () => {
    const p = await deck([{}]);
    const g = await guest(await link(p));
    expect(
      await status(g, `/presentations/${p.id}/links`, {
        method: 'POST',
        json: { can: 'view', notes: true, days: 1 },
      }),
    ).toBe(401);
    expect(
      await status(editor, `/presentations/${p.id}/links`, {
        method: 'POST',
        json: { can: 'view', notes: true, days: 91 },
      }),
    ).toBe(400);
  });
});

describe('what a stranger can ask of the hub', () => {
  it('a body without a PIN is small', async () => {
    const c = client(hub.url);
    const big = { secret: 'x'.repeat(40_000) };
    expect(await status(c, '/shared/nothing/open', { method: 'POST', json: big })).toBe(413);
    expect(await status(c, '/shared/nothing/comments', { method: 'POST', json: big })).toBe(413);
    expect(await status(c, '/auth/pin', { method: 'POST', json: { pin: 'x'.repeat(40_000) } })).toBe(413);
  });
  it('a link is read so often a minute and no more', async () => {
    const l = await link(await deck([{}]));
    const g = await guest(l);
    const seen = new Set<number>();
    for (let i = 0; i < 201; i++) seen.add(await status(g, `/shared/${l.id}?rev=1`));
    expect([...seen]).toEqual([204, 429]);
  });
});

describe('comments', () => {
  it('a guest comments, an editor answers and resolves; the deck is not saved', async () => {
    const p = await deck([{}, { hidden: true }]);
    const [slide, hidden] = p.sections[0]!.slides;
    const at = `/presentations/${p.id}/comments`;
    await editor.json(at, {
      method: 'POST',
      json: { slideId: hidden!.id, name: 'Maria', text: 'Secret plan' },
    });
    const l = await link(p);
    const g = await guest(l);
    const mine = (await g.json(`/shared/${l.id}/comments`, {
      method: 'POST',
      json: { slideId: slide!.id, name: 'Sam', text: ' Is this\nthe right verse?\u0000 ' },
    })) as Comment[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ name: 'Sam', text: 'Is this\nthe right verse?', guest: true });
    // A guest neither writes on a hidden slide nor answers what is said there.
    const say = (json: unknown) => status(g, `/shared/${l.id}/comments`, { method: 'POST', json });
    const all = (await editor.json(at)) as Comment[];
    const theirs = all.find((c) => c.name === 'Maria')!;
    expect(await say({ slideId: hidden!.id, text: 'x' })).toBe(404);
    expect(await say({ slideId: slide!.id, replyTo: theirs.id, text: 'x' })).toBe(404);
    expect(await say({ slideId: slide!.id, text: '  ' })).toBe(400);

    await editor.json(at, {
      method: 'POST',
      json: { slideId: slide!.id, replyTo: mine[0]!.id, name: 'Maria', text: 'It is' },
    });
    const done = (await editor.json(`${at}/${mine[0]!.id}`, {
      method: 'PUT',
      json: { resolved: true, name: 'Maria' },
    })) as (Comment & { resolvedBy?: string })[];
    expect(done.find((c) => c.id === mine[0]!.id)!.resolvedBy).toBe('Maria');
    expect(await g.json(`/shared/${l.id}/comments`)).toHaveLength(2);
    expect(((await editor.json(`/presentations/${p.id}`)) as Presentation).rev).toBe(p.rev);
    // Deleting a comment takes its answers.
    expect(await editor.json(`${at}/${mine[0]!.id}`, { method: 'DELETE' })).toHaveLength(1);
  });

  it('a link that only shows the deck gives and takes no comments', async () => {
    const p = await deck([{}]);
    const l = await link(p, { can: 'view' });
    const g = await guest(l);
    expect(await status(g, `/shared/${l.id}/comments`)).toBe(403);
    expect(
      await status(g, `/shared/${l.id}/comments`, {
        method: 'POST',
        json: { slideId: p.sections[0]!.slides[0]!.id, text: 'x' },
      }),
    ).toBe(403);
  });
});

describe('time and pace', () => {
  function shop() {
    let now = Date.parse('2026-12-24T10:00:00Z');
    const db = openDb(':memory:');
    const s = new Sharing({ db } as unknown as Library, () => now);
    return { s, db, pass: (ms: number) => (now += ms) };
  }
  it('a link ends on its day', () => {
    const { s, pass } = shop();
    const l = s.createLink('d', { can: 'view', notes: false, days: 2 });
    pass(2 * 86_400_000 - 1);
    expect(s.open(l.id, l.secret).deck).toBe('d');
    pass(1);
    expect(() => s.open(l.id, l.secret)).toThrow(/has ended/);
    expect(s.links('d')).toEqual([]);
  });
  it('a link whose record is damaged opens nothing', () => {
    const { s, db } = shop();
    const l = s.createLink('d', { can: 'view', notes: false, days: 2 });
    db.prepare(`UPDATE deck_links SET secret_hash = 'abc'`).run();
    expect(() => s.open(l.id, l.secret)).toThrow(/has ended/);
  });
  it('guests cannot fill a deck for the people who work on it; ending a link can take its comments', () => {
    const { s, pass } = shop();
    const l = s.createLink('d', { can: 'comment', notes: false, days: 9 });
    for (let i = 0; i < 200; i++) {
      s.comment('d', { slideId: 's', name: 'x', text: 'y' }, l.id);
      pass(60_000);
    }
    expect(() => s.comment('d', { slideId: 's', name: 'x', text: 'y' }, l.id)).toThrow(/no room/);
    const [first] = s.comment('d', { slideId: 's', name: 'Maria', text: 'ours' });
    s.comment('d', { slideId: 's', replyTo: first!.id, name: 'Maria', text: 'an answer' });
    // What others answered to a guest goes with the guest's words, and is counted for the question.
    expect(s.links('d')[0]).toMatchObject({ comments: 200, answers: 1 });
    s.endLink('d', l.id, { comments: true });
    expect(s.comments('d').map((c) => c.text)).toEqual(['ours']);
  });
  it('one link cannot flood a deck with comments', () => {
    const { s, pass } = shop();
    const say = () => s.comment('d', { slideId: 's', name: 'x', text: 'y' }, 'l');
    for (let i = 0; i < 30; i++) say();
    expect(say).toThrow(/many comments/);
    pass(10 * 60_000);
    expect(say()).toHaveLength(31);
  });
});

it('a shared object leaves out where it came from and what is not drawn', () => {
  const text = (o: object) => ({ id: 't', type: 'text', text: 'Shown\nNot yet', ...o });
  const [a] = sharedSlide(
    {
      id: 's',
      objects: [text({ origin: { src: 'pptx', role: 'body' }, paras: [null, { hidden: true }] })],
    } as unknown as Slide,
    false,
  ).objects as unknown as Record<string, unknown>[];
  expect(a!.origin).toBeUndefined();
  expect(a!.text).toBe('Shown\nxxx xxx');
  // Shown as its PowerPoint picture: only what someone put over it.
  const pictured = sharedSlide(
    {
      id: 's',
      objects: [text({ origin: { src: 'pptx' } }), text({ id: 'own' })],
      pptx: { fileId: 'f', index: 0, class: 'native', version: 1, show: 'picture', refMediaId: 'm' },
    } as unknown as Slide,
    false,
  );
  expect(pictured.objects.map((o) => o.id)).toEqual(['own']);
});

it('a shared slide holds only the fields listed for it', () => {
  const s = {
    id: 's',
    objects: [],
    notes: 'n',
    hidden: true,
    secondOf: { by: 'Sam', of: 'x' },
    midi: { preset: 'x' },
    imported: { fileId: 'the-file', page: 3, imageMediaId: 'm', textBoxes: [{ text: 'words' }] },
    pptx: { fileId: 'the-pptx', index: 1, class: 'native', version: 1, notes: ['n'], artText: 'art' },
    later: 'a field nobody thought of',
  } as unknown as Slide;
  expect(sharedSlide(s, false)).toEqual({
    id: 's',
    objects: [],
    imported: { fileId: 'shared', page: 0, imageMediaId: 'm' },
  });
});
