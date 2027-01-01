/**
 * Ephemeral "Present on another computer" pairing (Bridge B5).
 *
 * A trusted speaker mints a short-lived 6-digit code for one deck. On an untrusted room PC,
 * entering the code exchanges it (single-use) for a path-scoped HttpOnly cookie granting read-only
 * access to ONLY that deck's sanitized slides and files. Clicking Disconnect (or waiting for expiry)
 * immediately invalidates the pairing so the room PC's next poll gets 404 and wipes its view.
 *
 * A pairing is its maker's (design/34 §6): only they see it, its code and the deck's title, and end it. It stands as a
 * link does (`Sharing.stands`): only while they may open the deck, asked at each use.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { type FileRef, newId, slideMediaIds, stillFile } from '@ordo/domain';
import { onlyLooks, type Viewer } from './access.ts';
import { refsIn } from './collect.ts';
import { conflict, HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';
import { isPrivateAddress, networkOf } from './net.ts';
import type { DeckLink, SharedDeck, Sharing } from './sharing.ts';
import { digest, isSecret, newSecret } from './secrets.ts';

const PAIR_TTL_MS = 15 * 60_000;
const SESSION_TTL_MS = 4 * 60 * 60_000;
/** Of one maker (all PINs are one). */
const PAIRINGS_MAX = 20;
const PAIRINGS_TOTAL = 500;
const CLAIM_WINDOW_MS = 60_000;
/** Codes one network may try in a minute. */
const CLAIMS_PER_NETWORK = 10;
/** Wrong codes a minute from outside the building, all networks together: six digits are few for many guessers. */
const WRONG_CLAIMS = 60;
/** Bounded relay queue per direction so a silent peer cannot grow memory. */
const QUEUE_MAX = 64;
const POLL_WAIT_MS = 25_000;

export type ActivePairing = {
  id: string;
  deckId: string;
  deckTitle: string;
  code: string;
  claimed: boolean;
  notes: boolean;
  createdAt: string;
  expiresAt: string;
};

type Queued = { seq: number; msg: unknown };
type Waiter = (status: 'ready' | 'gone') => void;

type PairEntry = {
  id: string;
  /** The person who made it; undefined: a PIN, or a hub without accounts. */
  maker?: string;
  deckId: string;
  deckTitle: string;
  code: string;
  secretHash: Buffer;
  claimed: boolean;
  notes: boolean;
  createdAt: string;
  codeExpiresAt: number;
  sessionExpiresAt: number;
  toRoom: Queued[];
  toRoomSeq: number;
  roomWaiters: Set<Waiter>;
  toSpeaker: Queued[];
  toSpeakerSeq: number;
  speakerWaiters: Set<Waiter>;
};

const gone = () => new HttpError(404, 'pair_ended', 'This presentation session has ended.');

export class Pairing {
  private entries = new Map<string, PairEntry>();
  private claims = new Map<string, number[]>();
  private wrong: number[] = [];
  private lib: Library;
  private sharing: Sharing;
  private now: () => number;

  constructor(lib: Library, sharing: Sharing, now: () => number = () => Date.now()) {
    this.lib = lib;
    this.sharing = sharing;
    this.now = now;
  }

  private drop(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    for (const w of e.roomWaiters) w('gone');
    e.roomWaiters.clear();
    for (const w of e.speakerWaiters) w('gone');
    e.speakerWaiters.clear();
  }

  private prune(): void {
    const t = this.now();
    for (const [id, e] of this.entries) {
      if (e.sessionExpiresAt <= t || (!e.claimed && e.codeExpiresAt <= t)) {
        this.drop(id);
      }
    }
  }

  private isOf(e: PairEntry, v: Viewer): boolean {
    return v.kind === 'all' || (v.kind === 'person' ? e.maker === v.id : v.kind === 'pin' && !e.maker);
  }

  /** Whoever made it, while they may still open the deck; undefined: it has ended. */
  private maker(e: PairEntry): Viewer | undefined {
    const { access } = this.lib;
    if (!access.on) return { kind: 'all' };
    const v: Viewer | undefined = e.maker ? access.person(e.maker) : { kind: 'pin' };
    return v && access.may(v, 'presentation', e.deckId, 'view') ? v : undefined;
  }

  create(deckId: string, opts: { notes?: boolean }, by: Viewer): ActivePairing {
    this.prune();
    const own = [...this.entries.values()].filter((e) => this.isOf(e, by));
    if (own.length >= PAIRINGS_MAX || this.entries.size >= PAIRINGS_TOTAL) {
      // A code nobody used makes room; a computer that is showing the deck never does.
      const unused = own.find((e) => !e.claimed);
      if (!unused) throw conflict('Too many computers are connected. Disconnect one first.');
      this.drop(unused.id);
    }
    const p = this.lib.presentations.must(deckId);
    const id = newId();
    // Generate a 6-digit numeric code not currently in use.
    let code = '';
    for (let i = 0; i < 10; i++) {
      const candidate = String(randomInt(100_000, 1_000_000));
      if (![...this.entries.values()].some((e) => !e.claimed && e.code === candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) code = String(randomInt(100_000, 1_000_000));
    const now = this.now();
    const entry: PairEntry = {
      id,
      ...(by.kind === 'person' ? { maker: by.id } : {}),
      deckId: p.id,
      deckTitle: p.title,
      code,
      // Nothing opens it until the code is used: the secret is made then.
      secretHash: randomBytes(32),
      claimed: false,
      notes: opts.notes === true,
      createdAt: new Date(now).toISOString(),
      codeExpiresAt: now + PAIR_TTL_MS,
      sessionExpiresAt: now + SESSION_TTL_MS,
      toRoom: [],
      toRoomSeq: 0,
      roomWaiters: new Set(),
      toSpeaker: [],
      toSpeakerSeq: 0,
      speakerWaiters: new Set(),
    };
    this.entries.set(id, entry);
    return {
      id: entry.id,
      deckId: entry.deckId,
      deckTitle: entry.deckTitle,
      code: entry.code,
      claimed: false,
      notes: entry.notes,
      createdAt: entry.createdAt,
      expiresAt: new Date(entry.codeExpiresAt).toISOString(),
    };
  }

  /** The viewer's own. */
  listActive(v: Viewer, deckId?: string): ActivePairing[] {
    this.prune();
    const out: ActivePairing[] = [];
    for (const e of this.entries.values()) {
      if (!this.isOf(e, v) || (deckId && e.deckId !== deckId) || !this.maker(e)) continue;
      out.push({
        id: e.id,
        deckId: e.deckId,
        deckTitle: e.deckTitle,
        code: e.claimed ? '••••••' : e.code,
        claimed: e.claimed,
        notes: e.notes,
        createdAt: e.createdAt,
        expiresAt: new Date(e.claimed ? e.sessionExpiresAt : e.codeExpiresAt).toISOString(),
      });
    }
    return out;
  }

  /** Somebody else's is not there. */
  revoke(id: string, v: Viewer): void {
    const e = this.entries.get(id);
    if (!e || !this.isOf(e, v)) throw notFound('Presentation session not found.');
    this.drop(id);
  }

  /** The room computer is done. */
  end(id: string, secret: string | undefined): void {
    this.drop(this.verify(id, secret).id);
  }

  /** The edit PIN changed: what a PIN let in ends, as its links do (`Sharing.endAllLinks`). */
  endOfPins(): void {
    for (const e of [...this.entries.values()]) if (!e.maker) this.drop(e.id);
  }

  /** Someone was signed out everywhere, suspended or removed. */
  endOf(person: string): void {
    for (const e of [...this.entries.values()]) if (e.maker === person) this.drop(e.id);
  }

  claim(rawCode: string, ip: string): { id: string; secret: string; expiresAt: number } {
    this.prune();
    const now = this.now();
    const from = networkOf(ip);
    const recent = (list: number[] = []) => list.filter((t) => now - t < CLAIM_WINDOW_MS);
    const hits = recent(this.claims.get(from));
    const outside = !isPrivateAddress(ip);
    this.wrong = recent(this.wrong);
    if (hits.length >= CLAIMS_PER_NETWORK || (outside && this.wrong.length >= WRONG_CLAIMS)) {
      throw new HttpError(429, 'too_many_requests', 'Too many code attempts. Wait a minute and try again.');
    }
    if (this.claims.size > 1000)
      for (const [k, list] of this.claims) if (!recent(list).length) this.claims.delete(k);
    this.claims.set(from, [...hits, now]);

    const code = rawCode.replace(/\D/g, '');
    const match = [...this.entries.values()].find(
      (e) => !e.claimed && e.codeExpiresAt > now && e.code === code && this.maker(e),
    );
    if (code.length !== 6 || !match) {
      if (outside) this.wrong.push(now);
      throw new HttpError(404, 'invalid_code', 'That code is invalid or has expired.');
    }
    const secret = newSecret();
    match.claimed = true;
    match.secretHash = digest(secret);
    match.sessionExpiresAt = now + SESSION_TTL_MS;
    return { id: match.id, secret, expiresAt: match.sessionExpiresAt };
  }

  private owned(id: string, v: Viewer): PairEntry {
    this.prune();
    const e = this.entries.get(id);
    if (!e || !this.isOf(e, v)) throw notFound('Presentation session not found.');
    if (!this.maker(e)) {
      this.drop(e.id);
      throw notFound('Presentation session not found.');
    }
    return e;
  }

  private push(queue: Queued[], seq: number, msg: unknown, waiters: Set<Waiter>): void {
    queue.push({ seq, msg });
    if (queue.length > QUEUE_MAX) queue.splice(0, queue.length - QUEUE_MAX);
    for (const w of waiters) w('ready');
    waiters.clear();
  }

  private async waitFor(
    waiters: Set<Waiter>,
    waitMs: number,
    signal?: AbortSignal,
  ): Promise<'ready' | 'gone' | 'timeout'> {
    if (signal?.aborted) return 'timeout';
    return new Promise((resolve) => {
      const done = (status: 'ready' | 'gone' | 'timeout') => {
        clearTimeout(timer);
        waiters.delete(onWake);
        signal?.removeEventListener('abort', onAbort);
        resolve(status);
      };
      const onWake: Waiter = (s) => done(s);
      const onAbort = () => done('timeout');
      const timer = setTimeout(() => done('timeout'), waitMs);
      waiters.add(onWake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Speaker -> room computer: relay a live player message. */
  sendToRoom(id: string, v: Viewer, msg: unknown): void {
    const e = this.owned(id, v);
    this.push(e.toRoom, ++e.toRoomSeq, msg, e.roomWaiters);
  }

  /** Speaker long-polls for messages from the room computer (`fallback.ready`, `health`, clicker keys). */
  async pollForSpeaker(
    id: string,
    v: Viewer,
    after: number,
    waitMs = POLL_WAIT_MS,
    signal?: AbortSignal,
  ): Promise<{ seq: number; messages: unknown[]; claimed: boolean }> {
    const e = this.owned(id, v);
    const read = () => {
      const items = e.toSpeaker.filter((x) => x.seq > after);
      return { seq: e.toSpeakerSeq, messages: items.map((x) => x.msg), claimed: e.claimed };
    };
    const first = read();
    if (first.messages.length || waitMs <= 0) return first;
    const status = await this.waitFor(e.speakerWaiters, waitMs, signal);
    if (status === 'gone' || !this.entries.has(id)) throw notFound('Presentation session not found.');
    return read();
  }

  /** Room computer -> speaker: relay a live player reply or clicker key. */
  sendToSpeaker(id: string, secret: string | undefined, msg: unknown): void {
    const e = this.verify(id, secret);
    if (!this.maker(e)) {
      this.drop(e.id);
      throw gone();
    }
    this.push(e.toSpeaker, ++e.toSpeakerSeq, msg, e.speakerWaiters);
  }

  /** Room computer long-polls for messages from the speaker (`live.state`, `live.delta`, `fallback.hello`). */
  async pollForRoom(
    id: string,
    secret: string | undefined,
    after: number,
    waitMs = POLL_WAIT_MS,
    signal?: AbortSignal,
  ): Promise<{ seq: number; messages: unknown[] }> {
    const e = this.verify(id, secret);
    if (!this.maker(e)) {
      this.drop(e.id);
      throw gone();
    }
    const read = () => {
      const items = e.toRoom.filter((x) => x.seq > after);
      return { seq: e.toRoomSeq, messages: items.map((x) => x.msg) };
    };
    const first = read();
    if (first.messages.length || waitMs <= 0) return first;
    const status = await this.waitFor(e.roomWaiters, waitMs, signal);
    if (status === 'gone' || !this.entries.has(id)) throw gone();
    return read();
  }

  private verify(id: string, secret: string | undefined): PairEntry {
    this.prune();
    if (!secret) throw gone();
    const e = this.entries.get(id);
    if (!e || !e.claimed || e.sessionExpiresAt <= this.now()) throw gone();
    if (!isSecret(secret, e.secretHash)) throw gone();
    return e;
  }

  /** What the room computer is given, as a link's page is. The notes only of someone who may read them. */
  private link(e: PairEntry): DeckLink & { deck: string } {
    const v = this.maker(e);
    if (!v) {
      this.drop(e.id);
      throw gone();
    }
    return {
      id: `pair:${e.id}`,
      deck: e.deckId,
      can: 'view',
      notes: e.notes && !onlyLooks(v, this.lib.access.grants('presentation', e.deckId)),
      createdAt: e.createdAt,
      expiresAt: new Date(e.sessionExpiresAt).toISOString(),
      comments: 0,
      answers: 0,
    };
  }

  view(id: string, secret: string | undefined): { deck: SharedDeck; json: string } {
    return this.sharing.view(this.link(this.verify(id, secret)));
  }

  file(id: string, secret: string | undefined, hash: string): FileRef | undefined {
    const e = this.verify(id, secret);
    const l = this.link(e);
    const shared = this.sharing.file(l, hash);
    if (shared) return shared;
    // The live player also needs videos, audio, countdown backgrounds (without numerals), and hidden slides the speaker shows.
    const p = this.lib.presentations.get(e.deckId);
    if (!p || p.archived) return undefined;
    const mediaIds = new Set<string>(p.backgroundMediaId ? [p.backgroundMediaId] : []);
    for (const sec of p.sections) {
      for (const s of sec.slides) {
        if (s.backgroundMediaId) mediaIds.add(s.backgroundMediaId);
        for (const mid of slideMediaIds(s)) mediaIds.add(mid);
      }
    }
    for (const mid of mediaIds) {
      const m = this.lib.media.get(mid);
      if (!m) continue;
      if (
        m.delivery?.hash === hash ||
        m.original?.hash === hash ||
        m.poster?.hash === hash ||
        stillFile(m)?.hash === hash
      ) {
        return this.lib.files.getFile(hash);
      }
    }
    if (refsIn(JSON.stringify(p)).has(hash)) return this.lib.files.getFile(hash);
    return undefined;
  }
}
