/**
 * What the band's page asks of the library (design/44 §3): everything it needs in one request that says what it has
 * already, the codes that let a guest or a borrowed iPad in, what was played, and what was tried.
 */
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type BandBundle,
  type BandPlan,
  type BandSong,
  bandPlan,
  bandSong,
  changedBand,
  goodData,
  mayPut,
  newId,
  type Playlist,
  type PlaylistItem,
  pdfFiles,
  Presentation,
  zonedParts,
  zonedToMs,
} from '@ordo/domain';
import {
  API_PREFIX,
  BAND_ROUTES,
  BandCodeBody,
  BandPushBody,
  type BandCodeMade,
  BandLeftPut,
  type BandPaper,
  BandPlanBody,
  BandPlayedPut,
  BandRecordBody,
  BandSyncBody,
  COOKIE_SESSION,
} from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { mayPushTo, sendPush } from './push.ts';
import { BAND_COOKIE, type BandCaller, bandCaller, member } from './bandcaller.ts';
import { cookieOpts, OPEN_BODY_LIMIT } from './booth.ts';
import { cookieName } from './cookies.ts';
import { badRequest, gone, HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';
import { whoOf } from './liveaside.ts';
import { pdfPaper, photoPaper } from './media/paper.ts';
import { deviceName } from './people.ts';
import { type LibraryApiCtx, routeFn } from './routeKit.ts';
import { readMultipart } from './multipart.ts';
import { isActiveMime, sendFile } from './send.ts';
import { readHead, sniff } from './store.ts';
import { validate } from './validate.ts';

const DAY = 86_400_000;
/** Plans without a date, and those that are over, stay on iPads for so long after they were changed. */
const OLD_PLANS_MS = 45 * DAY;
/** The library is read for so long before anything else has its turn. */
const TURN_MS = 8;
const SPARE_MS = 10 * 60_000;
const SPARE_DAY_MS = 12 * 3600_000;
/** What was told longer ago is no news: a hub that was off, a plan from a backup. */
const TOLD_NEWS_MS = 10 * 60_000;
const SHARED_MS = 400 * DAY;
const PDF_MAX_BYTES = 100 * 1024 * 1024;

/** The songs as the band reads them, each made once of its version. */
class Songs {
  private made = new Map<string, BandSong>();
  private lib: Library;
  constructor(lib: Library) {
    this.lib = lib;
  }
  async all(also: ReadonlySet<string>): Promise<Map<string, BandSong>> {
    const rows = this.lib.db
      .prepare(`SELECT id, rev, archived FROM presentations WHERE kind = 'song'`)
      .all() as { id: string; rev: number; archived: number }[];
    const out = new Map<string, BandSong>();
    const read = this.lib.db.prepare(`SELECT json FROM presentations WHERE id = ?`);
    let turn = performance.now();
    for (const r of rows) {
      if (r.archived && !also.has(r.id)) continue;
      let s = this.made.get(r.id);
      if (s?.rev !== r.rev) {
        if (performance.now() - turn > TURN_MS) {
          await new Promise((f) => setImmediate(f));
          turn = performance.now();
        }
        const row = read.get(r.id) as { json: string } | undefined;
        const p = row && Presentation.safeParse(JSON.parse(row.json)).data;
        if (!p) continue;
        s = bandSong(p);
        this.made.set(r.id, s);
      }
      out.set(r.id, s);
    }
    for (const id of this.made.keys()) if (!out.has(id)) this.made.delete(id);
    return out;
  }
}

const dayOf = (at: number, zone: string) => {
  const p = zonedParts(at, zone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
};

export function registerBandRoutes(app: FastifyInstance, ctx: LibraryApiCtx): void {
  const { lib, auth, store } = ctx;
  const { band } = lib;
  const route = routeFn(app, { paced: true });
  const caller = (req: FastifyRequest) => bandCaller(req, () => band);
  const songs = new Songs(lib);
  const params = (req: FastifyRequest) => req.params as Record<string, string>;
  const zone = () => ctx.backups.timeZone();
  const savedBy = (req: FastifyRequest) => whoOf(req.principal, req.ip).savedBy;

  /** What Booth no longer sees has no name here either (design/34 §6). */
  const seen = (kind: 'presentation' | 'media', id: string) =>
    lib.access.may({ kind: lib.access.on ? 'pin' : 'all' }, kind, id, 'view');
  const titleOf = (it: PlaylistItem): string | null => {
    if (it.kind === 'presentation') {
      const r = lib.db.prepare(`SELECT title, kind FROM presentations WHERE id = ?`).get(it.presentationId) as
        | { title: string; kind: string }
        | undefined;
      if (r?.kind === 'song') return null;
      return r && seen('presentation', it.presentationId) ? r.title : '';
    }
    if ('mediaId' in it && it.mediaId)
      return seen('media', it.mediaId) ? (lib.media.get(it.mediaId)?.name ?? '') : '';
    return 'title' in it && typeof it.title === 'string' ? it.title : 'name' in it ? String(it.name) : '';
  };
  const plansFor = (c: BandCaller): Playlist[] => {
    if (c.guest) return [lib.playlists.get(c.code?.plan ?? '')].filter((p) => p !== undefined);
    const since = Date.now() - OLD_PLANS_MS;
    const day = dayOf(since, zone());
    const ids = lib.db
      .prepare(
        `SELECT id FROM playlists WHERE COALESCE(json_extract(json, '$.serviceDate') >= ?, updated_at >= ?)`,
      )
      .all(day, new Date(since).toISOString()) as { id: string }[];
    return ids.flatMap(({ id }) => lib.playlists.get(id) ?? []);
  };
  const songsOf = (plans: readonly BandPlan[]) =>
    new Set(
      plans.flatMap((p) => p.items.flatMap((it) => (it.kind === 'presentation' ? [it.presentationId] : []))),
    );

  const lastPlayed = (all: readonly BandSong[]) => {
    const last = band.lastPlayed();
    return Object.fromEntries(all.flatMap((s) => (last[s.id] ? [[s.id, last[s.id]!]] : [])));
  };

  const sync = async (c: BandCaller): Promise<Omit<BandBundle, 'songs' | 'has'> & { all: BandSong[] }> => {
    const plans = plansFor(c).map((p) => bandPlan(p, titleOf));
    const named = songsOf(plans);
    let all = [...(await songs.all(named)).values()];
    let docs = band.docs(c.owner);
    if (c.guest) {
      // Nothing but that set (GUEST-2), and its PDFs only where whoever gave the code said so.
      all = all
        .filter((s) => named.has(s.id))
        .map(({ links: _l, pdfs, ...s }) => ({
          ...s,
          ...(!pdfs?.length ? {} : c.code?.pdfs ? { pdfs } : { held: true as const }),
        }));
      docs = docs.filter((d) => {
        const x = (d.data ?? {}) as { song?: string; plan?: string };
        if (d.who === 'me' || d.gone || d.kind === 'house') return true;
        return !!x.song && named.has(x.song) && (!x.plan || x.plan === c.code?.plan);
      });
    }
    return {
      at: Date.now(),
      me: {
        id: c.owner,
        name: c.name,
        ...(c.books ? { books: true } : {}),
        ...(c.until === undefined ? {} : { until: c.until }),
        ...(c.guest ? { guest: true } : {}),
        ...(c.code?.kind === 'shared' ? { shared: true } : {}),
      },
      all,
      plans,
      docs,
      played: c.guest ? {} : lastPlayed(all),
    };
  };

  route('POST', BAND_ROUTES.sync, 'public', 'view', 'link', async (req, reply): Promise<BandBundle> => {
    const c = caller(req);
    const b = validate(BandSyncBody, req.body);
    if (b.device) {
      const here = band.seen({
        id: b.device,
        name: c.name || deviceName(req.headers['user-agent']),
        ...(c.person ? { person: c.person } : {}),
        ...(c.code ? { code: c.code.id } : {}),
        ...(b.instrument ? { instrument: b.instrument } : {}),
        ...(b.has ? { has: b.has } : {}),
      });
      if (!here) throw new HttpError(403, 'band_ended', 'An admin ended ordo on this device.');
    }
    const refused: string[] = [];
    for (const p of b.put) {
      if (!mayPut(p, { guest: c.guest }) || !goodData(p)) refused.push(`${p.kind}:${p.id}`);
      else band.put(p, { owner: c.owner, by: c.name, byId: c.owner });
    }
    const { all, ...x } = await sync(c);
    reply.header('cache-control', 'no-store');
    return {
      ...x,
      songs: all.filter((s) => b.songs[s.id] !== s.rev),
      has: all.map((s) => s.id),
      ...(refused.length ? { refused } : {}),
    };
  });

  // A PDF and the pictures of its pages. For Booth `/files/…` answers as well; a device with a code has only this.
  route('GET', `${BAND_ROUTES.files}/:hash`, 'public', 'view', 'link', async (req, reply) => {
    const c = caller(req);
    const hash = params(req).hash!;
    const f = /^[0-9a-f]{64}$/.test(hash) ? lib.getFile(hash) : undefined;
    const may =
      !!f &&
      (await sync(c)).all.some((s) => s.pdfs?.some((p) => p.ref === hash) || pdfFiles(s.pdfs).includes(hash));
    if (!f || !may) throw notFound();
    return sendFile(req, reply, store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      cacheControl: 'private, max-age=31536000, immutable',
      download: isActiveMime(f.mime),
    });
  });
  // A PDF, or photographs of a sheet: tried now, and its pages made for iPads (PDF-2, PDF-3).
  route('POST', BAND_ROUTES.files, 'edit', 'full', 'filtered', async (req, reply) => {
    const { files } = await readMultipart(ctx, req, { maxFiles: 20, limit: PDF_MAX_BYTES });
    const dir = await mkdtemp(join(tmpdir(), 'ordo-paper-'));
    try {
      const [first] = files;
      if (!first) throw badRequest('No file');
      const heads = await Promise.all(files.map(async (f) => Buffer.from(await readHead(f.path))));
      const isPdf = heads[0]!.includes('%PDF-');
      const kinds = heads.map((h) => sniff(h));
      if (isPdf ? files.length > 1 : !kinds.every((k) => k?.mime.startsWith('image/')))
        throw new HttpError(415, 'unsupported_file', 'Add one PDF, or pictures of its pages.');
      const paper = isPdf
        ? await pdfPaper(first.path, dir)
        : await photoPaper(
            files.map((f) => f.path),
            dir,
          );
      const keep = async (path: string, ext: string, mime: string, hash?: string) => {
        const put = await store.put(path, { ext, mime, hash, bytes: (await stat(path)).size });
        lib.access.uploaded(req.viewer, put.hash);
        return put.hash;
      };
      const pages: string[] = [];
      for (const p of paper.pages) pages.push(await keep(p, 'jpg', 'image/jpeg'));
      const kind = isPdf ? { ext: 'pdf', mime: 'application/pdf' } : kinds[0]!;
      const bytes = first.bytes;
      const made: BandPaper = {
        ref: await keep(first.path, kind.ext, kind.mime, first.hash),
        bytes,
        files: pages,
        ratios: paper.ratios,
        found: paper.found,
        ...(paper.key ? { key: paper.key } : {}),
      };
      return reply.code(201).send(made);
    } finally {
      await Promise.all(files.map((f) => rm(f.path, { force: true })));
      await rm(dir, { recursive: true, force: true });
    }
  });

  // Anyone in the band says what a song of a plan is in, from an iPad (ALL-13). The plan's history says who.
  route('POST', BAND_ROUTES.plan, 'public', 'view', 'link', async (req) => {
    member(caller(req));
    const { plan, changes } = validate(BandPlanBody, req.body);
    const cur = lib.playlists.get(plan);
    if (!cur) throw gone('set');
    const by = new Map(changes.map((c) => [c.item, c]));
    const items = cur.items.map((it) => {
      const c = by.get(it.id);
      if (!c || it.kind !== 'presentation') return it;
      const { item: _i, sections, skipped, ...said } = c;
      const { band: was, sections: order, skipped: out, ...rest } = it;
      const now = changedBand(was, said);
      const next = sections === undefined ? order : (sections ?? undefined);
      const left = skipped ?? out;
      return {
        ...rest,
        ...(now ? { band: now } : {}),
        ...(next ? { sections: next } : {}),
        ...(left ? { skipped: true } : {}),
      };
    });
    const saved = lib.playlists.update(plan, { ...cur, items }, cur.rev, savedBy(req));
    lib.emit([{ kind: 'playlist', id: plan, rev: saved.rev, entity: saved }]);
    return { rev: saved.rev };
  });

  // ---- what was tried, and what was played ----
  route('GET', BAND_ROUTES.records, 'public', 'view', 'link', async (req) => {
    member(caller(req));
    return band.records();
  });
  route('POST', BAND_ROUTES.records, 'public', 'view', 'link', async (req, reply) => {
    member(caller(req));
    const { plan, record } = validate(BandRecordBody, req.body);
    const p = lib.playlists.get(plan);
    if (!p) throw gone('set');
    const id = `led:${newId()}`;
    band.record(
      id,
      Date.now(),
      { rehearsal: true, played: [], tried: record.tried },
      { id: p.id, name: p.name },
    );
    return reply.code(201).send({ id });
  });
  route('PUT', `${BAND_ROUTES.records}/:id`, 'public', 'view', 'link', async (req, reply) => {
    member(caller(req));
    const b = validate(BandLeftPut, req.body);
    const id = params(req).id!;
    if (b.settled) band.settle(id, b.settled);
    if (b.rehearsal !== undefined) band.setRehearsal(id, b.rehearsal);
    return reply.code(204).send();
  });
  route('GET', BAND_ROUTES.played, 'edit', 'full', 'booth', async (req) => {
    const q = req.query as { from?: string; to?: string };
    const at = (s: string | undefined, or: number) => {
      const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s ?? '');
      return m ? zonedToMs(zone(), Number(m[1]), Number(m[2]), Number(m[3]), 0, 0) : or;
    };
    const gone = (id: string) => !lib.presentations.get(id) || seen('presentation', id);
    return band.played(at(q.from, 0), at(q.to, Date.now()) + DAY).filter((r) => gone(r.song));
  });
  route('POST', BAND_ROUTES.played, 'edit', 'full', 'booth', async (req, reply) => {
    const b = validate(BandPlayedPut, req.body);
    if ('gone' in b) band.takePlayed(b.service, b.item);
    else {
      const p = lib.presentations.must(seen('presentation', b.song) ? b.song : '');
      band.addPlayed(p.id, p.title, b.at, b.key ?? p.meta.key);
    }
    return reply.code(204).send();
  });

  // ---- codes ----
  /** A guest's code ends with the day of its set; one for a set without a date, twelve hours from now. */
  const guestUntil = (p: Playlist): number => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(p.serviceDate ?? '');
    const end = m ? zonedToMs(zone(), Number(m[1]), Number(m[2]), Number(m[3]), 23, 59) : 0;
    return Math.max(end, Date.now() + SPARE_DAY_MS);
  };
  route('GET', BAND_ROUTES.codes, 'public', 'view', 'link', async (req) => {
    member(caller(req));
    return band.codes();
  });
  route('POST', BAND_ROUTES.codes, 'public', 'view', 'link', async (req, reply) => {
    const c = member(caller(req));
    const b = validate(BandCodeBody, req.body);
    let until = Date.now() + SHARED_MS;
    let name = b.name || (b.kind === 'guest' ? 'Guest' : 'iPad of the church');
    if (b.kind === 'guest') {
      const p = lib.playlists.get(b.plan ?? '');
      if (!p) throw gone('set');
      until = guestUntil(p);
    } else if (b.kind === 'spare') {
      until = Date.now() + SPARE_MS;
      name = c.name;
    }
    const made: BandCodeMade = band.makeCode(b, { name, until, ...(c.person ? { person: c.person } : {}) });
    return reply.code(201).send(made);
  });
  route('DELETE', `${BAND_ROUTES.codes}/:id`, 'public', 'view', 'link', async (req, reply) => {
    member(caller(req));
    band.endCode(params(req).id!);
    return reply.code(204).send();
  });
  route(
    'POST',
    BAND_ROUTES.open,
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { code } = validate(z.object({ code: z.string().max(60).nullable() }).strict(), req.body);
      reply.header('cache-control', 'no-store');
      if (code === null) {
        reply.clearCookie(BAND_COOKIE, { path: `${API_PREFIX}/band` });
        return reply.code(204).send();
      }
      const c = band.mustCode(code);
      if (c.kind === 'spare' && c.person) {
        // The person's own sign-in on this device, for today (SPARE-1). The code is used once.
        band.endCode(c.id);
        const https = req.protocol === 'https';
        const { token } = auth.createPersonSession(c.person, {
          app: 'booth',
          cap: 'full',
          keep: false,
          device: `${deviceName(req.headers['user-agent'])}, for today`,
          https,
        });
        reply.setCookie(cookieName(COOKIE_SESSION, https), token, cookieOpts(req, SPARE_DAY_MS / 1000));
        return { kind: 'spare' as const, name: c.name };
      }
      let use = code;
      let until = c.expiresAt;
      if (c.kind === 'spare') {
        // A hub without people: the iPad comes in as one of the church's, until tonight.
        band.endCode(c.id);
        until = Date.now() + SPARE_DAY_MS;
        use = band.makeCode({ kind: 'shared', name: 'Spare iPad' }, { name: 'Spare iPad', until }).code;
      }
      // Until a day later: the service it is for may still run.
      reply.setCookie(BAND_COOKIE, use, {
        ...cookieOpts(req, Math.max(60, Math.floor((until - Date.now()) / 1000) + DAY / 1000)),
        path: `${API_PREFIX}/band`,
      });
      return { kind: c.kind, name: c.name, ...(c.plan ? { plan: c.plan } : {}) };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  // ---- notifications, for whoever wants them (NEWS-5) ----
  const mustPush = (endpoint: string) => {
    if (!mayPushTo(endpoint, ctx.cfg.pushTest))
      throw badRequest('Not the address of a push service', 'invalid');
  };
  route('GET', BAND_ROUTES.push, 'public', 'view', 'link', async (req) => {
    member(caller(req));
    return { key: band.pushKeys().publicKey };
  });
  route('POST', BAND_ROUTES.push, 'public', 'view', 'link', async (req, reply) => {
    const c = member(caller(req));
    const b = validate(BandPushBody, req.body);
    if (b.sub) mustPush(b.sub.endpoint);
    band.setPush(b.device, c.person, b.sub);
    return reply.code(204).send();
  });
  /** The last word to the band of each plan that was passed on, by its time. */
  const passed = new Map<string, string>();
  const tellAll = async (p: Playlist) => {
    const at = p.band?.told?.at;
    // One that was told before this hub began, or was copied along with a plan, is no news.
    if (!p.band?.ready || !at || passed.get(p.id) === at || Date.now() - Date.parse(at) > TOLD_NEWS_MS)
      return;
    passed.set(p.id, at);
    const to = band.pushes();
    if (!to.length) return;
    const first = p.band.ready.at === at;
    const n = p.band.told!.songs.length;
    const message = {
      title: first ? `${p.name} is ready` : `${p.name} has changed`,
      body: first ? `${n} ${n === 1 ? 'song' : 'songs'}` : 'What is new stands at the top of the set',
      url: `#set=${p.id}`,
      tag: p.id,
    };
    const o = {
      keys: band.pushKeys(),
      contact: `https://${ctx.cfg.domain}`,
      ...(ctx.cfg.pushTest ? { also: ctx.cfg.pushTest } : {}),
    };
    for (const { device, sub } of to)
      if ((await sendPush(o, sub, message)) === 'gone') band.setPush(device, undefined, null);
  };
  lib.onChange((changes) => {
    for (const c of changes)
      if (c.kind === 'playlist' && !c.deleted && c.entity) void tellAll(c.entity as Playlist).catch(() => {});
  });

  // ---- devices ----
  route('GET', BAND_ROUTES.devices, 'public', 'view', 'link', async (req) => {
    member(caller(req));
    return band.devices();
  });
  route('DELETE', `${BAND_ROUTES.devices}/:id`, 'admin', 'full', 'none', async (req, reply) => {
    band.endDevice(params(req).id!);
    return reply.code(204).send();
  });
}
