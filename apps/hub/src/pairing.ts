/**
 * Ephemeral "Present on another computer" pairing (Bridge B5).
 *
 * A trusted speaker mints a short-lived 6-digit code for one deck. On an untrusted room PC,
 * entering the code exchanges it (single-use) for a path-scoped HttpOnly cookie granting read-only
 * access to ONLY that deck's sanitized slides and files. Clicking Disconnect (or waiting for expiry)
 * immediately invalidates the pairing so the room PC's next poll gets 404 and wipes its view.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { FileRef } from '@ordo/domain';
import { newId } from '@ordo/domain';
import { HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';
import type { SharedDeck, Sharing } from './sharing.ts';

const PAIR_TTL_MS = 15 * 60_000;
const SESSION_TTL_MS = 4 * 60 * 60_000;
const PAIRINGS_MAX = 20;
const CLAIM_WINDOW_MS = 60_000;
const CLAIMS_PER_IP = 10;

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

type PairEntry = {
  id: string;
  deckId: string;
  deckTitle: string;
  code: string;
  secretHash: Buffer;
  claimed: boolean;
  notes: boolean;
  createdAt: string;
  codeExpiresAt: number;
  sessionExpiresAt: number;
};

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const gone = () => new HttpError(404, 'pair_ended', 'This presentation session has ended.');

export class Pairing {
  private entries = new Map<string, PairEntry>();
  private claimsByIp = new Map<string, number[]>();
  private lib: Library;
  private sharing: Sharing;
  private now: () => number;

  constructor(lib: Library, sharing: Sharing, now: () => number = () => Date.now()) {
    this.lib = lib;
    this.sharing = sharing;
    this.now = now;
  }

  private prune(): void {
    const t = this.now();
    for (const [id, e] of this.entries) {
      if (e.sessionExpiresAt <= t || (!e.claimed && e.codeExpiresAt <= t)) {
        this.entries.delete(id);
      }
    }
  }

  create(deckId: string, opts: { notes?: boolean } = {}): ActivePairing {
    this.prune();
    if (this.entries.size >= PAIRINGS_MAX) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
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
    const secret = randomBytes(32).toString('base64url');
    const now = this.now();
    const entry: PairEntry = {
      id,
      deckId: p.id,
      deckTitle: p.title,
      code,
      secretHash: sha256(secret),
      claimed: false,
      notes: opts.notes === true,
      createdAt: new Date(now).toISOString(),
      codeExpiresAt: now + PAIR_TTL_MS,
      sessionExpiresAt: now + SESSION_TTL_MS,
    };
    this.entries.set(id, entry);
    // Keep secret only until claimed? We generate a fresh secret on claim so create() never holds a reusable bearer.
    void secret;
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

  listActive(deckId?: string): ActivePairing[] {
    this.prune();
    const out: ActivePairing[] = [];
    for (const e of this.entries.values()) {
      if (deckId && e.deckId !== deckId) continue;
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

  revoke(id: string): void {
    if (!this.entries.delete(id)) throw notFound('Presentation session not found.');
  }

  claim(rawCode: string, ip: string): { id: string; secret: string; expiresAt: number } {
    this.prune();
    const now = this.now();
    const hits = (this.claimsByIp.get(ip) ?? []).filter((t) => now - t < CLAIM_WINDOW_MS);
    if (hits.length >= CLAIMS_PER_IP) {
      throw new HttpError(429, 'too_many_requests', 'Too many code attempts. Wait a minute and try again.');
    }
    hits.push(now);
    this.claimsByIp.set(ip, hits);

    const code = rawCode.replace(/\D/g, '');
    if (code.length !== 6) throw new HttpError(404, 'invalid_code', 'That code is invalid or has expired.');
    const match = [...this.entries.values()].find(
      (e) => !e.claimed && e.codeExpiresAt > now && e.code === code,
    );
    if (!match) throw new HttpError(404, 'invalid_code', 'That code is invalid or has expired.');
    const secret = randomBytes(32).toString('base64url');
    match.claimed = true;
    match.secretHash = sha256(secret);
    match.sessionExpiresAt = now + SESSION_TTL_MS;
    return { id: match.id, secret, expiresAt: match.sessionExpiresAt };
  }

  private verify(id: string, secret: string | undefined): PairEntry {
    this.prune();
    if (!secret) throw gone();
    const e = this.entries.get(id);
    if (!e || !e.claimed || e.sessionExpiresAt <= this.now()) throw gone();
    const got = sha256(secret);
    if (got.length !== e.secretHash.length || !timingSafeEqual(got, e.secretHash)) throw gone();
    return e;
  }

  view(id: string, secret: string | undefined): { deck: SharedDeck; json: string } {
    const e = this.verify(id, secret);
    return this.sharing.buildEphemeralView(e.deckId, e.notes, new Date(e.sessionExpiresAt).toISOString());
  }

  file(id: string, secret: string | undefined, hash: string): FileRef | undefined {
    const e = this.verify(id, secret);
    const v = this.sharing.buildEphemeralView(e.deckId, e.notes, new Date(e.sessionExpiresAt).toISOString());
    return v.files.has(hash) ? this.lib.getFile(hash) : undefined;
  }
}
