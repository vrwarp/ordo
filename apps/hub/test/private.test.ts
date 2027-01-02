/**
 * The stranger test (design/34 §6): one person has private things on the hub, one of each kind and each with a name that is
 * nowhere else, and everyone else asks every route the hub has. No answer, its headers included, may hold an id, a name, a
 * word or a hash of them; an answer about one of them is the answer about something that is not there; and nothing of
 * theirs has changed afterwards.
 *
 * `ASKS` is the list of the routes. A route of the hub that is not in it fails the test: whoever adds one says here how a
 * stranger would ask it.
 */
import { newId, type Presentation } from '@ordo/domain';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signIn } from './accounts-helpers.ts';
import { addPerson, addTeam, pinIn } from './accounts-helpers.ts';
import { type Client, EDIT_PIN, song } from './helpers.ts';
import {
  type AnyHub,
  closeHub,
  deckOf,
  libraryOf,
  makeWorld,
  MODES,
  newPicture,
  nothings,
  type Things,
  type World,
} from './private-world.ts';
import { bigSlide, fullOf, makeWebp } from './prerender-helpers.ts';

/** One request. `alike: false`: it may not answer about a private thing as about nothing, for the reason beside it. */
type Ask = { path?: string; json?: unknown; body?: () => BodyInit; type?: string; alike?: false };
/** What is on the hub besides, for the requests that need something to work on. */
type Common = {
  song: string;
  playlist: string;
  sunday: string;
  theme: string;
  person: string;
  team: string;
  submission: string;
  slides: ReturnType<typeof fullOf>;
};
type Asks = (t: Things, c: Common) => Ask[];

const nothing: Asks = () => [{}];
const on = (path: (t: Things) => string, more: Omit<Ask, 'path'> = {}): Asks => {
  return (t) => [{ ...more, path: path(t) }];
};
const file =
  (field: string, name: string, bytes: () => Buffer, fields: Record<string, string> = {}) =>
  () => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    f.append(field, new Blob([new Uint8Array(bytes())]), name);
    return f;
  };
const picture = () => makeWebp(640, 360);
const deck =
  (tail = '') =>
  (t: Things) =>
    `/presentations/${t.deck}${tail}`;
const item = (presentationId: string) => ({ id: newId(), kind: 'presentation', presentationId });
/** A deck of the caller's own that names things of someone else. */
const naming = (o: Record<string, unknown>) => ({ ...deckOf('A new deck'), ...o });
const event = (e: Record<string, unknown>): Ask => ({ json: { event: e } });

const ASKS: Record<string, Asks> = {
  // ---- live ----
  'GET /auth/me': nothing,
  'POST /auth/pin': () => [{ json: { pin: 1 } }],
  'POST /auth/booth': () => [{ json: {} }],
  'POST /auth/logout': nothing,
  'GET /output/config': nothing,
  'GET /live': nothing,
  'GET /live/summary': nothing,
  'GET /cache/manifest': nothing,
  'POST /live/events': (t, c) => [
    event({ k: 'goLive', playlistId: c.sunday }),
    event({ k: 'goLive', playlistId: t.deck }),
    event({ k: 'prerender.use', presentationId: t.deck, slideId: 'x' }),
    event({ k: 'slide.editText', presentationId: t.deck, slideId: 'x', objectId: 'x', text: 'x' }),
    event({ k: 'endService', at: Date.now() }),
  ],
  'POST /live/prepare': (t, c) => [
    { json: { playlistId: c.sunday, saved: Date.now(), seen: 0 } },
    { json: { playlistId: t.deck } },
  ],
  'POST /actions': () => [{ json: { id: 'next' } }],
  'GET /health': nothing,
  // ---- the band (design/44) ----
  'GET /band/live': () => [{ path: '/band/live?once=1' }],
  'POST /band/live/say': (t) => [{ json: { words: [] } }, { json: { words: [{ k: 'want', song: t.deck }] } }],
  'POST /band/sync': () => [{ json: {} }],
  'GET /band/files/:hash': on((t) => `/band/files/${t.picture}`),
  'POST /band/files': () => [{ body: file('file', 'x.png', () => Buffer.from('x')) }],
  'POST /band/plan': (t, c) => [
    { json: { plan: t.deck, changes: [] } },
    { json: { plan: c.playlist, changes: [{ item: t.deck, key: 'A' }] } },
  ],
  'GET /band/records': nothing,
  'POST /band/records': (t) => [{ json: { plan: t.deck, record: { played: [], tried: [] } } }],
  'PUT /band/records/:id': on((t) => `/band/records/${t.deck}`, { json: { settled: [] } }),
  'GET /band/played': nothing,
  'POST /band/played': (t) => [{ json: { song: t.deck, at: 1 } }],
  'GET /band/codes': nothing,
  'POST /band/codes': (t) => [{ json: { kind: 'guest', plan: t.deck } }],
  'DELETE /band/codes/:id': on((t) => `/band/codes/${t.link}`),
  'POST /band/open': () => [{ json: { code: 'AAAA-BBBBB-CCCCC' } }],
  'GET /band/push': nothing,
  'POST /band/push': (t) => [{ json: { device: t.deck, sub: null } }],
  'GET /band/devices': nothing,
  'DELETE /band/devices/:id': on((t) => `/band/devices/${t.deck}`),
  // ---- assistants: what their keys open has its own test (assistants.test.ts) ----
  'GET /.well-known/oauth-protected-resource': nothing,
  'GET /.well-known/oauth-protected-resource/mcp': nothing,
  'GET /.well-known/oauth-authorization-server': nothing,
  'GET /mcp': nothing,
  'POST /mcp': () => [{ json: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }],
  'DELETE /mcp': nothing,
  'GET /mcp/authorize': nothing,
  'POST /mcp/token': (t) => [
    { json: { grant_type: 'refresh_token', client_id: 'x', refresh_token: t.link } },
  ],
  'POST /mcp/revoke': (t) => [{ json: { client_id: 'x', token: t.link } }],
  'GET /assistants': nothing,
  'DELETE /assistants/:id': on((t) => `/assistants/${t.deck}`),
  'GET /assistants/asks/:id': on((t) => `/assistants/asks/${t.deck}`),
  'POST /assistants/asks/:id': on((t) => `/assistants/asks/${t.deck}`, { json: { allow: true } }),
  'GET /assistants/settings': nothing,
  'PUT /assistants/settings': () => [{ json: { enabled: false, lyrics: true } }],
  // ---- signing in, people, teams, booth computers ----
  'POST /auth/setup': () => [{ json: { operatePin: '333333', editPin: '444444' } }],
  'PUT /auth/pins': () => [{ json: {} }],
  'GET /auth/google/start': nothing,
  'POST /auth/google/start': () => [{ json: {} }],
  'GET /auth/google/callback': nothing,
  'POST /auth/link': (t) => [{ json: { secret: t.link } }],
  'POST /auth/invitation': (t) => [{ json: { secret: t.link } }],
  'GET /auth/join': nothing,
  'POST /auth/join': () => [{ json: {} }],
  'PUT /me': () => [{ json: { name: 'Someone' } }],
  'GET /sessions': nothing,
  'DELETE /sessions': nothing,
  'DELETE /sessions/:id': on((t) => `/sessions/${t.deck}`),
  'GET /people': nothing,
  'PUT /people/:id': (t, c) => [
    { path: `/people/${c.person}`, json: { name: 'Someone else' } },
    { path: `/people/${t.deck}`, json: { name: 'x' } },
  ],
  'DELETE /people/:id': on((t) => `/people/${t.deck}`),
  'DELETE /people/:id/accounts/:account': (t, c) => [
    { path: `/people/${c.person}/accounts/${t.link}` },
    { path: `/people/${t.deck}/accounts/${t.link}` },
  ],
  'GET /people/:id/sessions': (t, c) => [
    { path: `/people/${c.person}/sessions` },
    { path: `/people/${t.deck}/sessions` },
  ],
  'DELETE /people/:id/sessions': on((t) => `/people/${t.deck}/sessions`),
  'DELETE /people/:id/sessions/:session': on((t) => `/people/${t.deck}/sessions/${t.link}`),
  'GET /invitations': nothing,
  'POST /invitations': (_t, c) => [
    { json: { kind: 'link', decks: true, booth: 'none', admin: false, teams: [c.team] } },
  ],
  'DELETE /invitations/:id': on((t) => `/invitations/${t.link}`),
  'GET /teams': nothing,
  'POST /teams': () => [{ json: { name: 'Another team' } }],
  'PUT /teams/:id': (_t, c) => [{ path: `/teams/${c.team}`, json: { name: 'Youth' } }],
  'GET /teams/booth': nothing,
  'DELETE /teams/:id': on((t) => `/teams/${t.folder}`),
  'POST /teams/:id/leave': (_t, c) => [{ path: `/teams/${c.team}/leave` }],
  'POST /teams/:id/seen': (_t, c) => [{ path: `/teams/${c.team}/seen` }],
  'GET /access-log': nothing,
  'GET /booth-computers': nothing,
  'POST /booth-computers': () => [{ json: { name: 'Booth PC' } }],
  'PUT /booth-computers/:id': on((t) => `/booth-computers/${t.deck}`, { json: { name: 'x' } }),
  'DELETE /booth-computers/:id': on((t) => `/booth-computers/${t.deck}`),
  'GET /booth-pin': nothing,
  'PUT /booth-pin': () => [{ json: { anywhere: true, churchNetwork: false } }],
  // ---- decks ----
  'GET /library/snapshot': () => [
    {},
    { path: '/library/snapshot?since=0' },
    { path: '/library/snapshot?since=3' },
  ],
  'GET /presentations': nothing,
  'GET /presentations/:id': on(deck()),
  'POST /presentations': (t) => [
    { json: deckOf('A new deck') },
    // The id is taken: whoever chooses ids hears that, and nothing else.
    { json: { ...deckOf('A new deck'), id: t.deck }, alike: false },
    { json: naming({ folderId: t.folder }) },
    { path: `/presentations?copyOf=${t.deck}`, json: deckOf('A copy') },
    // An id of a picture that is not here is refused at Go live, not here; nobody can guess one that is.
    { json: deckOf('With a picture', { mediaId: t.media }), alike: false },
    { json: naming({ source: { kind: 'pptx', fileId: t.picture } }) },
    { json: naming({ source: { kind: 'pptx', fileId: t.fontFile } }) },
  ],
  'PUT /presentations/:id': on(deck(), { json: { ...song('Mine now'), rev: 2 } }),
  'POST /presentations/:id/fonts-from': (t, c) => [
    { path: `/presentations/${t.deck}/fonts-from`, json: { from: c.song } },
    { path: `/presentations/${c.song}/fonts-from`, json: { from: t.deck } },
  ],
  'GET /drafts': nothing,
  'GET /presentations/:id/draft': on(deck('/draft')),
  'PUT /presentations/:id/draft': on(deck('/draft'), {
    json: { baseRev: 1, draftRev: 0, draft: deckOf('Mine now') },
  }),
  'DELETE /presentations/:id/draft': on(deck('/draft')),
  'POST /presentations/:id/editing': on(deck('/editing'), { json: { client: 'c1', name: 'x', holds: null } }),
  'GET /presentations/:id/comments': on(deck('/comments')),
  'POST /presentations/:id/comments': (t) => [
    { path: `/presentations/${t.deck}/comments`, json: { slideId: t.slide, text: 'x' } },
    { path: `/presentations/${t.deck}/comments`, json: { slideId: t.slide, replyTo: t.comment, text: 'x' } },
  ],
  'PUT /presentations/:id/comments/:comment': on((t) => deck(`/comments/${t.comment}`)(t), {
    json: { resolved: true, name: 'x' },
  }),
  'DELETE /presentations/:id/comments/:comment': on((t) => deck(`/comments/${t.comment}`)(t)),
  'GET /presentations/:id/links': on(deck('/links')),
  'POST /presentations/:id/links': on(deck('/links'), { json: { can: 'view', notes: false, days: 1 } }),
  'DELETE /presentations/:id/links/:link': on((t) => deck(`/links/${t.link}`)(t)),
  'POST /shared/:link/open': on((t) => `/shared/${t.link}/open`, { json: { secret: 'x'.repeat(22) } }),
  'GET /shared/:link': on((t) => `/shared/${t.link}`),
  'GET /shared/:link/files/:hash': on((t) => `/shared/${t.link}/files/${t.picture}`),
  'GET /shared/:link/comments': on((t) => `/shared/${t.link}/comments`),
  'POST /shared/:link/comments': on((t) => `/shared/${t.link}/comments`, {
    json: { slideId: 'x', name: 'x', text: 'x' },
  }),
  'PUT /shared/:link/slides/:slideId': on((t) => `/shared/${t.link}/slides/${t.slide}`, {
    json: { objects: [], guestName: 'Guest' },
  }),
  'GET /dropoffs': () => [{}],
  'POST /dropoffs': (t) => [
    { json: { title: 'x', days: 1 } },
    { json: { title: 'x', days: 1, folderId: t.folder } },
  ],
  'DELETE /dropoffs/:id': on((t) => `/dropoffs/${t.link}`),
  'GET /dropoffs/submissions/:subId': on((t) => `/dropoffs/submissions/${t.link}`),
  'GET /dropoffs/submissions/:subId/pictures/:hash': (t, c) => [
    { path: `/dropoffs/submissions/${t.link}/pictures/${t.picture}` },
    // One the inbox shows: it opens no picture that did not come with it.
    { path: `/dropoffs/submissions/${c.submission}/pictures/${t.picture}` },
  ],
  'POST /dropoffs/submissions/:subId/accept': (t, c) => [
    { path: `/dropoffs/submissions/${t.link}/accept`, json: {} },
    // One that Maria took already: only who may change what it became takes a newer version.
    { path: `/dropoffs/submissions/${c.submission}/accept`, json: {} },
  ],
  'DELETE /dropoffs/submissions/:subId': on((t) => `/dropoffs/submissions/${t.link}`),
  'POST /dropoff/:id/open': on((t) => `/dropoff/${t.link}/open`, { json: { secret: 'x'.repeat(22) } }),
  'GET /dropoff/:id': on((t) => `/dropoff/${t.link}`),
  'PUT /dropoff/:id/pictures/:hash': on((t) => `/dropoff/${t.link}/pictures/${t.picture}?offset=0&bytes=1`),
  'POST /dropoff/:id/submit': on((t) => `/dropoff/${t.link}/submit`, {
    json: { guestName: 'x', title: 'x', deck: {} },
  }),
  'POST /presentations/:id/pair': on(deck('/pair'), { json: {} }),
  'GET /pair/active': (t) => [{}, { path: `/pair/active?deckId=${t.deck}` }],
  'DELETE /pair/:id': on((t) => `/pair/${t.pair}`),
  'POST /pair/claim': () => [{ json: { code: '000000' } }],
  'POST /pair/:id/end': on((t) => `/pair/${t.pair}/end`),
  'POST /presentations/pair/:id/send': on((t) => `/presentations/pair/${t.pair}/send`, {
    json: { t: 'ping' },
  }),
  'GET /presentations/pair/:id/inbox': on((t) => `/presentations/pair/${t.pair}/inbox?wait=0`),
  'GET /pair/:id/events': on((t) => `/pair/${t.pair}/events?wait=0`),
  'POST /pair/:id/reply': on((t) => `/pair/${t.pair}/reply`, { json: { t: 'ping' } }),
  'GET /pair/:id': on((t) => `/pair/${t.pair}`),
  'GET /pair/:id/files/:hash': on((t) => `/pair/${t.pair}/files/${t.picture}`),
  'POST /presentations/:id/cast': on(deck('/cast'), { json: {} }),
  'PUT /casting/:id/pictures/:name': on((t) => `/casting/${t.link}/pictures/abcdefgh`),
  'GET /casting/:id/loops/:name': on((t) => `/casting/${t.link}/loops/abcdefgh`),
  'PUT /casting/:id/loops/:name': on((t) => `/casting/${t.link}/loops/abcdefgh`),
  'DELETE /casting/:id': on((t) => `/casting/${t.link}`),
  'POST /cast/:id/open': on((t) => `/cast/${t.link}/open`, { json: { secret: 'x' } }),
  'GET /cast/:id/pictures/:name': on((t) => `/cast/${t.link}/pictures/abcdefgh`),
  'GET /cast/:id/loops/:name': on((t) => `/cast/${t.link}/loops/abcdefgh`),
  'GET /cast/:id/slides/:slide': on((t) => `/cast/${t.link}/slides/s1?rev=1`),
  'GET /cast/:id/fonts': on((t) => `/cast/${t.link}/fonts?rev=1`),
  'GET /cast/:id/emoji': on((t) => `/cast/${t.link}/emoji?of=x`),
  'GET /cast/:id/files/:hash': on((t) => `/cast/${t.link}/files/${t.picture}`),
  'DELETE /presentations/:id': on(deck()),
  'GET /presentations/:id/revisions': on(deck('/revisions')),
  'GET /presentations/:id/revisions/:rev': on(deck('/revisions/1')),
  'POST /presentations/:id/restore/:rev': on(deck('/restore/1')),
  'POST /presentations/:id/slides/:slideId/make-editable': on((t) =>
    deck(`/slides/${t.slide}/make-editable`)(t),
  ),
  'POST /presentations/:id/pptx-reference': on(deck('/pptx-reference'), { json: {} }),
  'GET /presentations/:id/pptx-reimport': on(deck('/pptx-reimport')),
  'POST /presentations/:id/pptx-reimport': on(deck('/pptx-reimport'), { json: {} }),
  'PUT /presentations/:id/prerenders/:key': on((t) => deck(`/prerenders/${t.key}?size=640`)(t), {
    body: () => new Uint8Array(picture()),
    type: 'image/webp',
  }),
  'GET /presentations/:id/prerenders': on(deck('/prerenders')),
  'DELETE /presentations/:id/prerenders/:key': on((t) => deck(`/prerenders/${t.key}`)(t)),
  'POST /presentations/:id/prerenders/:key/failed': on((t) => deck(`/prerenders/${t.key}/failed`)(t), {
    json: { reason: 'x' },
  }),
  'GET /presentations/:id/shares': on(deck('/shares')),
  'PUT /presentations/:id/shares': on(deck('/shares'), { json: { with: { kind: 'booth' }, can: 'edit' } }),
  'PUT /presentations/:id/owner': on(deck('/owner'), { json: { to: null } }),
  'GET /presentations/:id/move': (t) => [
    { path: `/presentations/${t.deck}/move?to=` },
    { path: `/presentations/${newId()}/move?to=${t.folder}` },
  ],
  'POST /presentations/:id/move': (t) => [
    { path: `/presentations/${t.deck}/move`, json: { place: 'booth' } },
    { path: `/presentations/${t.deck}/move`, json: {} },
    { path: `/presentations/${newId()}/move`, json: { folder: t.folder } },
  ],
  'POST /moves/:id/undo': on((t) => `/moves/${t.deck}/undo`),
  'GET /trash': nothing,
  'POST /trash/:id/restore': on((t) => `/trash/${t.deck}/restore`),
  'DELETE /trash/:id': on((t) => `/trash/${t.deck}`),
  'GET /decks/mine': nothing,
  'GET /decks/news': nothing,
  'POST /decks/news': (t) => [
    { json: { kind: 'presentation', id: t.deck, about: 'booth', at: '2026-12-25T10:00:00.000Z' } },
    { json: { kind: 'folder', id: t.folder, about: 'folder', at: '2026-12-25T10:00:00.000Z' } },
  ],
  // ---- playlists and themes ----
  'GET /playlists': nothing,
  'GET /playlists/:id': on((t) => `/playlists/${t.deck}`),
  'GET /playlists/:id/check': (t, c) => [
    { path: `/playlists/${c.playlist}/check` },
    { path: `/playlists/${t.deck}/check` },
  ],
  'POST /playlists': (t) => [
    { json: { name: 'Empty', items: [] } },
    { json: { name: 'With theirs', items: [item(t.deck)] } },
    { json: { name: 'With a picture', items: [{ id: newId(), kind: 'media', mediaId: t.media }] } },
  ],
  'PUT /playlists/:id': (t, c) => [
    { path: `/playlists/${c.playlist}`, json: { id: c.playlist, name: 'x', rev: 1, items: [item(t.deck)] } },
  ],
  'GET /services/:id/left-out': on((t) => `/services/${t.deck}/left-out`),
  // A service that was run before the deck was its owner's alone (pastservices.ts: `seen`).
  'GET /services': nothing,
  'GET /services/:id': (_, c) => [{ path: `/services/${c.playlist}` }],
  'POST /services/:id/playlist': (_, c) => [
    { path: `/services/${c.playlist}/playlist`, json: { asItWas: true } },
  ],
  'GET /playlists/:id/revisions': (_, c) => [{ path: `/playlists/${c.playlist}/revisions` }],
  'GET /playlists/:id/revisions/:rev': (_, c) => [{ path: `/playlists/${c.playlist}/revisions/1` }],
  'POST /playlists/:id/restore/:rev': (_, c) => [{ path: `/playlists/${c.playlist}/restore/1` }],
  'POST /playlists/:id/copy': (_, c) => [{ path: `/playlists/${c.playlist}/copy`, json: { name: 'Next' } }],
  'DELETE /playlists/:id': on((t) => `/playlists/${t.deck}`),
  'GET /playlist-folders': nothing,
  'POST /playlist-folders': (t) => [{ json: { name: 'x', parentId: t.folder } }],
  'PUT /playlist-folders/:id': on((t) => `/playlist-folders/${t.folder}`, { json: { name: 'x' } }),
  'DELETE /playlist-folders/:id': on((t) => `/playlist-folders/${t.folder}`),
  'PUT /playlists/:id/folder': (t, c) => [
    { path: `/playlists/${c.playlist}/folder`, json: { folderId: t.folder } },
    { path: `/playlists/${t.deck}/folder`, json: { folderId: null } },
  ],
  'GET /themes': nothing,
  'GET /themes/:id': on((t) => `/themes/${t.deck}`),
  // A theme names no media (its body is strict).
  'POST /themes': () => [{ json: { ...themeJson, id: newId(), name: 'A new theme' } }],
  'PUT /themes/:id': on((t) => `/themes/${t.deck}`, { json: { name: 'x' } }),
  'DELETE /themes/:id': on((t) => `/themes/${t.deck}`),
  'GET /themes/:id/revisions': on((t) => `/themes/${t.deck}/revisions`),
  'GET /themes/:id/revisions/:rev': on((t) => `/themes/${t.deck}/revisions/1`),
  'POST /themes/:id/restore/:rev': on((t) => `/themes/${t.deck}/restore/1`),
  // ---- folders ----
  'GET /folders': nothing,
  'POST /folders': (t) => [
    { json: { name: 'A new folder' } },
    { json: { name: 'x', parentId: t.folder } },
    // Taken, as a deck's id.
    { json: { name: 'x', id: t.folder }, alike: false },
  ],
  'PUT /folders/:id': on((t) => `/folders/${t.folder}`, { json: { name: 'x' } }),
  'DELETE /folders/:id': on((t) => `/folders/${t.folder}`),
  'GET /folders/:id/shares': on((t) => `/folders/${t.folder}/shares`),
  'PUT /folders/:id/shares': on((t) => `/folders/${t.folder}/shares`, {
    json: { with: { kind: 'booth' }, can: 'edit' },
  }),
  'PUT /folders/:id/owner': on((t) => `/folders/${t.folder}/owner`, { json: { to: null } }),
  'POST /folders/:id/move': on((t) => `/folders/${t.folder}/move`, { json: { place: 'booth' } }),
  'GET /folders/:id/move': on((t) => `/folders/${t.folder}/move?to=`),
  // ---- media ----
  'GET /media': nothing,
  'GET /media/:id': on((t) => `/media/${t.media}`),
  'POST /media': () => [{ body: file('file', 'new.png', newPicture) }],
  'PUT /media/:id': on((t) => `/media/${t.media}`, { json: { name: 'x' } }),
  'GET /media/:id/revisions': on((t) => `/media/${t.media}/revisions`),
  'GET /media/:id/revisions/:rev': on((t) => `/media/${t.media}/revisions/1`),
  'DELETE /media/:id': (t) => [{ path: `/media/${t.media}` }, { path: `/media/${t.media}?force=1` }],
  'POST /media/:id/share': on((t) => `/media/${t.media}/share`),
  'POST /media/:id/retry': on((t) => `/media/${t.media}/retry`),
  'PUT /media/:id/trim': on((t) => `/media/${t.media}/trim`, { json: { trim: null } }),
  'PUT /media/:id/still': on((t) => `/media/${t.media}/still`, {
    body: file('raster', 'still.png', newPicture),
  }),
  'POST /media/uploads': () => [{ json: { name: 'x.png', size: 10 } }],
  'GET /media/uploads/:id': on((t) => `/media/uploads/${t.upload}`),
  'PATCH /media/uploads/:id': on((t) => `/media/uploads/${t.upload}`, {
    body: () => new Uint8Array(5),
    type: 'application/offset+octet-stream',
  }),
  // ---- fonts ----
  'GET /fonts': nothing,
  'POST /fonts/upload': () => [{ body: file('file', 'x.ttf', () => Buffer.from('not a font')) }],
  'DELETE /fonts/:id': on((t) => `/fonts/${t.font}`),
  'GET /fonts/google/search': () => [{ path: '/fonts/google/search?q=' }],
  'POST /fonts/google': () => [{ json: { family: '' } }],
  'POST /fonts/matches': (t) => [{ json: { families: [t.fontFamily] } }],
  'DELETE /fonts/matches/:family': on((t) => `/fonts/matches/${t.fontFamily}`),
  // ---- imports and jobs ----
  'POST /import/songselect': () => [{ json: { text: 'Verse 1\nA line\nAnother line', title: 'A new song' } }],
  'POST /import/pro7': () => [{ json: { path: '/nowhere' } }],
  'POST /import/document': (t) => [
    { body: file('file', 'x.pptx', () => Buffer.from('x')) },
    { body: file('file', 'x.pdf', () => Buffer.from('%PDF-1.4 x'), { folderId: t.folder }) },
  ],
  'GET /capabilities': nothing,
  'POST /drive/slides': () => [{ json: { id: 'none', token: 'x' } }],
  'GET /jobs': nothing,
  'GET /jobs/:id': on((t) => `/jobs/${t.job}`),
  'GET /bible': nothing,
  'GET /bible/credits': nothing,
  'GET /bible/text': nothing,
  'GET /bible/passage': () => [{ path: '/bible/passage?translation=none&ref=x' }],
  'PUT /bible/keys': () => [{ json: {} }],
  // ---- settings, files, the hub ----
  'GET /settings': nothing,
  'GET /settings/:key': () => ['general', 'outputs', 'looks'].map((k) => ({ path: `/settings/${k}` })),
  'PUT /settings/:key': (t) => [{ path: '/settings/general', json: { logoMediaId: t.media } }],
  'GET /templates': nothing,
  'PUT /new-items': () => [{ json: { templates: 'edit', decks: 'mine' } }],
  'PATCH /settings/:key': (t) => [
    { path: '/settings/general', json: { base: {}, value: { logoMediaId: t.media } } },
  ],
  'POST /rooms': () => [{ json: { name: '' } }],
  'PATCH /rooms/:id': () => [{ path: '/rooms/none', json: { name: 'x' } }],
  'DELETE /rooms/:id': () => [{ path: '/rooms/none' }],
  'POST /live/alone': () => [{ json: {} }],
  'GET /settings/:key/revisions': () =>
    ['general', 'looks'].map((k) => ({ path: `/settings/${k}/revisions` })),
  'POST /settings/:key/restore/:rev': () => [{ path: '/settings/general/restore/9999' }],
  // What was changed live in a deck that is not theirs: nothing is said and nothing is saved.
  // A record of what a computer showed: what of it is private is left out when it is read (`GET /services/:id`).
  'POST /services': (t) => [
    {
      json: {
        id: 'held-1',
        startedAt: 1,
        endedAt: 2,
        copy: { playlist: { id: t.deck, name: 'x', items: [] } },
      },
    },
  ],
  'POST /service-fixes': (t) => [
    {
      json: {
        decks: [{ id: t.deck, rev: 1, texts: [{ slideId: 'x', objectId: 'y', text: 'z', place: 1 }] }],
      },
    },
  ],
  'POST /outputs/:id/token/rotate': on((t) => `/outputs/${t.deck}/token/rotate`),
  'GET /files/:hash': (t) => [t.picture, t.fontFile, t.head, t.page].map((h) => ({ path: `/files/${h}` })),
  'POST /files/kept': () => [{ body: file('file', 'x', () => Buffer.from('not a PowerPoint')) }],
  'POST /files/have': (t) => [{ json: { hashes: [t.picture, t.fontFile, t.head, t.page] } }],
  'PUT /files/slide/:hash': (t, c) => [
    { path: `/files/slide/${c.slides.pages.pages[0]!.name}`, json: c.slides.pages.pages[0]!.page },
    { path: `/files/slide/${t.head}`, json: { ...c.slides.pages.head, pages: [t.page] } },
    { path: `/files/slide/${t.page}`, json: c.slides.pages.pages[0]!.page },
  ],
  'GET /share-targets': nothing,
  'POST /share-targets': (t) => [{ json: { address: `${t.deck}@example.org` } }],
  'POST /people/:id/hand-over': (t, c) => [{ path: `/people/${t.deck}/hand-over`, json: { to: c.person } }],
  'GET /diagnostics/export': nothing,
  'POST /backup/run': nothing,
  'GET /backup/list': nothing,
  // ---- pages, and what only the hub's own processes may ask ----
  'GET /bench/venue': nothing,
  'GET /bench/venue.js': nothing,
  'GET /bench/venue.css': nothing,
  'GET /bench/slides.js': nothing,
  'GET /bench/gpu-venue.js': nothing,
  'GET /bench/font/:face': on((t) => `/bench/font/${t.fontFile}`),
  'GET /internal/diag': nothing,
  'GET /internal/context': nothing,
  'GET /internal/golive/:playlistId': (t, c) => [
    { path: `/internal/golive/${c.sunday}` },
    { path: `/internal/golive/${t.deck}` },
  ],
  // A service of the live process: what of it is not shared with Booth is not in the answer.
  'POST /internal/golive': (t) => [
    {
      json: {
        id: 'x',
        rev: 1,
        name: 'x',
        items: [{ id: 'i', kind: 'presentation', presentationId: t.deck }],
      },
    },
  ],
  'POST /internal/service': (t) => [
    {
      json: {
        fixes: {
          decks: [{ id: t.deck, rev: 1, texts: [{ slideId: 'x', objectId: 'y', text: 'z', place: 1 }] }],
        },
        viewer: { kind: 'none' },
        savedBy: 'x',
      },
    },
  ],
  // Asked of a room's process, with the hub's own secret (liveproc.ts).
  'POST /internal/save-fixes': (t) => [{ json: { playlistId: t.deck, decks: [t.deck] } }],
  'POST /internal/seen': (t) => [
    {
      json: {
        viewer: { kind: 'person', id: t.deck, decks: true, booth: 'none', admin: false, teams: [] },
        decks: [t.deck],
      },
    },
  ],
  'GET /*': on((t) => `/decks/${t.deck}`),
};

let themeJson: Record<string, unknown> = {};

/** These end the asker's session, or everyone's: they sign in again. */
const SIGNS_OUT = ['POST /auth/logout', 'DELETE /sessions', 'PUT /auth/pins'];
/** The one thing an admin does with a deck they cannot open (design/34 §4.2), in the access log: shares.test.ts. */
const ADMINS_MAY = ['PUT /presentations/:id/owner', 'PUT /folders/:id/owner'];
/** Only a process of the hub answers these; asked where they are. */
const INTERNAL = '/internal/';

type Caller = { name: string; app: 'booth' | 'decks'; enter: () => Promise<Client | undefined> };

for (const [mode, start] of MODES)
  describe(`the stranger test, ${mode}`, () => {
    let h: AnyHub;
    let w: World;
    let common: Common;
    let callers: Caller[] = [];
    beforeAll(async () => {
      h = await start({ pdfImport: true } as never);
      w = await makeWorld(h);
      const { lib } = libraryOf(h);
      const booth = addPerson(h, { name: 'Ben', booth: 'run', app: 'booth' });
      const both = addPerson(h, { name: 'Clara', booth: 'run' });
      const decks = addPerson(h, { name: 'Emil' });
      const only = addPerson(h, { name: 'Frida', decks: false, booth: 'run', app: 'booth' });
      const admin = addPerson(h, { name: 'Dora', booth: 'run', admin: true });
      const grace = await booth.json<{ id: string }>('/presentations', { method: 'POST', json: song() });
      const list = (name: string, items: unknown[]) =>
        booth.json<{ id: string }>('/playlists', { method: 'POST', json: { name, items } });
      themeJson = { ...lib.themes.list()[0] } as never;
      delete themeJson.rev;
      common = {
        song: grace.id,
        playlist: (await list('Plan', [item(grace.id)])).id,
        sunday: (await list('Sunday', [item(grace.id)])).id,
        theme: lib.themes.list()[0]!.id,
        person: addPerson(h, { name: 'Gustav' }).id,
        team: addTeam(h),
        submission: w.submission,
        slides: fullOf(bigSlide('other', 300, 'Other')),
      };
      const person = (id: string, app: 'booth' | 'decks') => async () => signIn(h, id, app);
      callers = [
        { name: 'someone with Decks only', app: 'decks', enter: person(decks.id, 'decks') },
        { name: 'someone with Booth, in Booth', app: 'booth', enter: person(booth.id, 'booth') },
        { name: 'someone with Booth, in Decks', app: 'decks', enter: person(both.id, 'decks') },
        { name: 'someone with Booth only', app: 'booth', enter: person(only.id, 'booth') },
        { name: 'the booth PIN in Booth', app: 'booth', enter: () => pinIn(h, 'booth') },
        { name: 'the booth PIN in Decks', app: 'decks', enter: () => pinIn(h, 'decks') },
        { name: 'the edit PIN in Decks', app: 'decks', enter: () => pinIn(h, 'decks', EDIT_PIN) },
        { name: 'an admin', app: 'decks', enter: person(admin.id, 'decks') },
        { name: 'nobody', app: 'decks', enter: async () => undefined },
      ];
    }, 60_000);
    afterAll(async () => {
      await closeHub(h);
    });

    /** Every route, as `METHOD /url` without the prefix; one row for a route with several methods. */
    const routes = (): string[] => {
      const all = 'base' in h ? [...h.live.routes, ...h.lib.routes] : h.routes;
      const short = all
        .filter((r) => r.method !== 'HEAD' && r.url !== '/api/v1/*')
        .map((r) => `${r.method.replace(',HEAD', '')} ${r.url.replace('/api/v1', '')}`);
      return [...new Set(short)];
    };

    const send = async (c: Client | undefined, app: string, route: string, ask: Ask, method?: string) => {
      const [m, url] = route.split(' ') as [string, string];
      const path = ask.path ?? url;
      const api =
        !path.startsWith('/bench') &&
        !path.startsWith('/.well-known/') &&
        !path.startsWith(INTERNAL) &&
        url !== '/*';
      const base =
        'base' in h ? (path.startsWith(INTERNAL) && url !== '/internal/diag' ? h.lib.url : h.base) : h.url;
      const headers = new Headers({ 'x-ordo': '1', 'x-ordo-app': app });
      if (c?.cookie) headers.set('cookie', c.cookie);
      let body = ask.body?.();
      if (ask.json !== undefined) {
        body = JSON.stringify(ask.json);
        headers.set('content-type', 'application/json');
      } else if (ask.type) headers.set('content-type', ask.type);
      if (url === '/media/uploads/:id' && m === 'PATCH') headers.set('upload-offset', '0');
      const res = await fetch(`${base}${api ? '/api/v1' : ''}${path}`, {
        method: method ?? m,
        headers,
        ...(body !== undefined ? { body } : {}),
        redirect: 'manual',
      });
      const bytes = Buffer.from(await res.arrayBuffer());
      let text = bytes.toString('latin1');
      if (bytes.subarray(0, 2).toString() === 'PK')
        for (const f of Object.values((await JSZip.loadAsync(bytes)).files)) text += await f.async('string');
      const head: string[] = [];
      res.headers.forEach((v, k) => {
        head.push(`${k}: ${v}`);
      });
      return { status: res.status, head: head.join('\n'), text };
    };

    it('every route is in the list', () => {
      expect(routes().filter((r) => !ASKS[r])).toEqual([]);
      const both = new Set(routes());
      if ('base' in h) expect(Object.keys(ASKS).filter((r) => !both.has(r))).toEqual([]);
    });

    it('no answer of any route tells anyone else of a private deck, or of anything in it', async () => {
      const { lib } = libraryOf(h);
      const stored = () => {
        const d = lib.presentations.must(w.things.deck);
        return JSON.stringify({
          deck: d,
          folder: lib.folders.must(w.things.folder),
          media: lib.media.must(w.things.media),
          font: lib.fonts.getFont(w.things.font),
          notes: lib.db.prepare(`SELECT * FROM deck_comments`).all(),
          links: lib.db.prepare(`SELECT id, presentation_id FROM deck_links`).all(),
          owners: lib.db.prepare(`SELECT * FROM owners WHERE user_id = ? ORDER BY id`).all(w.maria.id),
          taken: lib.presentations.must(w.things.taken),
          upload: lib.db.prepare(`SELECT offset FROM uploads WHERE id = ?`).get(w.things.upload),
        });
      };
      const before = stored();
      const secrets = Object.entries(w.things);
      const told: string[] = [];
      let asked = 0;
      // What changes something comes first, so that what a refused save left behind would show in the lists after it.
      const order = routes().sort((a, b) => Number(a.startsWith('GET')) - Number(b.startsWith('GET')));
      for (const caller of callers) {
        let c = await caller.enter();
        for (const route of order) {
          if (caller.name === 'an admin' && ADMINS_MAY.includes(route)) continue;
          const things = ASKS[route]!(w.things, common);
          const others = ASKS[route]!(nothings(), common);
          for (const [i, ask] of things.entries()) {
            const where = `${caller.name}: ${route} [${i}]`;
            const known = `${ask.path ?? ''} ${JSON.stringify(ask.json ?? '')}`;
            const look = (a: { head: string; text: string; status: number }, what = '') => {
              asked++;
              for (const [name, secret] of secrets)
                if (`${a.head}\n${a.text}`.includes(secret) && !known.includes(secret))
                  told.push(`${where}${what} answers ${a.status} with the ${name}`);
            };
            const a = await send(c, caller.app, route, ask);
            look(a);
            if (route.startsWith('GET ')) look(await send(c, caller.app, route, ask, 'HEAD'), ' (HEAD)');
            const twin = others[i]!;
            const same = ask.path === twin.path && JSON.stringify(ask.json) === JSON.stringify(twin.json);
            if (same || ask.alike === false) continue;
            // About something private, the answer is the one about something that is not there.
            const b = await send(c, caller.app, route, twin);
            // How long to wait still counts down between the two: a second or so apart is the same answer.
            const WAIT = /(?<="retryAfterS":)\d+/;
            const wait = (x: typeof a) => Number(WAIT.exec(x.text)?.[0] ?? 0);
            const near = Math.abs(wait(a) - wait(b)) <= 5;
            const plain = (x: typeof a) => {
              const text = x.text.replace(/[\w-]{21,}|Nothing [A-Z]|Holunderschrift/g, '#');
              return `${x.status} ${x.status < 400 ? '' : near ? text.replace(WAIT, '#') : text}`;
            };
            if (plain(a) !== plain(b)) told.push(`${where} differs: ${plain(a)} | ${plain(b)}`);
          }
          if (SIGNS_OUT.includes(route)) c = await caller.enter();
        }
      }
      expect(told).toEqual([]);
      expect(asked).toBeGreaterThan(1000);
      expect(JSON.parse(stored())).toEqual(JSON.parse(before));
      expect(await w.maria.json('/pair/active')).toMatchObject([{ id: w.things.pair }]);
    }, 120_000);
  });

for (const [mode, start] of MODES)
  describe(`whoever a deck is shared with, ${mode}`, () => {
    let h: AnyHub;
    let w: World;
    beforeAll(async () => {
      h = await start();
      w = await makeWorld(h);
    }, 60_000);
    afterAll(async () => {
      await closeHub(h);
    });
    const status = async (c: Client, path: string, method = 'GET', json?: unknown) =>
      (await c.fetch(path, { method, ...(json !== undefined ? { json } : {}) })).status;
    const share = (who: Record<string, unknown>, can: 'view' | 'edit' | null) =>
      w.maria.json(`/presentations/${w.things.deck}/shares`, { method: 'PUT', json: { with: who, can } });
    const stored = (c: Client) => c.json<Presentation>(`/presentations/${w.things.deck}`);

    it('the owner has everything of it', async () => {
      const t = w.things;
      const { maria } = w;
      const d = await stored(maria);
      expect(d.title).toBe(t.title);
      for (const x of [t.picture, t.fontFile, t.head, t.page])
        expect(await status(maria, `/files/${x}`)).toBe(200);
      for (const x of ['/comments', '/links', '/revisions', '/revisions/1', '/prerenders', '/shares'])
        expect(await status(maria, `/presentations/${t.deck}${x}`), x).toBe(200);
      expect(await status(maria, `/media/${t.media}`)).toBe(200);
      expect(await status(maria, `/jobs/${t.job}`)).toBe(200);
      expect(await status(maria, `/media/uploads/${t.upload}`)).toBe(200);
      const lists = await Promise.all(
        ['/presentations', '/folders', '/media', '/fonts', '/jobs'].map(async (p) =>
          JSON.stringify(await maria.json(p)),
        ),
      );
      [t.deck, t.folder, t.media, t.font, t.job].forEach((id, i) => {
        expect(lists[i]).toContain(id);
      });
      expect(await status(maria, `/presentations/${t.deck}`, 'PUT', d)).toBe(200);
    });

    it('to view: opens all of the deck and changes nothing', async () => {
      const t = w.things;
      const emil = addPerson(h, { name: 'Emil' });
      await share({ kind: 'user', id: emil.id }, 'view');
      const d = await stored(emil);
      for (const x of [t.picture, t.fontFile, t.head, t.page])
        expect(await status(emil, `/files/${x}`)).toBe(200);
      expect(await status(emil, `/media/${t.media}`)).toBe(200);
      expect(JSON.stringify(await emil.json('/presentations'))).toContain(t.deck);
      expect(JSON.stringify(await emil.json('/fonts'))).toContain(t.font);
      // not the folder it lies in, nor who else has it
      expect(JSON.stringify(await emil.json('/folders'))).not.toContain(t.folder);
      expect(await status(emil, `/jobs/${t.job}`)).toBe(404);
      for (const [path, method, json] of [
        [`/presentations/${t.deck}`, 'PUT', { ...d, title: 'x' }],
        [`/presentations/${t.deck}`, 'DELETE', undefined],
        [`/presentations/${t.deck}/revisions`, 'GET', undefined],
        [`/presentations/${t.deck}/restore/1`, 'POST', undefined],
        [`/presentations/${t.deck}/links`, 'GET', undefined],
        [`/presentations/${t.deck}/links`, 'POST', { can: 'view', notes: false, days: 1 }],
        [`/media/${t.media}`, 'PUT', { name: 'x' }],
        [`/media/${t.media}`, 'DELETE', undefined],
        [`/media/${t.media}/share`, 'POST', undefined],
      ] as const)
        expect(await status(emil, path, method, json), `${method} ${path}`).toBe(403);
      // a comment of their own they may take back, nobody else's
      const said = await emil.json<{ id: string; name: string; mine?: true }[]>(
        `/presentations/${t.deck}/comments`,
        { method: 'POST', json: { slideId: t.slide, name: 'Maria', text: 'Mine' } },
      );
      const own = said.find((c) => c.mine)!;
      expect(own).toMatchObject({ name: 'Emil', text: 'Mine' });
      expect(said.find((c) => c.id === t.comment)?.mine).toBeUndefined();
      expect(await status(emil, `/presentations/${t.deck}/comments/${t.comment}`, 'DELETE')).toBe(403);
      expect(await status(emil, `/presentations/${t.deck}/comments/${own.id}`, 'DELETE')).toBe(200);
    });

    it('to edit: changes the slides and who has it, and not whose it is, nor a folder they do not have', async () => {
      const t = w.things;
      const clara = addPerson(h, { name: 'Clara' });
      await share({ kind: 'user', id: clara.id }, 'edit');
      const d = await stored(clara);
      const saved = await clara.json<Presentation>(`/presentations/${t.deck}`, {
        method: 'PUT',
        json: { ...d, title: 'Zwetschgenkuchen mit Streuseln' },
      });
      expect(saved.rev).toBe(d.rev + 1);
      expect(await status(clara, `/presentations/${t.deck}/revisions`)).toBe(200);
      const put = (o: Partial<Presentation>) =>
        status(clara, `/presentations/${t.deck}`, 'PUT', { ...saved, ...o });
      expect(await put({ archived: true })).toBe(403);
      expect(await put({ folderId: undefined })).toBe(403);
      expect(await status(clara, `/presentations/${t.deck}/links`)).toBe(200);
      expect(await status(clara, `/presentations/${t.deck}`, 'DELETE')).toBe(403);
      expect(await status(clara, `/presentations/${t.deck}/owner`, 'PUT', { to: clara.id })).toBe(403);
      // where it is is a folder she does not have: she is not told its name
      const who = await clara.json(`/presentations/${t.deck}/shares`);
      expect(who).toMatchObject({ may: 'share', owner: { name: 'Maria' } });
      expect(JSON.stringify(who)).not.toContain(t.folder);
      expect((await stored(w.maria)).folderId).toBe(t.folder);
    });

    it('Booth: lists it and takes it into a playlist once it is shared with Booth, and is told when it is no longer', async () => {
      const t = w.things;
      const pin = await pinIn(h, 'booth');
      const plan = (id = newId()) => ({ id, name: 'Sunday', items: [item(t.deck)] });
      expect(await status(pin, '/playlists', 'POST', plan())).toBe(409);
      const loop = { id: newId(), kind: 'loop', defaultSlideMs: 8000, entries: [item(t.deck)] };
      expect(await status(pin, '/playlists', 'POST', { ...plan(), items: [loop] })).toBe(409);
      await share({ kind: 'booth' }, 'view');
      expect(JSON.stringify(await pin.json('/presentations'))).toContain(t.title);
      expect(await status(pin, `/files/${t.picture}`)).toBe(200);
      const made = await pin.json<{ id: string; rev: number; items: { id: string }[] }>('/playlists', {
        method: 'POST',
        json: plan(),
      });
      const check = `/playlists/${made.id}/check`;
      expect(await pin.json(check)).toEqual({ missing: [] });
      await share({ kind: 'booth' }, null);
      expect(await status(pin, `/presentations/${t.deck}`)).toBe(404);
      expect(await pin.json(check)).toEqual({
        missing: [{ itemId: made.items[0]!.id, why: 'not_shared', owner: 'Maria' }],
      });
      // Go live leaves it out, so the plan can still be changed
      expect(await status(pin, `/playlists/${made.id}`, 'PUT', { ...made, name: 'Sunday morning' })).toBe(
        200,
      );
      const file = JSON.stringify(await pin.json('/library/snapshot'));
      expect(file).not.toContain(t.title);
      expect(file).not.toContain(t.picture);
    });

    it('Booth: the same for a deck in a loop, which goes on without it (design/37)', async () => {
      const t = w.things;
      const pin = await pinIn(h, 'booth');
      const grace = await pin.json<{ id: string }>('/presentations', { method: 'POST', json: song() });
      const loop = {
        id: newId(),
        kind: 'loop',
        defaultSlideMs: 8000,
        entries: [
          { id: 'e-song', kind: 'presentation', presentationId: grace.id },
          { id: 'e-deck', kind: 'presentation', presentationId: t.deck },
        ],
      };
      const plan = () => ({ id: newId(), name: 'Sunday', items: [loop] });
      await share({ kind: 'booth' }, 'view');
      const made = await pin.json<{ id: string }>('/playlists', { method: 'POST', json: plan() });
      await share({ kind: 'booth' }, null);
      expect(await pin.json(`/playlists/${made.id}/check`)).toEqual({
        missing: [{ itemId: 'e-deck', why: 'not_shared', owner: 'Maria' }],
      });
      const event = (e: object) =>
        pin.fetch('/live/events', { method: 'POST', json: { id: newId(), event: e } });
      const went = await event({ k: 'goLive', playlistId: made.id });
      expect(went.status, await went.text()).toBe(200);
      const live = JSON.stringify(await pin.json('/live'));
      expect(live).toContain('e-song');
      for (const secret of [t.deck, t.title, t.picture]) expect(live).not.toContain(secret);
      await event({ k: 'endService', at: Date.now() });
    });
  });
