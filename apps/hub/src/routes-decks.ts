/** Presentations: saving, drafts, who is editing, versions and the trash. Library process. */
import {
  isTemplate,
  NewItemAccess,
  newId,
  type Playlist,
  Presentation,
  mapDecks,
  remapSectionIds,
  SONG_TOOLS_ON,
  sectionSplits,
  showsDeck,
  withOrigin,
  withTemplateOf,
} from '@ordo/domain';
import { hasFileForm, staleStandIns } from '@ordo/domain/slidefile.ts';
import { type DeckDraftRes, type DiscardRes, DRAFT_CODES } from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { presentationRefusal } from './capfields.ts';
import { writeTx } from './db.ts';
import { badRequest, conflict, HttpError } from './errors.ts';
import { changedSince } from './entitytable.ts';
import type { Viewer } from './access.ts';
import {
  asBooth,
  checkDeckChange,
  checkNames,
  checkNewId,
  checkSong,
  openNew,
  savedByName,
} from './enforce.ts';
import { noteMove } from './filenews.ts';
import { Editing } from './editing.ts';
import { planHub } from './pptx/shared.ts';
import { planOnSave, withPictureRecords } from './prerenderplan.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { EditingId, params, refuseFields, routeFn, type LibraryApiCtx } from './routeKit.ts';

const PresentationBody = Presentation.strict();
const DraftBody = z
  .object({
    baseRev: z.number().int().positive(),
    draftRev: z.number().int().nonnegative(),
    slideId: z.string().max(200).optional(),
    draft: z.record(z.string(), z.unknown()),
    base: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/** What `PUT /presentations/:id` says to a save that changes the simple copy of a slide kept as a slide file. */
const STAND_IN_STALE_WORDS =
  'The simple copy of a detailed slide was changed beside its full copy; reload the presentation. The shapes of a detailed slide cannot be edited; its notes and timing can.';
const EditingBody = z
  .object({
    client: EditingId,
    name: z.string().max(40).default(''),
    holds: EditingId.nullable(),
    take: z.boolean().optional(),
    ask: EditingId.optional(),
    handTo: EditingId.optional(),
    decline: EditingId.optional(),
    leave: z.boolean().optional(),
    was: EditingId.optional(),
  })
  .strict();

export function registerDeckRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const {
    askedOf,
    by,
    taken,
    changeOf,
    takenBefore,
    atLeast,
    fromTrash,
    drafts,
    trash,
    mine,
    nameOf,
    userOf,
  } = kit;
  const editing = new Editing();
  /**
   * A slide kept as a slide file (import-files, Q54) keeps its simple copy as it is beside its file: the picture and the
   * key come from the FILE, so a changed copy would leave both as they were while the screens drew something else. A
   * save that changes one answers 409 `stand_in_stale` (its notes, timing and the other slides stay savable). The stored
   * presentation is read only for a save that holds such a slide (one of another rev has had its 409 by then): an
   * ordinary presentation costs no parse.
   */
  const refuseStaleStandIns = (id: string, p: Presentation) => {
    if (!hasFileForm(p)) return;
    const stored = lib.presentations.get(id);
    if (!stored) return;
    const stale = staleStandIns(stored, p);
    if (stale.length)
      throw new HttpError(409, 'stand_in_stale', STAND_IN_STALE_WORDS, {
        slides: stale.slice(0, 20).map((s) => s.slideId),
      });
  };
  /**
   * What a deck is once an older version is back. One that was a song then stays slides unless whoever brings it back may
   * make it a song (`checkSong`): as a song it would be gone from the lists of everyone it is shared with in Decks.
   */
  const kindBack = (req: FastifyRequest, id: string, rev: number): Presentation['kind'] => {
    const { kind } = lib.revision(id, rev);
    if (kind !== 'song' || lib.presentations.must(id).kind === 'song') return kind;
    try {
      checkSong(lib, req.viewer, id);
      return kind;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return 'slides';
    }
  };
  /**
   * B4 (deepen round 2, s-1): a save that converts a deck to a song (Convert to song splits its sections) remaps every
   * playlist item's per-service section order (`sections`) that names a split section to its parts
   * (`sectionSplits`, read from the stored and the saved presentation: nothing new is stored), so that service shows
   * the same slides in the same order. Run inside the save's transaction; returns the playlists changed. A running service
   * has a copy of its own. Off: nothing.
   */
  const remapServiceSections = (before: Presentation | undefined, after: Presentation): Playlist[] => {
    if (!(hub.cfg.songTools ?? SONG_TOOLS_ON) || before?.kind !== 'slides' || after.kind !== 'song')
      return [];
    const splits = sectionSplits(before, after);
    if (!splits.size) return [];
    const out: Playlist[] = [];
    for (const pl of lib.playlists.list()) {
      let changed = false;
      const items = pl.items.map((it) => {
        const now = mapDecks(it, (d) => {
          if (d.presentationId !== after.id || !d.sections) return d;
          const sections = remapSectionIds(d.sections, splits);
          return sections === d.sections ? d : { ...d, sections };
        })!;
        if (now !== it) changed = true;
        return now;
      });
      if (changed) out.push(lib.playlists.update(pl.id, { ...pl, items }, pl.rev));
    }
    return out;
  };

  // presentations
  route('GET', '/presentations', 'decks', 'view', 'filtered', async (req) =>
    mine(req, 'presentation', lib.presentations.list()).map((p) => lib.forReader(req.viewer, p)),
  );
  // The templates Booth starts decks from (design/50 §8): its own, and everyone's, which Booth's lists do not have.
  route('GET', '/templates', 'decks', 'view', 'filtered', async (req) => {
    const all = lib.presentations.list().filter((p) => isTemplate(p) && !p.archived);
    const seen = lib.access.visible(req.viewer, 'presentation');
    return all
      .filter((p) => {
        const a = seen?.get(p.id);
        return !seen || !!a?.booth || !!a?.everyone;
      })
      .map((p) => lib.forReader(req.viewer, p));
  });
  route('GET', '/presentations/:id', 'decks', 'view', { of: 'presentation', need: 'view' }, async (req) =>
    lib.forReader(req.viewer, lib.presentations.must(params(req).id!)),
  );
  route('POST', '/presentations', 'decks', 'light', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { copyOf, for: wanted } = req.query as Record<string, unknown>;
    let p = validate(PresentationBody, { ...body, id: body.id || newId(), rev: 1 });
    // Who it is for, where its maker says so (design/50 §5).
    const chosen = wanted === undefined ? undefined : validate(NewItemAccess, wanted);
    const again = takenBefore(req, 'presentation');
    if (again) return lib.presentations.must(again);
    const back = fromTrash(req, 'presentation', p.id);
    const check = () => {
      const v = req.viewer;
      if (!back) {
        if (lib.presentations.has(p.id)) throw conflict('This presentation already exists');
        checkNewId(lib, v, 'presentation', p.id);
      }
      refuseFields(req, () => presentationRefusal(undefined, p));
      const from = typeof copyOf === 'string' && copyOf ? copyOf : undefined;
      if (from) lib.access.need(v, 'presentation', from, 'view');
      p = back
        ? withTemplateOf(lib.presentations.get(p.id), p)
        : withOrigin(p, from ? lib.presentations.get(from) : undefined);
      if (isTemplate(p) && p.kind === 'song') throw badRequest('A song cannot be a template.');
      // A copy names its source's folder without anybody having chosen it: one that is gone, or not theirs to add to, is left
      // out, and any other is refused as ever.
      if (
        p.folderId &&
        v.kind !== 'all' &&
        typeof copyOf === 'string' &&
        p.folderId === lib.access.folderOf('presentation', copyOf) &&
        !lib.access.mayAdd(v, p.folderId)
      )
        delete p.folderId;
      if (p.folderId) lib.access.needFolder(v, p.folderId);
      if (p.kind === 'song') checkSong(lib, v);
      checkNames(lib, v, p);
    };
    check();
    const source = typeof copyOf === 'string' && copyOf ? lib.presentations.get(copyOf) : undefined;
    const fromTemplate = isTemplate(p) || (!!source && isTemplate(source));
    // A duplicate (`?copyOf=<id>`, B3): the source's deck-embedded faces are the copy's too (same files). They are
    // copied before the keys are made, so the copy's first keys already count them (never a library-only key that
    // the keys job would only replace later); a save that then fails takes them away again.
    if (typeof copyOf === 'string' && copyOf && copyOf !== p.id) hub.fonts.copyScoped(copyOf, p.id);
    let saved: Presentation;
    try {
      const planned = withPictureRecords(p, planHub(hub.cfg, lib));
      const keys = await hub.prerenderKeys.keysFor(planned);
      // The keys may have waited for the CPU pool: a folder's share, a picture's deck or the id may be gone by now.
      if (req.askAgain()) check();
      if (!p.folderId) delete planned.folderId;
      const save = () =>
        writeTx(lib.db, () => {
          const made = lib.savePresentation(planned, {
            create: !back,
            by: by(req),
            keys,
            atLeast: atLeast(req),
          });
          taken.add('presentation', changeOf(req), made.id);
          // "Make a copy" promises a private one, whatever the church's default is.
          if (!back) openNew(lib, made, chosen ?? (copyOf && !fromTemplate ? 'mine' : undefined));
          return made;
        });
      saved = p.kind === 'song' ? asBooth(req.viewer, save) : save();
    } catch (e) {
      if (!lib.presentations.get(p.id)) await hub.fonts.dropScoped(p.id);
      throw e;
    }
    lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    if (changeOf(req)) improve(saved, by(req));
    return reply.code(201).send(saved);
  });
  /** A PowerPoint imported without the hub: what ordo could not draw there, the hub's tools draw on slides nobody edited. */
  const improve = (p: Presentation, who: string) => {
    const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
    if (!fileId || !lib.files.getFile(fileId)) return;
    hub.fonts.queueDeckFonts(p.id, fileId);
    const slideIds = p.sections
      .flatMap((s) => s.slides)
      .filter((s) => s.pptx?.missing?.length)
      .map((s) => s.id);
    if (slideIds.length) hub.imports.pptx.queueReimport(p.id, fileId, { slideIds }, who);
  };
  route('PUT', '/presentations/:id', 'decks', 'light', { of: 'presentation', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.rev !== 'number') throw badRequest('rev is required');
    // A page from before the update knows nothing of the mark, and nobody makes a template by saving a deck.
    const p = withTemplateOf(lib.presentations.get(id), validate(PresentationBody, { ...body, id }));
    if (isTemplate(p) && p.kind === 'song') throw badRequest('A song cannot be a template.');
    const rev = body.rev;
    if (takenBefore(req, 'presentation') === id) return lib.presentations.must(id);
    // What this save changes is only known against the version it was made from. Any other one, a later one too, answers
    // its 409 here, before the checks it could not have (the client merges and saves again, and is checked then).
    const check = () => {
      const now = lib.presentations.rev(id);
      askedOf(req, now, 'This deck');
      if (now !== undefined && now !== rev) {
        // Without accounts, slide files the hub does not have were always asked for first.
        if (req.viewer.kind === 'all') lib.withSlideFiles(p);
        throw changedSince(lib.presentations.must(id));
      }
      refuseFields(req, () => presentationRefusal(lib.presentations.get(id), p));
      refuseStaleStandIns(id, p);
      checkDeckChange(lib, req.viewer, id, p);
      checkNames(lib, req.viewer, p, id);
    };
    check();
    // B2 (plan 4.2.4): the inline records of slides that carry one, and of their reveal siblings, planned again with the
    // hub's answer, so an edit never leaves a stale live set; off, the body as sent.
    const planned = planOnSave(p, planHub(hub.cfg, lib));
    const keys = await hub.prerenderKeys.keysFor(planned);
    const { saved, playlists } = writeTx(lib.db, () => {
      // The keys may have waited for the CPU pool. Checked again if anything was written meanwhile, in one step with the
      // save: another save, the end of a share, somebody's folder.
      if (req.askAgain()) check();
      const before = lib.presentations.get(id);
      const auto = (req.query as Record<string, unknown>).auto === '1';
      const saved = lib.savePresentation(planned, {
        expectedRev: rev,
        by: by(req),
        keys,
        auto,
        atLeast: atLeast(req),
      });
      taken.add('presentation', changeOf(req), id);
      if (lib.access.on) noteMove(lib, req, { kind: 'presentation', id }, before?.folderId, saved.folderId);
      // Done on a phone (design/28 §17.4): the draft this save puts in goes with it, or both stay as they were.
      const put = Number((req.query as Record<string, unknown>).draft);
      if (put > 0 && req.viewer.kind === 'person') drafts.drop(req.viewer.id, id, put);
      return { saved, playlists: remapServiceSections(before, saved) };
    });
    lib.emit([
      { kind: 'presentation', id, rev: saved.rev, entity: saved },
      ...playlists.map((pl) => ({ kind: 'playlist' as const, id: pl.id, rev: pl.rev, entity: pl })),
    ]);
    // Slides of a native PowerPoint import still waiting for LibreOffice get their follow-up back.
    hub.imports.pptx.followUp(saved);
    return saved;
  });
  // A person's changes that are not in the deck yet (design/28 §17.4, ADR 0030): theirs alone, kept while the deck is
  // live too, since a draft never touches it.
  const draftBy = (req: FastifyRequest): string => {
    if (req.viewer.kind === 'person') return req.viewer.id;
    throw new HttpError(
      403,
      DRAFT_CODES.nobody,
      'Without an account, a draft stays on the device it was made on.',
    );
  };
  route('GET', '/drafts', 'decks', 'view', 'filtered', async (req) => drafts.list(req.viewer));
  route(
    'GET',
    '/presentations/:id/draft',
    'decks',
    'light',
    { of: 'presentation', need: 'view' },
    async (req): Promise<DeckDraftRes> => {
      const id = params(req).id!;
      lib.presentations.mustExist(id);
      const draft = req.viewer.kind === 'person' ? drafts.get(req.viewer.id, id) : undefined;
      return draft ? { draft } : {};
    },
  );
  route(
    'PUT',
    '/presentations/:id/draft',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const id = params(req).id!;
      const who = draftBy(req);
      lib.presentations.mustExist(id);
      const body = validate(DraftBody, req.body);
      const draft = validate(PresentationBody, { ...(body.draft as object), id });
      const sent =
        body.base && validate(PresentationBody, { ...(body.base as object), id, rev: body.baseRev });
      const base = drafts.base(who, id, body.baseRev) ?? (sent && JSON.stringify(sent));
      if (!base)
        throw new HttpError(409, DRAFT_CODES.base, 'The version this draft was made from is no longer kept.');
      refuseFields(req, () => presentationRefusal(JSON.parse(base) as Presentation, draft));
      checkNames(lib, req.viewer, draft, id);
      const { baseRev, draftRev, slideId } = body;
      return drafts.put(who, id, { baseRev, draftRev, slideId, draft }, base);
    },
  );
  // Theirs to drop whatever became of the deck, so the answer is the same for one that is not there.
  route('DELETE', '/presentations/:id/draft', 'decks', 'light', 'filtered', async (req, reply) => {
    const rev = Number((req.query as Record<string, unknown>).rev);
    if (req.viewer.kind === 'person') drafts.drop(req.viewer.id, params(req).id!, rev > 0 ? rev : undefined);
    return reply.code(204).send();
  });
  // Slides of deck `from` joined this one (Decks): the faces `from`'s file brought along come with them.
  route(
    'POST',
    '/presentations/:id/fonts-from',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const id = params(req).id!;
      const { from } = validate(z.object({ from: z.string().min(1).max(200) }).strict(), req.body);
      lib.presentations.mustExist(id);
      lib.access.need(req.viewer, 'presentation', from, 'view');
      lib.presentations.mustExist(from);
      return { faces: from === id ? 0 : hub.fonts.copyScoped(from, id, true) };
    },
  );
  // Slide locks (design/31 W4): who is in the deck and which slide each holds; every open editor asks every few seconds.
  route(
    'POST',
    '/presentations/:id/editing',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const b = validate(EditingBody, req.body);
      lib.presentations.mustExist(params(req).id!);
      // The others in the deck see who it is: a person by their account's name.
      const id = params(req).id!;
      return editing.handle(id, { ...b, name: nameOf(req) ?? b.name }, userOf(req) ?? null, (who) => {
        const v: Viewer | undefined =
          req.viewer.kind === 'all' ? req.viewer : who ? lib.access.person(who) : { kind: 'pin' };
        return !!v && lib.access.may(v, 'presentation', id, 'edit');
      });
    },
  );
  route(
    'DELETE',
    '/presentations/:id',
    'decks',
    'full',
    { of: 'presentation', need: 'manage' },
    async (req, reply) => {
      const id = params(req).id!;
      lib.presentations.mustExist(id);
      trash.put(req, 'presentation', id);
      return reply.code(204).send();
    },
  );
  // A deck somebody started and left without changing anything (design/50 §4.1). It goes only while it is as it was made and
  // nobody else has anything to do with it; whoever asks cannot know that for sure. `light`: a phone starts decks too.
  route(
    'POST',
    '/presentations/:id/discard',
    'decks',
    'light',
    { of: 'presentation', need: 'manage' },
    async (req): Promise<DiscardRes> => {
      const id = params(req).id!;
      const { client } = validate(z.object({ client: EditingId }).strict(), req.body);
      const has = (table: 'deck_comments' | 'deck_links' | 'deck_drafts') =>
        !!lib.db.prepare(`SELECT 1 FROM ${table} WHERE presentation_id = ? LIMIT 1`).get(id);
      const p = lib.presentations.must(id);
      const wanted =
        p.rev !== 1 ||
        isTemplate(p) ||
        has('deck_comments') ||
        has('deck_links') ||
        has('deck_drafts') ||
        editing.openElsewhere(id, client) ||
        lib.playlists.list().some((pl) => showsDeck(pl, id));
      return wanted ? { kept: true } : { kept: false, trash: trash.put(req, 'presentation', id) };
    },
  );
  route(
    'GET',
    '/presentations/:id/revisions',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      // the row is checked, not read: parsing the presentation (up to 8 MiB) to list its revisions was the rest of the cost
      lib.presentations.mustExist(params(req).id!);
      return savedByName(req.viewer, lib.revisions(params(req).id!));
    },
  );
  route(
    'GET',
    '/presentations/:id/revisions/:rev',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => lib.revision(params(req).id!, Number(params(req).rev)),
  );
  route(
    'POST',
    '/presentations/:id/restore/:rev',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const id = params(req).id!;
      const rev = Number(params(req).rev);
      const check = () =>
        refuseFields(req, () => presentationRefusal(lib.presentations.must(id), lib.revision(id, rev)));
      check();
      const kind = kindBack(req, id, rev);
      const keys = await hub.prerenderKeys.keysFor({ ...lib.revision(id, rev), id, kind });
      if (req.askAgain()) check();
      const saved = lib.restoreRevision(id, rev, by(req), keys, kindBack(req, id, rev));
      lib.emit([{ kind: 'presentation', id, rev: saved.rev, entity: saved }]);
      hub.imports.pptx.followUp(saved);
      return saved;
    },
  );
}
