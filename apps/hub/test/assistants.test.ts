/** Assistants (design/52): the sign-in as Claude does it, what the keys open and when they end, and what the tools answer. */
import { createHash } from 'node:crypto';
import { DEFAULT_THEME, lyricSlide, newId, type Playlist, Presentation, type Slide } from '@ordo/domain';
import type { AssistantAsk, AssistantRow, AssistantSettingsRes } from '@ordo/protocol';
import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Makers, mayReturnTo } from '../src/assistants/makers.ts';
import { forAssistant } from '../src/assistants/scripture.ts';
import { AGAIN_MS, Assistants } from '../src/assistants/store.ts';
import type { FetchLike } from '../src/config.ts';
import {
  accountsHub,
  accountsTwoProcesses,
  addPerson,
  type PersonClient,
  pinIn,
  placeOf,
} from './accounts-helpers.ts';
import { startHub, type TestHub } from './helpers.ts';
import type { TwoProcesses } from './phones-helpers.ts';

const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CODE = 'https://claude.ai/oauth/claude-code-client-metadata';
const BACK = 'https://claude.ai/api/mcp/auth_callback';
const DOCS: Record<string, object> = {
  [CLAUDE]: { client_id: CLAUDE, client_name: 'Claude', redirect_uris: [BACK] },
  [CODE]: { client_id: CODE, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback'] },
};
const asked: string[] = [];
const fetchDocs = (async (url: string) => {
  asked.push(url);
  return DOCS[url] ? Response.json(DOCS[url]) : new Response('no', { status: 404 });
}) as unknown as FetchLike;

const ESV = 'LICENSED-ESV-WORDS';
const verse = (translation: string, passage: object = {}): Slide => {
  const s = lyricSlide(`16 ${ESV}\nJohn 3:16 (${translation})`, DEFAULT_THEME);
  const [box, ...rest] = s.objects;
  const known = {
    id: 'r1',
    translation,
    book: 'John',
    provider: 'esv.org',
    fetchedAt: '2026-12-01',
    end: 3 + ESV.length,
    marks: [{ at: 0, digits: 2, chapter: 3, verse: 16 }],
    ...passage,
  };
  return { ...s, objects: [{ ...box!, passage: known } as Slide['objects'][number], ...rest] };
};
const song = (id: string, title: string, meta: object, words: (string | Slide)[]): Presentation =>
  Presentation.parse({
    id,
    title,
    kind: 'song',
    meta: { tags: [], ...meta },
    sections: words.map((w, i) => ({
      id: `${id}-${i}`,
      label: `Verse ${i + 1}`,
      short: `V${i + 1}`,
      slides: [typeof w === 'string' ? lyricSlide(w, DEFAULT_THEME) : w],
    })),
  });

const pkce = () => {
  const verifier = `${newId()}${newId()}`.replace(/[^\w]/g, '');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};
type Keys = { access_token: string; refresh_token: string; expires_in: number };

for (const [mode, start] of [
  ['one process', accountsHub],
  ['two processes', accountsTwoProcesses],
] as const)
  describe(`assistants, ${mode}`, () => {
    let h: TestHub | TwoProcesses;
    let ruth: PersonClient;
    let grace: PersonClient;
    let sam: PersonClient;
    let base: string;
    const sunday = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

    const authorize = (q: Record<string, string>) =>
      fetch(`${base}/api/v1/mcp/authorize?${new URLSearchParams(q)}`, { redirect: 'manual' });
    const place = (r: Response) => r.headers.get('location') ?? '';
    const form = (path: string, body: Record<string, string>) =>
      fetch(`${base}/api/v1/mcp/${path}`, { method: 'POST', body: new URLSearchParams(body) });
    /** From the button in Claude to its keys. */
    const signIn = async (who: PersonClient, more: { client?: string; back?: string } = {}) => {
      const { verifier, challenge } = pkce();
      const client_id = more.client ?? CLAUDE;
      const redirect_uri = more.back ?? BACK;
      const r = await authorize({
        client_id,
        redirect_uri,
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'xyz',
        resource: `${base}/api/v1/mcp`,
      });
      const ask = place(r).split('#/assistant/')[1]!;
      const { to } = await who.json<{ to: string }>(`/assistants/asks/${ask}`, {
        method: 'POST',
        json: { allow: true },
      });
      const back = new URL(to);
      const exchange = { grant_type: 'authorization_code', client_id, redirect_uri, code_verifier: verifier };
      return { back, exchange: { ...exchange, code: back.searchParams.get('code')! } };
    };
    const keysOf = async (who: PersonClient): Promise<Keys> =>
      (await (await form('token', (await signIn(who)).exchange)).json()) as Keys;
    const call = (key: string | undefined, body: object = { jsonrpc: '2.0', id: 1, method: 'tools/list' }) =>
      fetch(`${base}/api/v1/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify(body),
      });
    const tool = async (key: string, name: string, args: object = {}) => {
      const r = await call(key, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      expect(r.status).toBe(200);
      const text = await r.text();
      const json = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]!) as {
        result: { content: { text: string }[]; isError?: boolean };
      };
      return { text: json.result.content[0]!.text, isError: json.result.isError === true };
    };
    const set = (enabled: boolean, lyrics = true) =>
      ruth.json<AssistantSettingsRes>('/assistants/settings', { method: 'PUT', json: { enabled, lyrics } });

    beforeAll(async () => {
      h = await start({ fetch: fetchDocs });
      base = placeOf(h).url.replace('127.0.0.1', 'localhost');
      ruth = addPerson(h, { name: 'Ruth', admin: true, booth: 'run', app: 'booth' });
      grace = addPerson(h, { name: 'Grace', booth: 'prepare', app: 'booth' });
      sam = addPerson(h, { name: 'Sam', booth: 'none' });
      const well = song('well', 'It Is Well', { key: 'D', tempo: 68, ccli: '25376', tags: ['lament'] }, [
        'When peace like a river',
        'Though Satan should buffet',
      ]);
      well.sections[0]!.chart = [
        {
          text: 'When peace like a river',
          chords: [
            { at: 5, c: 'D' },
            { at: 18, c: 'G' },
          ],
        },
      ];
      for (const s of [
        well,
        song('way1', 'Way Maker', { key: 'E' }, ['You are here']),
        song('way2', 'Waymaker', { key: 'G' }, ['You are here']),
        song('psalm', 'Reading Song', {}, ['First line', verse('ESV')]),
      ])
        await grace.json('/presentations', { method: 'POST', json: s });
      await sam.json('/presentations', {
        method: 'POST',
        json: { ...song('secret', 'Private Sermon', {}, ['SECRET']), kind: 'slides' },
      });
      const plan: Playlist = {
        id: 'plan1',
        rev: 1,
        name: 'Sunday',
        serviceDate: sunday,
        serviceTime: '09:30',
        items: [
          { id: 'h', kind: 'header', title: 'Worship' },
          {
            id: 'i1',
            kind: 'presentation',
            presentationId: 'well',
            sections: ['well-0', 'well-0'],
            band: { key: 'C', leader: 'Jo' },
          },
          { id: 'i2', kind: 'presentation', presentationId: 'way1' },
        ],
        band: {
          told: { at: '2026-12-01T00:00:00Z', songs: [{ item: 'i1', title: 'It Is Well', key: 'D' }] },
        },
      };
      await grace.json('/playlists', { method: 'POST', json: plan });
      // A deck that is not Booth's cannot be put into a plan; it can be taken out of Booth afterwards.
      placeOf(h)
        .db.prepare(`UPDATE playlists SET json = json_insert(json, '$.items[#]', json(?)) WHERE id = 'plan1'`)
        .run(JSON.stringify({ id: 'i3', kind: 'presentation', presentationId: 'secret' }));
      placeOf(h)
        .db.prepare(
          `INSERT INTO band_played (service_id, item, song, title, key, at) VALUES ('s', 'i', 'well', 'It Is Well', 'C', ?)`,
        )
        .run(Date.now() - 60 * 86_400_000);
    });
    beforeEach(() => set(true));
    afterAll(() => ('cleanup' in h ? h.cleanup() : h.close()));

    it('is off until an admin turns it on, and says nothing of itself till then', async () => {
      await set(false);
      for (const p of [
        '/.well-known/oauth-protected-resource/api/v1/mcp',
        '/.well-known/oauth-authorization-server',
      ])
        expect((await fetch(`${base}${p}`)).status).toBe(404);
      expect((await call('x'.repeat(43))).status).toBe(404);
      expect(place(await authorize({ client_id: CLAUDE, redirect_uri: BACK }))).toMatch(/#\/assistant\/off$/);
      expect((await grace.fetch('/assistants/settings')).status).toBe(403);
      expect(
        (await grace.fetch('/assistants/settings', { method: 'PUT', json: { enabled: true, lyrics: true } }))
          .status,
      ).toBe(403);
    });

    it('lets Claude in by way of its own documents, and answers over MCP', async () => {
      const none = await call(undefined);
      expect(none.status).toBe(401);
      const meta = /resource_metadata="([^"]+)"/.exec(none.headers.get('www-authenticate')!)![1]!;
      const res = (await (await fetch(meta)).json()) as { resource: string; authorization_servers: string[] };
      expect(res.resource).toBe(`${base}/api/v1/mcp`);
      const as = (await (
        await fetch(`${res.authorization_servers[0]}/.well-known/oauth-authorization-server`)
      ).json()) as Record<string, unknown>;
      expect(as).toMatchObject({
        issuer: res.authorization_servers[0],
        code_challenge_methods_supported: ['S256'],
        client_id_metadata_document_supported: true,
      });
      const { back, exchange } = await signIn(grace);
      expect(back.origin + back.pathname).toBe(BACK);
      expect(back.searchParams.get('state')).toBe('xyz');
      expect(back.searchParams.get('iss')).toBe(as.issuer);
      const keys = (await (await form('token', exchange)).json()) as Keys;
      for (const versionNegotiation of [undefined, { mode: 'auto' as const }]) {
        const client = new Client(
          { name: 'test', version: '1' },
          { ...(versionNegotiation ? { versionNegotiation } : {}) },
        );
        await client.connect(
          new StreamableHTTPClientTransport(new URL(res.resource), {
            requestInit: { headers: { authorization: `Bearer ${keys.access_token}` } },
          }),
        );
        const { tools } = await client.listTools();
        expect(tools.map((t) => t.name).sort()).toEqual([
          'ordo_find_songs',
          'ordo_read_plan',
          'ordo_read_songs',
        ]);
        expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
        await client.close();
      }
      // The code counts once.
      expect((await form('token', exchange)).status).toBe(400);
    });

    it('shows who asks, and takes no for an answer', async () => {
      const { challenge } = pkce();
      const r = await authorize({
        client_id: CODE,
        redirect_uri: 'http://localhost:51234/callback',
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      const ask = place(r).split('#/assistant/')[1]!;
      expect(await grace.json<AssistantAsk>(`/assistants/asks/${ask}`)).toEqual({
        name: 'Claude Code',
        maker: 'claude.ai',
        returnsTo: 'localhost',
        lyrics: true,
      });
      const pin = await pinIn(h, 'booth');
      expect((await pin.fetch(`/assistants/asks/${ask}`)).status).toBe(403);
      // What is read is Booth's: whoever has Decks only cannot give it away.
      expect(
        (await sam.fetch(`/assistants/asks/${ask}`, { method: 'POST', json: { allow: true } })).status,
      ).toBe(403);
      const { to } = await grace.json<{ to: string }>(`/assistants/asks/${ask}`, {
        method: 'POST',
        json: { allow: false },
      });
      expect(to).toContain('http://localhost:51234/callback?error=access_denied');
      expect((await grace.fetch(`/assistants/asks/${ask}`)).status).toBe(404);
    });

    it('sends nobody to an address it does not know', async () => {
      const good = { response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256' };
      asked.length = 0;
      for (const [client_id, redirect_uri] of [
        [CLAUDE, 'https://evil.example/cb'],
        [CLAUDE, `${BACK}/../x`],
        ['https://evil.example/claude.json', BACK],
        ['http://claude.ai/oauth/mcp-oauth-client-metadata', BACK],
        ['https://claude.ai@10.0.0.1/x', BACK],
        ['https://claude.ai/nothing-here', BACK],
      ])
        expect(
          place(await authorize({ ...good, client_id: client_id!, redirect_uri: redirect_uri! })),
        ).toMatch(/#\/assistant\/unknown-assistant$/);
      expect(asked.every((u) => u.startsWith('https://claude.ai/'))).toBe(true);
      const plain = await authorize({
        ...good,
        client_id: CLAUDE,
        redirect_uri: BACK,
        code_challenge_method: 'plain',
      });
      expect(place(plain)).toContain(`${BACK}?error=invalid_request`);
      const other = await authorize({
        ...good,
        client_id: CLAUDE,
        redirect_uri: BACK,
        resource: 'https://other.example/mcp',
      });
      expect(place(other)).toContain('error=invalid_target');
    });

    it('takes no code with another proof, assistant or way back', async () => {
      for (const wrong of [
        { code_verifier: 'x'.repeat(43) },
        { client_id: CODE },
        { redirect_uri: 'https://claude.ai/other' },
        { resource: 'https://other.example/mcp' },
      ]) {
        const { exchange } = await signIn(grace);
        const r = await form('token', { ...exchange, ...(wrong as unknown as Record<string, string>) });
        expect(r.status).toBe(400);
        expect(((await r.json()) as { error: string }).error).toBe('invalid_grant');
        // And it is spent.
        expect((await form('token', exchange)).status).toBe(400);
      }
    });

    it('opens the tools with its key, and nothing else', async () => {
      const { access_token } = await keysOf(ruth);
      expect((await call(access_token)).status).toBe(200);
      for (const p of [
        '/presentations',
        '/library/snapshot',
        '/people',
        '/auth/me',
        '/playlists',
        '/band/devices',
      ]) {
        const with_ = await fetch(`${base}/api/v1${p}`, {
          headers: {
            authorization: `Bearer ${access_token}`,
            'x-ordo-token': access_token,
            cookie: `ordo_session=${access_token}`,
          },
        });
        const without = await fetch(`${base}/api/v1${p}`);
        expect([p, with_.status]).toEqual([p, without.status]);
      }
      // A person's own session is no key.
      expect(
        (await grace.fetch('/mcp', { method: 'POST', json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }))
          .status,
      ).toBe(401);
    });

    it('renews, and ends when a used renewal key comes again', async () => {
      const first = await keysOf(grace);
      const renew = (refresh_token: string) =>
        form('token', { grant_type: 'refresh_token', client_id: CLAUDE, refresh_token });
      const second = (await (await renew(first.refresh_token)).json()) as Keys;
      expect((await call(second.access_token)).status).toBe(200);
      expect(
        (
          await form('token', {
            grant_type: 'refresh_token',
            client_id: CODE,
            refresh_token: second.refresh_token,
          })
        ).status,
      ).toBe(400);
      placeOf(h)
        .db.prepare(`UPDATE assistants SET renewed_at = renewed_at - ?`)
        .run(AGAIN_MS + 1);
      expect((await renew(first.refresh_token)).status).toBe(400);
      expect((await renew(second.refresh_token)).status).toBe(400);
      expect((await call(second.access_token)).status).toBe(401);
    });

    it('ends with whoever let it in, with an admin, and when it is turned off', async () => {
      const leah = addPerson(h, { name: 'Leah', booth: 'view', app: 'booth' });
      const works = async (k: Keys) => (await call(k.access_token)).status === 200;
      const access = (json: object) => ruth.json(`/people/${leah.id}`, { method: 'PUT', json });

      let k = await keysOf(leah);
      const [mine] = await leah.json<AssistantRow[]>('/assistants');
      expect(mine).toMatchObject({ name: 'Claude' });
      expect(mine).not.toHaveProperty('person');
      expect((await grace.fetch(`/assistants/${mine!.id}`, { method: 'DELETE' })).status).toBe(404);
      expect((await grace.fetch('/assistants?all=1')).status).toBe(403);
      expect(await ruth.json<AssistantRow[]>('/assistants?all=1')).toContainEqual(
        expect.objectContaining({ id: mine!.id, person: 'Leah' }),
      );
      await leah.fetch(`/assistants/${mine!.id}`, { method: 'DELETE' });
      expect(await works(k)).toBe(false);

      k = await keysOf(leah);
      await access({ booth: 'none' });
      expect(await works(k)).toBe(false);
      await access({ booth: 'view' });
      await access({ state: 'suspended' });
      await access({ state: 'active' });
      expect(await works(k)).toBe(false);

      const back = Object.assign(addPerson(h, { name: 'Dan', booth: 'view', app: 'booth' }));
      k = await keysOf(back);
      await form('revoke', { token: k.refresh_token, client_id: CLAUDE });
      expect(await works(k)).toBe(false);
      k = await keysOf(back);
      await set(false);
      await set(true);
      expect(await works(k)).toBe(false);
      k = await keysOf(back);
      await back.fetch('/sessions', { method: 'DELETE' });
      expect(await works(k)).toBe(false);
    });

    it('reads songs: many at once, versions, filters, words with chords', async () => {
      const { access_token: k } = await keysOf(grace);
      const t = (
        await tool(k, 'ordo_find_songs', { queries: ['it is well', 'CCLI 25376', 'satan buffet', 'Oceans'] })
      ).text;
      expect(t.match(/id well/g)).toHaveLength(3);
      expect(t).toMatch(/last sung \d{4}-\d\d-\d\d in C, 1× in the last year/);
      expect(t).toContain('V2: "Though Satan should buffet"');
      expect(t).toContain('"Oceans": not in the library');
      expect((await tool(k, 'ordo_find_songs', { queries: ['way maker'] })).text).toContain(
        '2 versions: ask which one',
      );
      const f = (await tool(k, 'ordo_find_songs', { not_sung_since: '2020-01-01', keys: ['E', 'D'] })).text;
      expect(f).toContain('way1');
      expect(f).not.toContain('id well');
      expect(await tool(k, 'ordo_find_songs', { keys: ['H7'] })).toMatchObject({ isError: true });
      expect((await tool(k, 'ordo_read_songs', { ids: ['well'], chords: true })).text).toContain(
        'When [D]peace like a [G]river',
      );
      // A song that is corrected is read anew.
      const now = await grace.json<Presentation>('/presentations/way2');
      await grace.json('/presentations/way2', { method: 'PUT', json: { ...now, title: 'Way Maker (live)' } });
      expect((await tool(k, 'ordo_read_songs', { ids: ['way2'] })).text).toContain('Way Maker (live)');
    });

    it('keeps the words of songs when an admin says so, but finds by them', async () => {
      const { access_token: k } = await keysOf(grace);
      await set(true, false);
      const t =
        (await tool(k, 'ordo_find_songs', { queries: ['satan buffet'] })).text +
        (await tool(k, 'ordo_read_songs', { ids: ['well'], chords: true })).text;
      expect(t).toContain('id well');
      expect(t).toContain('Sections: Verse 1, Verse 2');
      expect(t).not.toMatch(/Though Satan|peace like|\[D\]/);
    });

    it('gives the WEB-P in place of a licensed Bible, and never changes the slide', async () => {
      const { access_token: k } = await keysOf(grace);
      const t = (await tool(k, 'ordo_read_songs', { ids: ['psalm'], chords: true })).text;
      expect(t).not.toContain(ESV);
      expect(t).toContain('For God so loved the world');
      expect(t).toContain('John 3:16 (WEB-P) [Notice: the slide shows the ESV.');
      expect((await tool(k, 'ordo_find_songs', { queries: [ESV] })).text).toContain('not in the library');
      expect(JSON.stringify(await grace.json('/presentations/psalm'))).toContain(ESV);
    });

    it('reads the next plan, and names no deck that Booth does not have', async () => {
      const { access_token: k } = await keysOf(grace);
      const t = (await tool(k, 'ordo_read_plan')).text;
      expect(t).toContain(`"Sunday", ${sunday} 09:30`);
      expect(t).toContain(
        '1. Song "It Is Well" | C (usually D) · 68 · Jo leads | order V1 V1 (for this plan only)',
      );
      expect(t).toContain('- 1. It Is Well: this order leaves out Verse 2');
      expect(t).toContain('- 2. Way Maker: no chord chart');
      expect(t).toContain('- It Is Well: now in C (was D)');
      expect(t).toMatch(/Must be settled before Go live:\n- 3\. the deck is gone or not shared/);
      expect(t).not.toMatch(/Private|SECRET/);
      expect(await tool(k, 'ordo_read_plan', { which: '1999-01-01' })).toMatchObject({
        isError: true,
        text: expect.stringContaining('Coming up: "Sunday"'),
      });
    });
  });

it('is not there on a hub without accounts', async () => {
  const h = await startHub();
  new Assistants(h.db).save({ enabled: true, lyrics: true });
  expect((await fetch(`${h.url}/.well-known/oauth-authorization-server`)).status).toBe(404);
  expect((await fetch(`${h.url}/api/v1/mcp`, { method: 'POST' })).status).toBe(404);
  await h.cleanup();
});

describe('verses', () => {
  const textOf = (s: Slide) =>
    forAssistant(song('x', 'x', {}, [s]))
      .sections[0]!.slides[0]!.objects.map((o) => ('text' in o ? o.text : ''))
      .join('');
  it('leaves the WEB-P as it is on the slide', () => {
    expect(textOf(verse('web-protestant'))).toContain(ESV);
  });
  it('never falls back to the licensed words', () => {
    for (const [book, chapter, v] of [
      ['John', 0, 0],
      ['Nowhere', 3, 16],
      ['Acts', 8, 37],
    ] as const) {
      const t = textOf(verse('NIV', { book, marks: [{ at: 0, digits: 0, chapter, verse: v }] }));
      expect(t).not.toContain(ESV);
      expect(t).toContain('could not find these verses');
    }
  });
  it('knows slides from before boxes knew their verses', () => {
    const t = textOf({
      ...lyricSlide(ESV, DEFAULT_THEME),
      scripture: {
        ref: { translation: 'ESV', book: 'John', chapter: 3, verseFrom: 16, verseTo: 17 },
        text: ESV,
        fetchedAt: '',
        provider: 'esv.org',
      },
    } as Slide);
    expect(t).not.toContain(ESV);
    expect(t).toContain('John 3:16');
  });
});

describe('the makers of assistants', () => {
  it('asks for a document once in an hour, and not without end', async () => {
    let now = 0;
    let n = 0;
    const m = new Makers(
      (async (u: string) => {
        n++;
        return fetchDocs(u);
      }) as unknown as FetchLike,
      () => now,
    );
    await m.read(CLAUDE);
    expect(await m.read(CLAUDE)).toMatchObject({ name: 'Claude' });
    expect(n).toBe(1);
    for (let i = 0; i < 40; i++) await m.read(`https://claude.ai/x${i}`);
    expect(n).toBe(30);
    now = 2 * 3_600_000;
    await m.read(CLAUDE);
    expect(n).toBe(31);
  });
  it('lets a program on the computer use any port, and nothing else differ', () => {
    const a = { returns: ['http://localhost/callback', 'https://claude.ai/cb'] };
    expect(mayReturnTo(a, 'http://localhost:4000/callback')).toBe(true);
    for (const to of [
      'http://127.0.0.1:4000/callback',
      'http://localhost:4000/other',
      'http://localhost:4000/callback?x=1',
      'https://claude.ai:444/cb',
      'http://claude.ai/cb',
      'javascript:alert(1)',
    ])
      expect([to, mayReturnTo(a, to)]).toEqual([to, false]);
  });
});
