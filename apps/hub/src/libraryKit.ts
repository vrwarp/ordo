/** What more than one file of the library API (`routes-*.ts`) uses. */
import { HEADER_CHANGE, type HubCapabilities } from '@ordo/protocol';
import type { FastifyRequest } from 'fastify';
import { browserFontsOn } from './config.ts';
import { notFound } from './errors.ts';
import { pairingOf } from './pairing.ts';
import { TakenChanges, type TakenKind } from './takenchanges.ts';
import { Trash } from './trash.ts';
import type { OwnedKind } from './access.ts';
import { Drafts } from './drafts.ts';
import { savedByOf } from './revisions.ts';
import { Sharing } from './sharing.ts';
import { movingOn } from './pptx/shared.ts';
import { appOf, params, roomFor, type LibraryApiCtx } from './routeKit.ts';

/** What the library's routes share: who asks and saves, what was already taken, and the services more than one of them uses. */
export function libraryKit(hub: LibraryApiCtx) {
  const { lib } = hub;

  /**
   * A change made while its computer was away from the hub (`x-ordo-change`) to what was deleted here since: whoever made it
   * is asked, and brings it back with a POST (design/42 step 9). Any other save goes on making it again.
   */
  const askedOf = (req: FastifyRequest, rev: number | undefined, what: string): void => {
    if (rev === undefined && changeOf(req)) throw notFound(what);
  };

  /**
   * Who saved: a signed-in person by their account's name (never one they typed), else the name typed in Decks
   * (design/31 W4), if any, with the booth computer it was typed on; and the session.
   */
  const by = (req: FastifyRequest) => {
    const p = req.principal?.kind === 'session' ? req.principal : undefined;
    const who = `${p?.role ?? 'system'}@${req.ip}`;
    const q = (req.query as Record<string, unknown> | undefined)?.by;
    // Control characters and brackets out: the name can never read as one of the hub's own savers.
    const plain = (v: unknown) =>
      typeof v === 'string'
        ? v
            .replace(/[^\p{L}\p{N} .,'’-]/gu, '')
            .trim()
            .slice(0, 40)
        : '';
    // Which of the church's booths, where it has more than one (design/39 step 3).
    const at = (p?.person ? [] : lib.rooms()).find((r) => r.id === roomFor(lib, req.raw))?.name;
    const name = p?.person
      ? plain(p.person.name)
      : [plain(q), p?.booth && (plain(p.booth.name) || 'Booth computer'), plain(at)]
          .filter(Boolean)
          .join(', ');
    return savedByOf(name, who, !!p && p.cap !== 'full');
  };
  // What a computer did while the hub was away comes with an id for each change, and is taken once (design/42 §5).
  const taken = new TakenChanges(lib.db);
  const changeOf = (req: FastifyRequest): string | undefined => {
    const id = req.headers[HEADER_CHANGE];
    return typeof id === 'string' && /^[\w-]{8,64}$/.test(id) ? id : undefined;
  };
  /** What this change made here when it was sent before; one that has been deleted since is gone. */
  const takenBefore = (req: FastifyRequest, kind: TakenKind): string | undefined => {
    const id = taken.entity(kind, changeOf(req));
    if (id === undefined) return undefined;
    if (kind === 'playlist') lib.playlists.mustExist(id);
    else {
      (kind === 'media' ? lib.media : lib.presentations).mustExist(id);
      lib.access.need(req.viewer, kind, id, 'view');
    }
    return id;
  };
  const atLeast = (req: FastifyRequest): number | undefined => {
    const n = Number((req.query as Record<string, unknown>).atLeast);
    return changeOf(req) && Number.isInteger(n) && n > 0 && n < 1_000_000_000 ? n : undefined;
  };
  /** What somebody at the retreat wants back comes out of the trash, with its owner and its versions; theirs is the next one. */
  const fromTrash = (req: FastifyRequest, kind: TakenKind, id: string): boolean =>
    !!changeOf(req) && trash.back(req, kind, id);
  const drafts = new Drafts(lib);
  drafts.prune();
  const sharing = new Sharing(lib);
  const pairing = pairingOf(lib, sharing);
  const trash = new Trash(hub);
  /** Of a list, what whoever asks may see in the app they ask from (design/34 §6). */
  const mine = <T extends { id: string }>(req: FastifyRequest, kind: OwnedKind, all: T[]): T[] => {
    const seen = lib.access.visible(req.viewer, kind, appOf(req));
    return seen ? all.filter((x) => seen.has(x.id)) : all;
  };
  /**
   * The first statement of every route that stores a user's file (design/29 A25, W44): 507 while the data volume
   * has less room than the floor, before anything is streamed to uploads/. The request's Content-Length is the
   * size it declares (0 when unknown).
   */
  const room = (req: FastifyRequest) => hub.disk.assertRoom(Number(req.headers['content-length']) || 0);
  /**
   * `GET /capabilities` and the diagnostics file: the tools' answer plus the hub's switch for pictures of heavy slides
   * (ORDO_PRERENDER, config: `state` is what operators are told, `setting` what was set).
   */
  const capabilitiesAnswer = (): HubCapabilities => ({
    ...hub.imports.tools.capabilities(),
    prerender: {
      state: hub.cfg.prerender.on ? 'on' : 'off',
      setting: hub.cfg.prerender.setting,
      // B2: the hub's effective ORDO_PRERENDER_MOVING (under ORDO_PRERENDER): the browser parse lifts the anchors only then.
      moving: movingOn(hub.cfg) ? 'on' : 'off',
    },
    // C4: whether this hub decodes a deck's embedded faces, and wants the browser parse to decode them too.
    embeddedFonts: { hub: hub.cfg.embeddedFonts?.on === true, browser: browserFontsOn(hub.cfg) },
    fontMatches: true,
  });
  /** A signed-in person's name; undefined: a PIN session, which says a name itself. */
  const nameOf = (req: FastifyRequest) =>
    req.principal?.kind === 'session' ? req.principal.person?.name : undefined;
  const userOf = (req: FastifyRequest) => (req.viewer.kind === 'person' ? req.viewer.id : undefined);
  // Comments (design/31 W11): beside the deck, never a save of it.
  const deckOf = (req: FastifyRequest) => {
    const id = params(req).id!;
    lib.presentations.mustExist(id);
    return id;
  };

  return {
    askedOf,
    by,
    taken,
    changeOf,
    takenBefore,
    atLeast,
    fromTrash,
    drafts,
    sharing,
    pairing,
    trash,
    mine,
    room,
    capabilitiesAnswer,
    nameOf,
    userOf,
    deckOf,
  };
}
export type LibraryKit = ReturnType<typeof libraryKit>;
