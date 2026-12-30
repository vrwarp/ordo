/**
 * Sponsored drop-off links and quarantined guest submissions (Bridges B1 & B3).
 *
 * A trusted user mints a time-boxed drop-off link (`#/dropoff/<id>.<secret>`). An untrusted guest
 * submits a deck (and optionally later sends an updated revision using their receipt token).
 * Submissions stay quarantined in `guest_submissions` until a trusted user reviews and clicks Accept.
 *
 * The inbox is one for everyone in Decks. What becomes of a submission is not: the deck it was accepted into, and the
 * folder a link names, are told only to who may see them, and a newer version goes into that deck only by someone who may
 * change it (design/34 §6).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DEFAULT_THEME, newId, Presentation, type Presentation as PresType } from '@ordo/domain';
import { mayDecks, type Viewer, worksInBooth } from './access.ts';
import { nowIso, writeTx } from './db.ts';
import { checkNames } from './enforce.ts';
import { badRequest, conflict, HttpError, notFound } from './errors.ts';
import {
  type GuestPictures,
  PICTURES_MAX,
  renameMedia,
  type SentPicture,
  type WaitingPicture,
} from './guestpictures.ts';
import type { Library } from './library.ts';
import { mediaIdsIn } from './liveview.ts';
import type { MediaService } from './media/service.ts';

export const DROPOFF_DAYS_MAX = 30;
const DROPOFFS_MAX = 30;
const SUBMISSIONS_MAX = 50;
const SUBMIT_WINDOW_MS = 60 * 60_000;
const SUBMITS_PER_WINDOW = 20;
const SLIDES_MAX = 100;

export type DropoffLink = {
  id: string;
  title: string;
  sponsorName: string;
  targetBooth: boolean;
  folderId?: string;
  createdAt: string;
  expiresAt: string;
  submissions: number;
};

export type GuestSubmissionSummary = {
  id: string;
  dropoffId: string;
  dropoffTitle: string;
  guestName: string;
  deckTitle: string;
  slideCount: number;
  rev: number;
  status: 'pending' | 'accepted' | 'dismissed';
  acceptedPresentationId?: string;
  targetBooth: boolean;
  createdAt: string;
  updatedAt: string;
};

export type GuestSubmissionDetail = GuestSubmissionSummary & {
  deck: PresType;
  /** The pictures that came with it, by the ids its slides name. */
  pictures: WaitingPicture[];
};

type LinkRow = {
  id: string;
  secret_hash: Buffer;
  title: string;
  sponsor_id: string | null;
  sponsor_name: string;
  target_booth: number;
  folder_id: string | null;
  created_at: string;
  expires_at: number;
};

type SubRow = {
  id: string;
  dropoff_id: string;
  receipt_hash: Buffer;
  guest_name: string;
  deck_title: string;
  deck_json: string;
  slide_count: number;
  rev: number;
  status: 'pending' | 'accepted' | 'dismissed';
  accepted_presentation_id: string | null;
  created_at: string;
  updated_at: string;
};

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const ended = () => new HttpError(404, 'dropoff_ended', 'This drop-off link has ended. Ask for a new one.');
const cleanText = (s: string, max: number, fallback: string) =>
  s
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, max) || fallback;

/**
 * What a guest's deck brings: its words and shapes. Not what only this hub's own import writes (`pptx`, `imported`,
 * `prerender`), nor cues, which would play on the church's equipment.
 */
const withoutHubs = (sections: PresType['sections']): PresType['sections'] =>
  sections.map(({ midi: _s, ...sec }) => ({
    ...sec,
    slides: sec.slides.map(
      ({ midiCues: _c, midi: _m, onShow: _o, pptx: _p, imported: _i, prerender: _r, ...sl }) => sl,
    ),
  }));

/** `rev`: the version somebody looked at. The guest may have sent another since. */
function asSeen(row: SubRow, rev: number | undefined): void {
  if (rev !== undefined && rev !== row.rev)
    throw new HttpError(
      409,
      'newer_version',
      `${row.guest_name} sent a newer version in the meantime. Look at it first.`,
    );
}

export class Dropoffs {
  private submits = new Map<string, number[]>();
  private lib: Library;
  private now: () => number;
  private pictures: GuestPictures | undefined;
  /** Submissions whose pictures are being put into the library. */
  private accepting = new Set<string>();

  constructor(lib: Library, now: () => number = () => Date.now(), pictures?: GuestPictures) {
    this.lib = lib;
    this.now = now;
    this.pictures = pictures;
  }

  private sub(id: string): SubRow {
    const row = this.lib.db.prepare(`SELECT * FROM guest_submissions WHERE id = ?`).get(id) as
      | SubRow
      | undefined;
    if (!row) throw notFound('Submission not found.');
    return row;
  }

  private picturesOf(row: SubRow): WaitingPicture[] {
    const r = this.lib.db
      .prepare(`SELECT json FROM guest_submission_pictures WHERE submission_id = ?`)
      .get(row.id) as { json: string } | undefined;
    return (r && this.pictures?.of(row.dropoff_id, JSON.parse(r.json) as SentPicture[])) ?? [];
  }

  /** A picture that waits with a submission, for whoever looks at it. */
  picture(subId: string, hash: string): { path: string; mime: string } {
    const row = this.sub(subId);
    const p = this.picturesOf(row).find((x) => x.hash === hash);
    if (!p || !this.pictures) throw notFound();
    return this.pictures.fileOf(row.dropoff_id, p);
  }

  private pruneExpired(): void {
    // One with something nobody has looked at yet stays, out of sight: its submissions would go with it.
    this.lib.db
      .prepare(
        `DELETE FROM dropoff_links WHERE expires_at <= ? AND NOT EXISTS
         (SELECT 1 FROM guest_submissions s WHERE s.dropoff_id = dropoff_links.id AND s.status = 'pending')`,
      )
      .run(this.now());
  }

  private sees(v: Viewer | undefined, kind: 'presentation' | 'folder', id: string): boolean {
    return !v || !!this.lib.access.level(v, kind, id);
  }

  private rowToLink(r: LinkRow, v?: Viewer): DropoffLink {
    const c = this.lib.db
      .prepare(`SELECT COUNT(*) AS n FROM guest_submissions WHERE dropoff_id = ? AND status != 'dismissed'`)
      .get(r.id) as { n: number };
    return {
      id: r.id,
      title: r.title,
      sponsorName: r.sponsor_name,
      targetBooth: r.target_booth === 1,
      ...(r.folder_id && this.sees(v, 'folder', r.folder_id) ? { folderId: r.folder_id } : {}),
      createdAt: r.created_at,
      expiresAt: new Date(r.expires_at).toISOString(),
      submissions: c.n,
    };
  }

  private rowToSummary(r: SubRow, v?: Viewer): GuestSubmissionSummary {
    const l = this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(r.dropoff_id) as
      | LinkRow
      | undefined;
    return {
      id: r.id,
      dropoffId: r.dropoff_id,
      dropoffTitle: l?.title ?? 'Drop-off',
      guestName: r.guest_name,
      deckTitle: r.deck_title,
      slideCount: r.slide_count,
      rev: r.rev,
      status: r.status,
      ...(r.accepted_presentation_id && this.sees(v, 'presentation', r.accepted_presentation_id)
        ? { acceptedPresentationId: r.accepted_presentation_id }
        : {}),
      targetBooth: l?.target_booth === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  listLinks(v?: Viewer): DropoffLink[] {
    this.pruneExpired();
    const rows = this.lib.db
      .prepare(`SELECT * FROM dropoff_links WHERE expires_at > ? ORDER BY created_at DESC, rowid DESC`)
      .all(this.now()) as LinkRow[];
    return rows.filter((r) => this.stands(r)).map((r) => this.rowToLink(r, v));
  }

  createLink(
    o: { title: string; days?: number; targetBooth?: boolean; folderId?: string },
    sponsor: { id?: string; name: string },
  ): DropoffLink & { secret: string } {
    this.pruneExpired();
    const count = (
      this.lib.db.prepare(`SELECT COUNT(*) AS n FROM dropoff_links WHERE expires_at > ?`).get(this.now()) as {
        n: number;
      }
    ).n;
    if (count >= DROPOFFS_MAX) {
      throw badRequest(`At most ${DROPOFFS_MAX} active drop-off links are allowed. Revoke an old one first.`);
    }
    const id = newId();
    const secret = randomBytes(32).toString('base64url');
    const days = Math.min(DROPOFF_DAYS_MAX, Math.max(1, Math.round(o.days ?? 7)));
    const createdAt = nowIso();
    const expiresAt = this.now() + days * 24 * 60 * 60_000;
    const title = cleanText(o.title, 120, 'Sunday slides');
    const sponsorName = cleanText(sponsor.name, 60, 'Church team');
    this.lib.db
      .prepare(
        `INSERT INTO dropoff_links
          (id, secret_hash, title, sponsor_id, sponsor_name, target_booth, folder_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        sha256(secret),
        title,
        sponsor.id ?? null,
        sponsorName,
        o.targetBooth ? 1 : 0,
        o.folderId ?? null,
        createdAt,
        expiresAt,
      );
    const row = this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(id) as LinkRow;
    return { ...this.rowToLink(row), secret };
  }

  /** Ends links; what came by them stays until somebody has looked at it. How many there were. */
  private end(where: string, ...args: string[]): number {
    const now = this.now();
    const { changes } = this.lib.db
      .prepare(`UPDATE dropoff_links SET expires_at = ? WHERE expires_at > ? AND ${where}`)
      .run(now, now, ...args);
    this.pruneExpired();
    return changes;
  }

  revokeLink(id: string): void {
    if (!this.end('id = ?', id)) throw notFound('Drop-off link not found.');
  }

  /** The edit PIN changed: the links it made end. With accounts, a person's own do not: they follow the person. */
  endOfPins(): void {
    this.end(this.lib.access.on ? 'sponsor_id IS NULL' : '1');
  }

  /** Someone was signed out everywhere, suspended or removed. */
  endOf(person: string): void {
    this.end('sponsor_id = ?', person);
  }

  /**
   * A link stands as long as whoever made it could make one now (in Decks, or as somebody who works in Booth), asked at
   * each use as for a link to a deck (`Sharing.stands`).
   */
  private stands(r: LinkRow): boolean {
    if (!r.sponsor_id || !this.lib.access.on) return true;
    const v = this.lib.access.person(r.sponsor_id);
    if (v && (mayDecks(v) || worksInBooth(v))) return true;
    this.end('id = ?', r.id);
    return false;
  }

  open(id: string, secret: string | undefined): DropoffLink & { expires: number } {
    if (!secret) throw ended();
    const row = this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(id) as
      | LinkRow
      | undefined;
    if (!row || row.expires_at <= this.now()) throw ended();
    const got = sha256(secret);
    if (got.length !== row.secret_hash.length || !timingSafeEqual(got, row.secret_hash)) throw ended();
    if (!this.stands(row)) throw ended();
    return { ...this.rowToLink(row), expires: row.expires_at };
  }

  submit(
    link: DropoffLink,
    input: {
      guestName: string;
      title: string;
      sections: PresType['sections'];
      receipt?: string;
      pictures?: SentPicture[];
    },
  ): { submission: GuestSubmissionSummary; receipt?: string } {
    const now = this.now();
    const hits = (this.submits.get(link.id) ?? []).filter((t) => now - t < SUBMIT_WINDOW_MS);
    if (hits.length >= SUBMITS_PER_WINDOW) {
      throw new HttpError(429, 'rate_limited', 'Too many submissions on this link. Try again shortly.');
    }
    hits.push(now);
    this.submits.set(link.id, hits);

    const guestName = cleanText(input.guestName, 60, 'Guest speaker');
    const deckTitle = cleanText(input.title, 160, 'Guest deck');
    const slideCount = input.sections.reduce((n, s) => n + s.slides.length, 0);
    if (slideCount === 0) throw badRequest('Deck must contain at least one slide.');
    if (slideCount > SLIDES_MAX) throw badRequest(`Guest submissions may have at most ${SLIDES_MAX} slides.`);

    // Validate through the Presentation schema so no malformed objects enter quarantine.
    const validated = Presentation.parse({
      id: newId(),
      rev: 1,
      title: deckTitle,
      kind: 'slides',
      meta: { tags: ['guest-submission'] },
      sections: withoutHubs(input.sections),
      arrangements: [],
      themeId: DEFAULT_THEME.id,
      archived: false,
      source: { kind: 'manual' },
    });
    const ts = nowIso();
    const named = mediaIdsIn(validated.sections);
    const pictures = (input.pictures ?? [])
      .filter((p) => named.has(p.id))
      .map((p) => ({ id: p.id, hash: p.hash, name: cleanText(p.name, 120, 'Picture') }));
    if (pictures.length > PICTURES_MAX) throw badRequest(`At most ${PICTURES_MAX} pictures can be sent.`);
    if (pictures.length) this.pictures?.need(link.id, pictures);
    const keepPictures = (subId: string) =>
      this.lib.db
        .prepare(`INSERT OR REPLACE INTO guest_submission_pictures (submission_id, json) VALUES (?, ?)`)
        .run(subId, JSON.stringify(this.pictures ? pictures : []));

    // Bridge B3: if a valid receipt is supplied for an existing submission on this link, create a proposed revision.
    if (input.receipt) {
      const receiptHash = sha256(input.receipt);
      const existing = this.lib.db
        .prepare(`SELECT * FROM guest_submissions WHERE dropoff_id = ?`)
        .all(link.id) as SubRow[];
      const match = existing.find(
        (r) => r.receipt_hash.length === receiptHash.length && timingSafeEqual(r.receipt_hash, receiptHash),
      );
      if (!match) throw new HttpError(404, 'receipt_not_found', 'Submission receipt not found.');
      const nextRev = match.rev + 1;
      this.lib.db
        .prepare(
          `UPDATE guest_submissions
           SET guest_name = ?, deck_title = ?, deck_json = ?, slide_count = ?, rev = ?, status = 'pending', updated_at = ?
           WHERE id = ?`,
        )
        .run(guestName, deckTitle, JSON.stringify(validated), slideCount, nextRev, ts, match.id);
      keepPictures(match.id);
      const updated = this.lib.db
        .prepare(`SELECT * FROM guest_submissions WHERE id = ?`)
        .get(match.id) as SubRow;
      return { submission: this.rowToSummary(updated) };
    }

    const totalPending = (
      this.lib.db.prepare(`SELECT COUNT(*) AS n FROM guest_submissions WHERE status = 'pending'`).get() as {
        n: number;
      }
    ).n;
    if (totalPending >= SUBMISSIONS_MAX) {
      throw new HttpError(
        429,
        'inbox_full',
        'The church inbox is full. Ask the team to review pending decks.',
      );
    }

    const id = newId();
    const receipt = randomBytes(32).toString('base64url');
    this.lib.db
      .prepare(
        `INSERT INTO guest_submissions
          (id, dropoff_id, receipt_hash, guest_name, deck_title, deck_json, slide_count, rev, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'pending', ?, ?)`,
      )
      .run(id, link.id, sha256(receipt), guestName, deckTitle, JSON.stringify(validated), slideCount, ts, ts);
    keepPictures(id);
    const created = this.lib.db.prepare(`SELECT * FROM guest_submissions WHERE id = ?`).get(id) as SubRow;
    return { submission: this.rowToSummary(created), receipt };
  }

  listSubmissions(v?: Viewer): GuestSubmissionSummary[] {
    this.pruneExpired();
    const rows = this.lib.db
      .prepare(
        `SELECT * FROM guest_submissions WHERE status != 'dismissed' ORDER BY updated_at DESC, rowid DESC`,
      )
      .all() as SubRow[];
    return rows.map((r) => this.rowToSummary(r, v));
  }

  getSubmission(subId: string, v?: Viewer): GuestSubmissionDetail {
    const row = this.sub(subId);
    const deck = Presentation.parse(JSON.parse(row.deck_json));
    // As it would be accepted.
    return {
      ...this.rowToSummary(row, v),
      deck: { ...deck, sections: withoutHubs(deck.sections) },
      pictures: this.picturesOf(row),
    };
  }

  /** How much accepting it would add to the library. */
  picturesBytes(subId: string): number {
    return this.picturesOf(this.sub(subId)).reduce((n, p) => n + p.bytes, 0);
  }

  /** `acceptSubmission` with its pictures, which become media of whoever accepts it. */
  async accept(
    subId: string,
    opts: { savedBy?: string; shareWithBooth?: boolean; viewer?: Viewer; rev?: number },
    media: MediaService,
  ): Promise<{ presentation: PresType; updatedExisting: boolean }> {
    const row = this.sub(subId);
    const pictures = this.picturesOf(row);
    if (!this.pictures || !pictures.length) return this.acceptSubmission(subId, opts);
    this.refuse(row, opts);
    if (this.accepting.has(subId)) throw conflict('Someone is accepting this deck already.');
    this.accepting.add(subId);
    try {
      const taken = await this.pictures.take(row.dropoff_id, pictures, media);
      try {
        // The guest may have sent another version while the pictures were copied: these are not its pictures.
        const res = this.acceptSubmission(subId, { ...opts, rev: row.rev, pictures: taken.ids });
        taken.keep();
        return res;
      } catch (e) {
        await taken.undo();
        throw e;
      }
    } finally {
      this.accepting.delete(subId);
    }
  }

  /** Why this version cannot be accepted, or not by this person. */
  private refuse(row: SubRow, opts: { viewer?: Viewer; rev?: number }): void {
    asSeen(row, opts.rev);
    // Once more would put the guest's slides over what was done to the deck since.
    if (row.status === 'accepted') throw conflict('Someone accepted this deck already.');
    const into = row.accepted_presentation_id;
    // Someone else may have taken the first version, and the deck may be theirs alone.
    if (
      into &&
      this.lib.presentations.get(into) &&
      !this.lib.access.may(opts.viewer ?? { kind: 'all' }, 'presentation', into, 'edit')
    )
      throw new HttpError(
        403,
        'taken_by_other',
        'Someone else accepted the first version of this deck. Ask them to accept the new one.',
      );
  }

  acceptSubmission(
    subId: string,
    opts: {
      savedBy?: string;
      shareWithBooth?: boolean;
      viewer?: Viewer;
      rev?: number;
      /** The media that its pictures became. */
      pictures?: ReadonlyMap<string, string>;
    },
  ): { presentation: PresType; updatedExisting: boolean } {
    return writeTx(this.lib.db, () => {
      const row = this.sub(subId);
      this.refuse(row, opts);
      const link = this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(row.dropoff_id) as
        | LinkRow
        | undefined;
      const sent = Presentation.parse(JSON.parse(row.deck_json));
      const incoming = {
        ...sent,
        sections: renameMedia(withoutHubs(sent.sections), opts.pictures ?? new Map()),
      };
      const { access } = this.lib;
      const viewer: Viewer = opts.viewer ?? { kind: 'all' };

      // Bridge B3: update the previously accepted deck in place (creating a new revision; never breaks pinned live services).
      if (row.accepted_presentation_id) {
        const cur = this.lib.presentations.get(row.accepted_presentation_id);
        if (cur) {
          checkNames(this.lib, viewer, incoming, cur.id);
          const updated = this.lib.savePresentation(
            {
              ...cur,
              title: incoming.title,
              sections: incoming.sections,
              rev: cur.rev + 1,
            },
            { by: opts.savedBy ?? `Accepted guest update (${row.guest_name})` },
          );
          this.lib.db
            .prepare(`UPDATE guest_submissions SET status = 'accepted', updated_at = ? WHERE id = ?`)
            .run(nowIso(), row.id);
          this.lib.emit([{ kind: 'presentation', id: updated.id, rev: updated.rev, entity: updated }]);
          return { presentation: updated, updatedExisting: true };
        }
      }

      // Bridge B1: create a new trusted presentation from the quarantined submission.
      checkNames(this.lib, viewer, incoming);
      const folder = link?.folder_id;
      const inFolder =
        folder && this.lib.folders.has(folder) && (viewer.kind === 'all' || access.mayAdd(viewer, folder));
      const created = this.lib.savePresentation(
        {
          ...incoming,
          id: newId(),
          rev: 1,
          ...(inFolder ? { folderId: folder } : {}),
        },
        { create: true, by: opts.savedBy ?? `Accepted from guest (${row.guest_name})` },
      );
      if (this.lib.access?.on && (opts.shareWithBooth ?? link?.target_booth === 1)) {
        this.lib.access.share('presentation', created.id, { kind: 'booth' }, 'edit');
      }
      this.lib.db
        .prepare(
          `UPDATE guest_submissions SET status = 'accepted', accepted_presentation_id = ?, updated_at = ? WHERE id = ?`,
        )
        .run(created.id, nowIso(), row.id);
      this.lib.emit([{ kind: 'presentation', id: created.id, rev: created.rev, entity: created }]);
      return { presentation: created, updatedExisting: false };
    });
  }

  dismissSubmission(subId: string, rev?: number): void {
    const row = this.lib.db.prepare(`SELECT * FROM guest_submissions WHERE id = ?`).get(subId) as
      | SubRow
      | undefined;
    if (row) asSeen(row, rev);
    const r = this.lib.db
      .prepare(`UPDATE guest_submissions SET status = 'dismissed', updated_at = ? WHERE id = ?`)
      .run(nowIso(), subId);
    if (!r.changes) throw notFound('Submission not found.');
  }
}
