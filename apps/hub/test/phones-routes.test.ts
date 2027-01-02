/**
 * Every route declares the lowest cap it accepts (design/28 §3.2, design/21 "Authorisation"), and this table
 * is the list: the single-process hub, the live process and the library process serve exactly these routes
 * with these access roles and caps. A capped session is refused with 403 `cap` on every route above its cap,
 * operate, live and token routes included (the cap is checked before the role), and never on a route at or
 * below it; a route without a cap stops the process at startup, and at run time a missing cap means full.
 */
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '../src/auth.ts';
import { CAP_MESSAGES, capRefusal } from '../src/caps.ts';
import { loadConfig } from '../src/config.ts';
import { createHttpApp, type Guard, type RouteInfo } from '../src/http.ts';
import { startHub, type TestHub } from './helpers.ts';
import { refusal, type TwoProcesses, twoProcesses } from './phones-helpers.ts';

/** `guard`: how the route is kept from telling of an item its caller may not see (design/34 §6), as `guardOf` writes it. */
type Row = readonly [
  method: string,
  url: string,
  access: string,
  cap: 'view' | 'light' | 'full',
  guard: string,
];
const guardOf = (g: Guard) => (typeof g === 'object' ? `${g.of}:${g.need}` : g);

/** The live process's API (routes-live.ts registerLiveApi), in both process models. */
const LIVE_API: Row[] = [
  ['GET', '/api/v1/auth/me', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/pin', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/booth', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/logout', 'public', 'view', 'none'],
  ['GET', '/api/v1/output/config', 'token', 'full', 'none'],
  ['GET', '/api/v1/live', 'live', 'full', 'booth'],
  ['GET', '/api/v1/live/summary', 'decks', 'view', 'filtered'],
  ['GET', '/api/v1/cache/manifest', 'live', 'full', 'booth'],
  ['POST', '/api/v1/live/events', 'operate', 'full', 'booth'],
  ['POST', '/api/v1/live/prepare', 'operate', 'full', 'booth'],
  ['POST', '/api/v1/live/alone', 'operate', 'full', 'booth'],
  ['POST', '/api/v1/actions', 'operate', 'full', 'booth'],
  ['GET', '/api/v1/health', 'public', 'view', 'none'],
  ['GET', '/api/v1/band/live', 'public', 'view', 'link'],
  ['POST', '/api/v1/band/live/say', 'public', 'view', 'link'],
];

/** The library API (routes.ts registerLibraryApi), in both process models. */
const LIBRARY_API: Row[] = [
  ['POST', '/api/v1/auth/setup', 'public', 'full', 'none'],
  ['POST', '/api/v1/band/sync', 'public', 'view', 'link'],
  ['GET', '/api/v1/band/files/:hash', 'public', 'view', 'link'],
  ['POST', '/api/v1/band/files', 'edit', 'full', 'filtered'],
  ['POST', '/api/v1/band/plan', 'public', 'view', 'link'],
  ['GET', '/api/v1/band/records', 'public', 'view', 'link'],
  ['POST', '/api/v1/band/records', 'public', 'view', 'link'],
  ['PUT', '/api/v1/band/records/:id', 'public', 'view', 'link'],
  ['GET', '/api/v1/band/played', 'edit', 'full', 'booth'],
  ['POST', '/api/v1/band/played', 'edit', 'full', 'booth'],
  ['GET', '/api/v1/band/codes', 'public', 'view', 'link'],
  ['POST', '/api/v1/band/codes', 'public', 'view', 'link'],
  ['DELETE', '/api/v1/band/codes/:id', 'public', 'view', 'link'],
  ['POST', '/api/v1/band/open', 'public', 'view', 'link'],
  ['GET', '/api/v1/band/devices', 'public', 'view', 'link'],
  ['DELETE', '/api/v1/band/devices/:id', 'admin', 'full', 'none'],
  ['GET', '/api/v1/band/push', 'public', 'view', 'link'],
  ['POST', '/api/v1/band/push', 'public', 'view', 'link'],
  // assistants (routes-assistants.ts)
  ['GET', '/.well-known/oauth-protected-resource', 'public', 'view', 'none'],
  ['GET', '/.well-known/oauth-protected-resource/api/v1/mcp', 'public', 'view', 'none'],
  ['GET', '/.well-known/oauth-authorization-server', 'public', 'view', 'none'],
  ['GET', '/api/v1/mcp/authorize', 'public', 'view', 'none'],
  ['POST', '/api/v1/mcp/token', 'public', 'view', 'link'],
  ['POST', '/api/v1/mcp/revoke', 'public', 'view', 'link'],
  ['GET', '/api/v1/mcp', 'public', 'view', 'link'],
  ['POST', '/api/v1/mcp', 'public', 'view', 'link'],
  ['DELETE', '/api/v1/mcp', 'public', 'view', 'link'],
  ['GET', '/api/v1/assistants', 'person', 'view', 'none'],
  ['DELETE', '/api/v1/assistants/:id', 'person', 'view', 'none'],
  ['GET', '/api/v1/assistants/asks/:id', 'person', 'view', 'none'],
  ['POST', '/api/v1/assistants/asks/:id', 'person', 'view', 'none'],
  ['GET', '/api/v1/assistants/settings', 'admin', 'full', 'none'],
  ['PUT', '/api/v1/assistants/settings', 'admin', 'full', 'none'],
  ['PUT', '/api/v1/auth/pins', 'operate', 'full', 'none'],
  ['GET', '/api/v1/auth/google/start', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/google/start', 'public', 'view', 'none'],
  ['GET', '/api/v1/auth/google/callback', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/link', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/invitation', 'public', 'view', 'none'],
  ['GET', '/api/v1/auth/join', 'public', 'view', 'none'],
  ['POST', '/api/v1/auth/join', 'public', 'view', 'none'],
  ['PUT', '/api/v1/me', 'person', 'light', 'none'],
  ['GET', '/api/v1/sessions', 'person', 'view', 'none'],
  ['DELETE', '/api/v1/sessions', 'person', 'view', 'none'],
  ['DELETE', '/api/v1/sessions/:id', 'person', 'view', 'none'],
  ['GET', '/api/v1/people', 'admin', 'full', 'none'],
  ['PUT', '/api/v1/people/:id', 'admin', 'full', 'none'],
  ['DELETE', '/api/v1/people/:id', 'admin', 'full', 'none'],
  ['DELETE', '/api/v1/people/:id/accounts/:account', 'admin', 'full', 'none'],
  ['GET', '/api/v1/people/:id/sessions', 'admin', 'full', 'none'],
  ['DELETE', '/api/v1/people/:id/sessions', 'admin', 'full', 'none'],
  ['DELETE', '/api/v1/people/:id/sessions/:session', 'admin', 'full', 'none'],
  ['GET', '/api/v1/invitations', 'admin', 'full', 'none'],
  ['POST', '/api/v1/invitations', 'admin', 'full', 'none'],
  ['DELETE', '/api/v1/invitations/:id', 'admin', 'full', 'none'],
  ['GET', '/api/v1/teams', 'decks', 'view', 'none'],
  ['GET', '/api/v1/teams/booth', 'decks', 'view', 'none'],
  ['POST', '/api/v1/teams', 'person', 'full', 'none'],
  ['PUT', '/api/v1/teams/:id', 'person', 'full', 'none'],
  ['DELETE', '/api/v1/teams/:id', 'person', 'full', 'none'],
  ['POST', '/api/v1/teams/:id/leave', 'person', 'light', 'none'],
  ['POST', '/api/v1/teams/:id/seen', 'person', 'light', 'none'],
  ['GET', '/api/v1/access-log', 'admin', 'full', 'none'],
  ['GET', '/api/v1/booth-computers', 'decks', 'full', 'none'],
  ['POST', '/api/v1/booth-computers', 'decks', 'full', 'none'],
  ['PUT', '/api/v1/booth-computers/:id', 'admin', 'full', 'none'],
  ['DELETE', '/api/v1/booth-computers/:id', 'admin', 'full', 'none'],
  ['GET', '/api/v1/booth-pin', 'admin', 'full', 'none'],
  ['PUT', '/api/v1/booth-pin', 'admin', 'full', 'none'],
  ['GET', '/api/v1/library/snapshot', 'decks', 'view', 'filtered'],
  ['GET', '/api/v1/presentations', 'decks', 'view', 'filtered'],
  ['GET', '/api/v1/presentations/:id', 'decks', 'view', 'presentation:view'],
  ['POST', '/api/v1/presentations', 'decks', 'light', 'filtered'],
  ['GET', '/api/v1/templates', 'decks', 'view', 'filtered'],
  ['PUT', '/api/v1/presentations/:id', 'decks', 'light', 'presentation:edit'],
  ['GET', '/api/v1/drafts', 'decks', 'view', 'filtered'],
  ['GET', '/api/v1/presentations/:id/draft', 'decks', 'light', 'presentation:view'],
  ['PUT', '/api/v1/presentations/:id/draft', 'decks', 'light', 'presentation:edit'],
  ['DELETE', '/api/v1/presentations/:id/draft', 'decks', 'light', 'filtered'],
  ['POST', '/api/v1/presentations/:id/editing', 'decks', 'light', 'presentation:edit'],
  ['GET', '/api/v1/presentations/:id/comments', 'decks', 'view', 'presentation:view'],
  ['POST', '/api/v1/presentations/:id/comments', 'decks', 'light', 'presentation:view'],
  ['PUT', '/api/v1/presentations/:id/comments/:comment', 'decks', 'light', 'presentation:edit'],
  ['DELETE', '/api/v1/presentations/:id/comments/:comment', 'decks', 'full', 'presentation:view'],
  ['GET', '/api/v1/presentations/:id/links', 'decks', 'full', 'presentation:share'],
  ['POST', '/api/v1/presentations/:id/links', 'decks', 'full', 'presentation:share'],
  ['POST', '/api/v1/presentations/:id/fonts-from', 'decks', 'light', 'presentation:edit'],
  ['DELETE', '/api/v1/presentations/:id/links/:link', 'decks', 'full', 'presentation:share'],
  ['POST', '/api/v1/shared/:link/open', 'public', 'view', 'link'],
  ['GET', '/api/v1/shared/:link', 'public', 'view', 'link'],
  ['GET', '/api/v1/shared/:link/files/:hash', 'public', 'view', 'link'],
  ['GET', '/api/v1/shared/:link/comments', 'public', 'view', 'link'],
  ['POST', '/api/v1/shared/:link/comments', 'public', 'view', 'link'],
  ['PUT', '/api/v1/shared/:link/slides/:slideId', 'public', 'view', 'link'],
  ['GET', '/api/v1/dropoffs', 'decks', 'full', 'filtered'],
  ['POST', '/api/v1/dropoffs', 'decks', 'full', 'filtered'],
  ['DELETE', '/api/v1/dropoffs/:id', 'decks', 'full', 'none'],
  ['GET', '/api/v1/dropoffs/submissions/:subId', 'decks', 'full', 'filtered'],
  ['GET', '/api/v1/dropoffs/submissions/:subId/pictures/:hash', 'decks', 'full', 'filtered'],
  ['POST', '/api/v1/dropoffs/submissions/:subId/accept', 'decks', 'full', 'filtered'],
  ['DELETE', '/api/v1/dropoffs/submissions/:subId', 'decks', 'full', 'none'],
  ['GET', '/api/v1/dropoff/:id', 'public', 'view', 'link'],
  ['POST', '/api/v1/dropoff/:id/open', 'public', 'view', 'link'],
  ['PUT', '/api/v1/dropoff/:id/pictures/:hash', 'public', 'view', 'link'],
  ['POST', '/api/v1/dropoff/:id/submit', 'public', 'view', 'link'],
  ['POST', '/api/v1/presentations/:id/pair', 'decks', 'light', 'presentation:view'],
  ['GET', '/api/v1/pair/active', 'decks', 'light', 'filtered'],
  ['DELETE', '/api/v1/pair/:id', 'decks', 'light', 'filtered'],
  ['POST', '/api/v1/pair/claim', 'public', 'view', 'link'],
  ['POST', '/api/v1/pair/:id/end', 'public', 'view', 'link'],
  ['POST', '/api/v1/presentations/pair/:id/send', 'decks', 'light', 'filtered'],
  ['GET', '/api/v1/presentations/pair/:id/inbox', 'decks', 'light', 'filtered'],
  ['GET', '/api/v1/pair/:id/events', 'public', 'view', 'link'],
  ['POST', '/api/v1/pair/:id/reply', 'public', 'view', 'link'],
  ['GET', '/api/v1/pair/:id', 'public', 'view', 'link'],
  ['GET', '/api/v1/pair/:id/files/:hash', 'public', 'view', 'link'],
  ['POST', '/api/v1/presentations/:id/cast', 'decks', 'light', 'presentation:view'],
  ['PUT', '/api/v1/casting/:id/pictures/:name', 'decks', 'light', 'none'],
  ['GET', '/api/v1/casting/:id/loops/:name', 'decks', 'light', 'none'],
  ['PUT', '/api/v1/casting/:id/loops/:name', 'decks', 'light', 'none'],
  ['DELETE', '/api/v1/casting/:id', 'decks', 'light', 'none'],
  ['POST', '/api/v1/cast/:id/open', 'public', 'view', 'link'],
  ['GET', '/api/v1/cast/:id/pictures/:name', 'public', 'view', 'link'],
  ['GET', '/api/v1/cast/:id/loops/:name', 'public', 'view', 'link'],
  ['GET', '/api/v1/cast/:id/emoji', 'public', 'view', 'link'],
  ['GET', '/api/v1/cast/:id/slides/:slide', 'public', 'view', 'link'],
  ['GET', '/api/v1/cast/:id/fonts', 'public', 'view', 'link'],
  ['GET', '/api/v1/cast/:id/files/:hash', 'public', 'view', 'link'],
  ['DELETE', '/api/v1/presentations/:id', 'decks', 'full', 'presentation:manage'],
  ['GET', '/api/v1/presentations/:id/revisions', 'decks', 'light', 'presentation:edit'],
  ['GET', '/api/v1/presentations/:id/revisions/:rev', 'decks', 'light', 'presentation:edit'],
  ['POST', '/api/v1/presentations/:id/restore/:rev', 'decks', 'light', 'presentation:edit'],
  ['POST', '/api/v1/presentations/:id/slides/:slideId/make-editable', 'decks', 'full', 'presentation:edit'],
  ['POST', '/api/v1/presentations/:id/pptx-reference', 'decks', 'full', 'presentation:edit'],
  ['GET', '/api/v1/presentations/:id/pptx-reimport', 'decks', 'full', 'presentation:edit'],
  ['POST', '/api/v1/presentations/:id/pptx-reimport', 'decks', 'full', 'presentation:edit'],
  ['GET', '/api/v1/services/:id/left-out', 'operate', 'full', 'booth'],
  ['GET', '/api/v1/playlists', 'edit', 'view', 'booth'],
  ['GET', '/api/v1/playlists/:id', 'edit', 'view', 'booth'],
  ['GET', '/api/v1/playlists/:id/check', 'edit', 'view', 'booth'],
  ['POST', '/api/v1/playlists', 'edit', 'light', 'filtered'],
  ['PUT', '/api/v1/playlists/:id', 'edit', 'light', 'filtered'],
  ['GET', '/api/v1/playlists/:id/revisions', 'edit', 'light', 'booth'],
  ['GET', '/api/v1/playlists/:id/revisions/:rev', 'edit', 'light', 'booth'],
  ['POST', '/api/v1/playlists/:id/restore/:rev', 'edit', 'light', 'filtered'],
  ['POST', '/api/v1/playlists/:id/copy', 'edit', 'light', 'filtered'],
  ['DELETE', '/api/v1/playlists/:id', 'edit', 'full', 'booth'],
  ['GET', '/api/v1/playlist-folders', 'edit', 'view', 'booth'],
  ['POST', '/api/v1/playlist-folders', 'edit', 'full', 'booth'],
  ['PUT', '/api/v1/playlist-folders/:id', 'edit', 'full', 'booth'],
  ['DELETE', '/api/v1/playlist-folders/:id', 'edit', 'full', 'booth'],
  ['PUT', '/api/v1/playlists/:id/folder', 'edit', 'full', 'booth'],
  ['GET', '/api/v1/themes', 'decks', 'view', 'none'],
  ['GET', '/api/v1/themes/:id', 'decks', 'view', 'none'],
  ['POST', '/api/v1/themes', 'edit', 'full', 'none'],
  ['PUT', '/api/v1/themes/:id', 'edit', 'full', 'none'],
  ['DELETE', '/api/v1/themes/:id', 'edit', 'full', 'none'],
  ['GET', '/api/v1/themes/:id/revisions', 'edit', 'full', 'none'],
  ['GET', '/api/v1/themes/:id/revisions/:rev', 'edit', 'full', 'none'],
  ['POST', '/api/v1/themes/:id/restore/:rev', 'edit', 'full', 'none'],
  ['GET', '/api/v1/folders', 'decks', 'view', 'filtered'],
  ['POST', '/api/v1/folders', 'decks', 'full', 'filtered'],
  ['PUT', '/api/v1/folders/:id', 'decks', 'full', 'folder:edit'],
  ['DELETE', '/api/v1/folders/:id', 'decks', 'full', 'folder:manage'],
  ['GET', '/api/v1/media', 'decks', 'view', 'filtered'],
  ['GET', '/api/v1/media/:id', 'decks', 'view', 'media:view'],
  ['POST', '/api/v1/media', 'decks', 'light', 'filtered'],
  ['PUT', '/api/v1/media/:id', 'decks', 'light', 'media:edit'],
  ['GET', '/api/v1/media/:id/revisions', 'decks', 'full', 'media:edit'],
  ['GET', '/api/v1/media/:id/revisions/:rev', 'decks', 'full', 'media:edit'],
  ['DELETE', '/api/v1/media/:id', 'decks', 'full', 'media:manage'],
  ['POST', '/api/v1/media/:id/share', 'decks', 'full', 'media:manage'],
  ['POST', '/api/v1/media/:id/retry', 'decks', 'full', 'media:edit'],
  ['PUT', '/api/v1/media/:id/trim', 'decks', 'full', 'media:edit'],
  ['PUT', '/api/v1/media/:id/still', 'decks', 'light', 'media:edit'],
  ['POST', '/api/v1/media/uploads', 'decks', 'light', 'filtered'],
  ['GET', '/api/v1/media/uploads/:id', 'decks', 'light', 'filtered'],
  ['PATCH', '/api/v1/media/uploads/:id', 'decks', 'light', 'filtered'],
  ['GET', '/api/v1/fonts', 'decks', 'view', 'filtered'],
  ['POST', '/api/v1/fonts/upload', 'decks', 'full', 'none'],
  ['DELETE', '/api/v1/fonts/:id', 'edit', 'full', 'none'],
  ['GET', '/api/v1/fonts/google/search', 'decks', 'full', 'none'],
  ['POST', '/api/v1/fonts/google', 'decks', 'full', 'none'],
  ['POST', '/api/v1/fonts/matches', 'edit', 'full', 'none'],
  ['DELETE', '/api/v1/fonts/matches/:family', 'edit', 'full', 'none'],
  ['POST', '/api/v1/import/songselect', 'edit', 'full', 'booth'],
  ['POST', '/api/v1/import/pro7', 'edit', 'full', 'booth'],
  ['POST', '/api/v1/import/document', 'decks', 'full', 'filtered'],
  ['GET', '/api/v1/capabilities', 'decks', 'full', 'none'],
  ['POST', '/api/v1/drive/slides', 'decks', 'full', 'none'],
  ['GET', '/api/v1/jobs', 'decks', 'full', 'filtered'],
  ['GET', '/api/v1/jobs/:id', 'decks', 'full', 'job:view'],
  ['GET', '/api/v1/bible', 'decks', 'light', 'none'],
  ['GET', '/api/v1/bible/credits', 'decks', 'light', 'none'],
  ['GET', '/api/v1/bible/text', 'operate', 'full', 'none'],
  ['GET', '/api/v1/bible/passage', 'decks', 'light', 'none'],
  ['PUT', '/api/v1/bible/keys', 'operate', 'full', 'none'],
  ['GET', '/api/v1/settings', 'decks', 'view', 'filtered'],
  ['GET', '/api/v1/settings/:key', 'decks', 'view', 'filtered'],
  ['PUT', '/api/v1/settings/:key', 'operate', 'full', 'none'],
  ['PUT', '/api/v1/new-items', 'admin', 'full', 'none'],
  ['PATCH', '/api/v1/settings/:key', 'operate', 'full', 'none'],
  ['GET', '/api/v1/settings/:key/revisions', 'operate', 'full', 'none'],
  ['POST', '/api/v1/settings/:key/restore/:rev', 'operate', 'full', 'none'],
  ['POST', '/api/v1/service-fixes', 'operate', 'full', 'booth'],
  ['GET', '/api/v1/services', 'edit', 'full', 'booth'],
  ['POST', '/api/v1/services', 'operate', 'full', 'booth'],
  ['GET', '/api/v1/services/:id', 'edit', 'full', 'booth'],
  ['POST', '/api/v1/services/:id/playlist', 'edit', 'full', 'booth'],
  ['POST', '/api/v1/rooms', 'operate', 'full', 'none'],
  ['PATCH', '/api/v1/rooms/:id', 'operate', 'full', 'none'],
  ['DELETE', '/api/v1/rooms/:id', 'operate', 'full', 'none'],
  ['POST', '/api/v1/outputs/:id/token/rotate', 'operate', 'full', 'none'],
  ['GET', '/api/v1/files/:hash', 'any', 'view', 'filtered'],
  ['POST', '/api/v1/files/kept', 'decks', 'full', 'filtered'],
  ['POST', '/api/v1/files/have', 'decks', 'light', 'filtered'],
  ['PUT', '/api/v1/files/slide/:hash', 'decks', 'full', 'filtered'],
  ['PUT', '/api/v1/presentations/:id/prerenders/:key', 'decks', 'full', 'presentation:edit'],
  ['GET', '/api/v1/presentations/:id/prerenders', 'decks', 'full', 'presentation:view'],
  ['DELETE', '/api/v1/presentations/:id/prerenders/:key', 'decks', 'full', 'presentation:edit'],
  ['POST', '/api/v1/presentations/:id/prerenders/:key/failed', 'decks', 'full', 'presentation:edit'],
  ['GET', '/api/v1/diagnostics/export', 'operate', 'full', 'filtered'],
  // owners, shares and handing over (routes-shares.ts)
  ['GET', '/api/v1/presentations/:id/shares', 'decks', 'light', 'presentation:view'],
  ['PUT', '/api/v1/presentations/:id/shares', 'decks', 'full', 'presentation:view'],
  ['PUT', '/api/v1/presentations/:id/owner', 'decks', 'full', 'filtered'],
  ['GET', '/api/v1/presentations/:id/move', 'decks', 'full', 'presentation:edit'],
  ['GET', '/api/v1/folders/:id/shares', 'decks', 'light', 'folder:view'],
  ['PUT', '/api/v1/folders/:id/shares', 'decks', 'full', 'folder:view'],
  ['PUT', '/api/v1/folders/:id/owner', 'decks', 'full', 'filtered'],
  ['GET', '/api/v1/folders/:id/move', 'decks', 'full', 'folder:edit'],
  ['POST', '/api/v1/presentations/:id/move', 'decks', 'full', 'presentation:edit'],
  ['POST', '/api/v1/folders/:id/move', 'decks', 'full', 'folder:edit'],
  ['POST', '/api/v1/moves/:id/undo', 'decks', 'full', 'filtered'],
  // the trash (trash.ts)
  ['GET', '/api/v1/trash', 'decks', 'view', 'filtered'],
  ['POST', '/api/v1/trash/:id/restore', 'decks', 'full', 'filtered'],
  ['DELETE', '/api/v1/trash/:id', 'decks', 'full', 'filtered'],
  ['GET', '/api/v1/share-targets', 'person', 'full', 'none'],
  ['POST', '/api/v1/share-targets', 'person', 'full', 'none'],
  ['GET', '/api/v1/decks/mine', 'edit', 'full', 'filtered'],
  ['GET', '/api/v1/decks/news', 'decks', 'light', 'filtered'],
  ['POST', '/api/v1/decks/news', 'decks', 'light', 'filtered'],
  ['POST', '/api/v1/people/:id/hand-over', 'admin', 'full', 'none'],
  ['POST', '/api/v1/backup/run', 'admin', 'full', 'none'],
  ['GET', '/api/v1/backup/list', 'admin', 'full', 'none'],
];

/**
 * The venue bench page (d/svc 11, `BENCH_PAGE_ON`, on in 0.16.0), served by the single-process hub and the live
 * process: operate sessions, full cap. A hub with it off serves none of these (bench-page.test.ts).
 */
const BENCH: Row[] = [
  ['GET', '/bench/venue', 'operate', 'full', 'none'],
  ['GET', '/bench/venue.js', 'operate', 'full', 'none'],
  ['GET', '/bench/venue.css', 'operate', 'full', 'none'],
  ['GET', '/bench/slides.js', 'operate', 'full', 'none'],
  ['GET', '/bench/gpu-venue.js', 'operate', 'full', 'none'],
  ['GET', '/bench/font/:face', 'operate', 'full', 'none'],
];

const API_NOT_FOUND: Row = ['GET,POST,PUT,PATCH,DELETE', '/api/v1/*', 'public', 'view', 'none'];
const STATIC: Row = ['GET,HEAD', '/*', 'public', 'view', 'none'];

const EXPECTED = {
  hub: [...LIVE_API, ...LIBRARY_API, ...BENCH, API_NOT_FOUND, STATIC],
  live: [
    ...LIVE_API,
    ...BENCH,
    ['GET', '/api/v1/files/:hash', 'any', 'view', 'filtered'],
    ['GET', '/internal/diag', 'public', 'full', 'none'],
    ['POST', '/internal/save-fixes', 'public', 'full', 'none'],
    STATIC,
  ],
  library: [
    ...LIBRARY_API,
    ['GET', '/internal/context', 'public', 'full', 'none'],
    ['GET', '/internal/golive/:playlistId', 'public', 'full', 'none'],
    ['POST', '/internal/golive', 'public', 'full', 'none'],
    ['POST', '/internal/seen', 'public', 'full', 'none'],
    ['POST', '/internal/service', 'public', 'full', 'none'],
    API_NOT_FOUND,
  ],
} satisfies Record<string, Row[]>;

/** Fastify adds a HEAD row (same config) for every route with GET and without HEAD. */
function withHead(rows: readonly Row[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    out.push(r.join(' '));
    const m = r[0].split(',');
    if (m.includes('GET') && !m.includes('HEAD')) out.push(['HEAD', r[1], r[2], r[3], r[4]].join(' '));
  }
  return out.sort();
}
const actual = (rs: RouteInfo[]) =>
  rs.map((r) => [r.method, r.url, r.access, r.cap, guardOf(r.guard)].join(' ')).sort();

describe('route caps: the table', () => {
  let hub: TestHub | undefined;
  let two: TwoProcesses | undefined;
  afterAll(async () => {
    await hub?.cleanup();
    await two?.close();
  });

  it('every route of the single-process hub and of both processes declares the access, cap and guard in this table', async () => {
    hub = await startHub();
    two = await twoProcesses();
    expect(actual(hub.routes)).toEqual(withHead(EXPECTED.hub));
    expect(actual(two.live.routes)).toEqual(withHead(EXPECTED.live));
    expect(actual(two.lib.routes)).toEqual(withHead(EXPECTED.library));
  });
});

describe('route caps: refusals', () => {
  let hub: TestHub;
  beforeAll(async () => {
    hub = await startHub();
  });
  afterAll(async () => {
    await hub.cleanup();
  });

  const capped = (cap: 'light' | 'view') =>
    `ordo_session=${hub.auth.createSession('edit', 'phone', false, Date.now(), { cap, pin: 'edit' })}`;

  /** A concrete request for a route: dummy params, an empty JSON body on writes, x-ordo sent. */
  function call(method: string, url: string, cookie: string): Promise<Response> {
    const path = url
      .replace(/:hash/g, '0'.repeat(64))
      .replace(/:[A-Za-z]+/g, 'x')
      .replace(/\*$/, 'nothing-here')
      // A stream that would not end.
      .replace(/band\/live$/, 'band/live?once=1');
    const write = method !== 'GET' && method !== 'HEAD';
    return fetch(`${hub.url}${path}`, {
      method,
      redirect: 'manual',
      headers: { cookie, 'x-ordo': '1', ...(write ? { 'content-type': 'application/json' } : {}) },
      ...(write ? { body: '{}' } : {}),
    });
  }
  const RANK = { view: 0, light: 1, full: 2 } as const;

  it('refuses a capped session with cap on every route above its cap, and never below', async () => {
    const tried: string[] = [];
    for (const r of hub.routes) {
      for (const method of r.method.split(',')) {
        for (const cap of ['view', 'light'] as const) {
          // Each request gets its own session: a sign-out must not end the next request's.
          const res = await call(method, r.url, capped(cap));
          // A HEAD answer has no body: its status is checked, its GET twin the code.
          const head = method === 'HEAD';
          const body = res.status === 403 && !head ? await refusal(res) : {};
          if (RANK[cap] < RANK[r.cap]) {
            expect({ route: `${method} ${r.url}`, cap, status: res.status, code: body.code }).toEqual({
              route: `${method} ${r.url}`,
              cap,
              status: 403,
              code: head ? undefined : 'cap',
            });
            if (!head) {
              expect(body.need).toBe(r.cap);
              expect(body.message).toBe(CAP_MESSAGES[r.cap as 'light' | 'full']);
            }
          } else expect(body.code, `${method} ${r.url} for ${cap}`).not.toBe('cap');
          tried.push(`${method} ${r.url} ${cap}`);
        }
      }
    }
    expect(tried.length).toBeGreaterThan(200);
  });

  it('a full session is never checked against a cap: an edit session on an operate route is forbidden as before', async () => {
    const full = `ordo_session=${hub.auth.createSession('edit', 'ipad', false)}`;
    const settings = await call('PUT', '/api/v1/settings/:key', full);
    expect(settings.status).toBe(403);
    expect((await refusal(settings)).code).toBe('forbidden');
    // Before P0 a capped (or any edit) session met exactly this: 'forbidden', not 'cap'.
    const phone = await call('PUT', '/api/v1/settings/:key', capped('light'));
    expect(await refusal(phone)).toMatchObject({ code: 'cap', need: 'full' });
    // Before P0 an edit session could delete a presentation (204, measured at d0f49cb).
    const del = await call('DELETE', '/api/v1/presentations/:id', capped('light'));
    expect(del.status).toBe(403);
    expect((await call('DELETE', '/api/v1/presentations/:id', full)).status).toBe(404);
  });

  it('tokens and anonymous callers meet their access role, never a cap', async () => {
    const out = hub.lib.getSetting('outputs')[0]!;
    const res = await fetch(`${hub.url}/api/v1/output/config`, { headers: { 'x-ordo-token': out.token! } });
    expect(res.status).toBe(200);
    const anon = await call('DELETE', '/api/v1/presentations/:id', '');
    expect(anon.status).toBe(401);
  });
});

describe('route caps: fail closed', () => {
  it('a route registered without a cap stops the app; at run time a missing cap means full', async () => {
    const cfg = loadConfig({}, { domain: 'localhost' });
    const { app } = await createHttpApp({ cfg, log: pino({ level: 'silent' }), auth: () => undefined });
    expect(() =>
      app.route({ method: 'GET', url: '/api/v1/new', config: { access: 'edit' }, handler: async () => 1 }),
    ).toThrow(/does not declare a cap/);
    expect(() =>
      app.route({ method: 'GET', url: '/api/v1/old', config: { cap: 'view' }, handler: async () => 1 }),
    ).toThrow(/does not declare an access role/);
    const get = (url: string, config: object) =>
      app.route({ method: 'GET', url, config, handler: async () => 1 });
    expect(() => get('/api/v1/open', { access: 'edit', cap: 'view' })).toThrow(/does not declare a guard/);
    const guard = { of: 'presentation', need: 'view' };
    expect(() => get('/api/v1/deck', { access: 'edit', cap: 'view', guard })).toThrow(/does not have/);
    // The live process has no access records: a route that needs them stops it.
    expect(() => get('/api/v1/deck/:id', { access: 'edit', cap: 'view', guard })).toThrow(/access records/);
    expect(() => get('/api/v1/lists', { access: 'decks', cap: 'view', guard: 'booth' })).toThrow(/Booth's/);
    await app.close();
    const phone: Principal = { kind: 'session', role: 'edit', sessionId: 's', cap: 'light' };
    expect(capRefusal(phone, undefined)).toMatchObject({ status: 403, code: 'cap', extra: { need: 'full' } });
    expect(capRefusal(phone, 'light')).toBeUndefined();
    expect(capRefusal({ ...phone, cap: 'view' }, 'light')).toMatchObject({ extra: { need: 'light' } });
    expect(capRefusal({ ...phone, cap: 'full' }, undefined)).toBeUndefined();
    expect(capRefusal(null, 'full')).toBeUndefined();
  });
});
