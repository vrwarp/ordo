/**
 * The band's words through the hub (design/44 §4): a stream to each iPad of its own, apart from the screens' sockets, made
 * only while one listens. The hub hears and passes on as every device of the band does (`BandRoom`); beside that it says
 * where the service is, and makes the changes that somebody said for everyone part of it.
 */
import type { ServerResponse } from 'node:http';
import {
  type BandLive,
  BandRoom,
  type BandWord,
  bandLiveOf,
  changedBand,
  newId,
  type Room,
} from '@ordo/domain';
import { BAND_ROUTES, type BandMsg, BandSayBody } from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { type BandCaller, bandCaller, member } from './bandcaller.ts';
import { BandStore, bandSeq } from './bandstore.ts';
import { HttpError } from './errors.ts';
import { LiveRejection } from './livesource.ts';
import { whoOf } from './liveaside.ts';
import { type LiveApiCtx, routeFn } from './routeKit.ts';
import { validate } from './validate.ts';

const BEAT_MS = 2000;
/** So much not taken in by one iPad: its stream ends, and it asks anew. */
const BEHIND_BYTES = 1024 * 1024;
const MOST_STREAMS = 100;
const HUB = 'hub';

type Stream = { res: ServerResponse; who: BandCaller; device?: string; req: FastifyRequest; rooms?: string };

export function registerBandLive(app: FastifyInstance, ctx: LiveApiCtx): void {
  const { live, auth, log } = ctx;
  const route = routeFn(app, { paced: false });
  const band = new BandStore(auth.db);
  const caller = (req: FastifyRequest) => bandCaller(req, () => band);
  const streams = new Set<Stream>();
  const room = new BandRoom();
  // A hub that was just started and runs nothing says nothing: Booth may be running one without it.
  let last = JSON.stringify({ items: [] });
  let seq = '';
  let due = false;
  let beat: ReturnType<typeof setInterval> | undefined;

  const write = (s: Stream, m: BandMsg) => {
    if (s.res.writableLength > BEHIND_BYTES) s.res.destroy();
    else s.res.write(`data: ${JSON.stringify(m)}\n\n`);
  };
  /** A guest hears of the set they were given, and of no other; an introduction only whoever it is for. */
  const forWho = (s: Pick<Stream, 'who' | 'device'>, words: readonly BandWord[]): BandWord[] =>
    words.filter((w) => {
      if (w.k === 'rtc') return w.to === s.device;
      if (!s.who.guest) return true;
      const plan = s.who.code?.plan;
      return w.k === 'live' ? !w.live.plan || w.live.plan === plan : w.k === 'change' && w.run === plan;
    });
  /** What a stream hears of the rooms: a guest only of those where their set runs. */
  const roomsFor = (who: BandCaller, all: readonly Room[]): BandMsg | undefined => {
    const now = ctx.roomsNow?.();
    if (!now || !all.length) return undefined;
    const rooms = all.map((r) => {
      const l = now.live.find((x) => x.room === r.id);
      return {
        id: r.id,
        name: r.name,
        ...(l ? { runs: { name: l.name, ...(l.playlistId ? { plan: l.playlistId } : {}) } } : {}),
      };
    });
    return {
      t: 'rooms',
      here: now.here,
      rooms: who.guest ? rooms.filter((r) => r.runs?.plan === who.code?.plan) : rooms,
    };
  };
  const roomsNow = (): readonly Room[] => {
    try {
      return band.rooms();
    } catch {
      return [];
    }
  };
  const tellRooms = (s: Stream, all: readonly Room[]) => {
    const m = roomsFor(s.who, all);
    const text = m && JSON.stringify(m);
    if (!m || text === s.rooms) return;
    s.rooms = text;
    write(s, m);
  };
  const pass = (words: readonly BandWord[]) => {
    for (const s of streams) {
      const mine = forWho(s, words);
      if (mine.length) write(s, { t: 'words', words: mine });
    }
  };
  const say = (w: { k: 'live'; seq: number; live: BandLive } | { k: 'took'; of: string; no?: string }) => {
    const word: BandWord = { ...w, id: newId(), dev: HUB, by: '', c: room.tick(Date.now()) };
    pass(room.hear([word]));
  };
  /** Where the service is, once whenever it is somewhere else for the band. */
  const look = () => {
    due = false;
    const now = bandLiveOf(live.state);
    const text = JSON.stringify(now);
    if (text === last) return;
    last = text;
    say({ k: 'live', seq: live.state.seq, live: now });
  };
  // After what is running now: a GO is out before a chart is thought of (ALL-10).
  const soon = () => {
    if (due || !streams.size) return;
    due = true;
    setImmediate(look);
  };
  live.onDelta(soon);
  live.onState(soon);

  /** What somebody said for everyone becomes part of the running service, slides and all (LIVE-1, LIVE-2). */
  const take = async (w: Extract<BandWord, { k: 'change' }>, req: FastifyRequest) => {
    const playlist = live.state.mode === 'live' ? live.state.resolved?.playlist : undefined;
    if (playlist?.id !== w.run || room.tookOf(w.id)) return;
    const it = playlist.items.find((x) => x.id === w.item);
    if (it?.kind !== 'presentation')
      return say({ k: 'took', of: w.id, no: 'This song is not in the service.' });
    const { sections, skipped, ...said } = w.change;
    const origin = { role: 'operate' as const, id: undefined, who: whoOf(req.principal, req.ip) };
    try {
      if (Object.keys(said).length)
        await live.submitQueued(
          { k: 'item.band', itemId: w.item, band: changedBand(it.band, said) ?? null },
          origin,
        );
      if (sections !== undefined)
        await live.submitQueued({ k: 'item.arrange', itemId: w.item, sections }, origin);
      if (skipped !== undefined) await live.submitQueued({ k: 'item.skip', itemId: w.item, skipped }, origin);
      // The service says it first, so that nobody sees the old key in between.
      look();
      say({ k: 'took', of: w.id });
    } catch (e) {
      if (!(e instanceof LiveRejection)) throw e;
      say({ k: 'took', of: w.id, no: e.message });
    }
  };

  const eachBeat = () => {
    room.tidy();
    const all = ctx.roomsNow ? roomsNow() : [];
    for (const s of [...streams]) {
      // Whoever may no longer be here hears no more; it asks anew, and is told why.
      try {
        s.req.askAgain();
        caller(s.req);
      } catch (e) {
        if (e instanceof HttpError && e.status < 500) {
          s.res.destroy();
          continue;
        }
      }
      write(s, { t: 'beat', hub: Date.now() });
      tellRooms(s, all);
    }
    look();
    try {
      const now = bandSeq(auth.db);
      if (now !== seq) for (const s of streams) write(s, { t: 'poke' });
      seq = now;
    } catch {
      // The library's file cannot be read for a moment.
    }
  };

  route('GET', BAND_ROUTES.live, 'public', 'view', 'link', async (req, reply) => {
    const who = caller(req);
    const { device } = req.query as { device?: string };
    look();
    const hello: BandMsg = {
      t: 'hello',
      hub: Date.now(),
      words: forWho({ who, device }, room.all()),
      ...(who.guest ? {} : { key: keyOr() }),
    };
    reply.header('cache-control', 'no-store');
    if ((req.query as { once?: string }).once || req.method === 'HEAD') return hello;
    if (streams.size >= MOST_STREAMS)
      throw new HttpError(503, 'too_many', 'Too many iPads listen to this hub.');
    const headers = reply.getHeaders();
    reply.hijack();
    const res = reply.raw;
    for (const [k, v] of Object.entries(headers)) if (v !== undefined) res.setHeader(k, v);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' });
    const s: Stream = { res, who, req, ...(device ? { device } : {}) };
    if (!streams.size) {
      try {
        seq = bandSeq(auth.db);
      } catch {
        seq = '';
      }
      beat = setInterval(eachBeat, BEAT_MS);
      beat.unref();
    }
    streams.add(s);
    res.on('close', () => {
      streams.delete(s);
      if (!streams.size) clearInterval(beat);
    });
    res.on('error', () => res.destroy());
    res.write('retry: 1000\n');
    write(s, hello);
    tellRooms(s, roomsNow());
  });
  const keyOr = (): string | undefined => {
    try {
      return band.key();
    } catch (e) {
      log.warn({ err: (e as Error).message }, 'the key of the band could not be read');
      return undefined;
    }
  };

  // Its own words, and what it heard from others: so that a hub that was started again knows where the band is.
  route('POST', BAND_ROUTES.say, 'public', 'view', 'link', async (req) => {
    const who = caller(req);
    const { words } = validate(BandSayBody, req.body);
    // A guest is here, and says nothing for the band.
    const heard = room.hear(who.guest ? words.filter((w) => w.k === 'here') : (member(who), words));
    pass(heard);
    for (const w of heard) if (w.k === 'change') await take(w, req);
    return { hub: Date.now() };
  });

  app.addHook('preClose', async () => {
    clearInterval(beat);
    for (const s of streams) s.res.destroy();
  });
}
