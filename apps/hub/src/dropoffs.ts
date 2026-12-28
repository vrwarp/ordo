/**
 * Sponsored drop-off links and quarantined guest submissions (Bridges B1 & B3).
 *
 * A trusted user mints a time-boxed drop-off link (`#/dropoff/<id>.<secret>`). An untrusted guest
 * submits a deck (and optionally later sends an updated revision using their receipt token).
 * Submissions stay quarantined in `guest_submissions` until a trusted user reviews and clicks Accept.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DEFAULT_THEME, newId, Presentation, type Presentation as PresType } from '@ordo/domain';
import { nowIso, writeTx } from './db.ts';
import { badRequest, HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';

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

export class Dropoffs {
  private submits = new Map<string, number[]>();
  private lib: Library;
  private now: () => number;

  constructor(lib: Library, now: () => number = () => Date.now()) {
    this.lib = lib;
    this.now = now;
  }

  private pruneExpired(): void {
    this.lib.db.prepare(`DELETE FROM dropoff_links WHERE expires_at <= ?`).run(this.now());
  }

  private rowToLink(r: LinkRow): DropoffLink {
    const c = this.lib.db
      .prepare(`SELECT COUNT(*) AS n FROM guest_submissions WHERE dropoff_id = ? AND status != 'dismissed'`)
      .get(r.id) as { n: number };
    return {
      id: r.id,
      title: r.title,
      sponsorName: r.sponsor_name,
      targetBooth: r.target_booth === 1,
      ...(r.folder_id ? { folderId: r.folder_id } : {}),
      createdAt: r.created_at,
      expiresAt: new Date(r.expires_at).toISOString(),
      submissions: c.n,
    };
  }

  private rowToSummary(r: SubRow, link?: LinkRow): GuestSubmissionSummary {
    const l =
      link ??
      (this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(r.dropoff_id) as
        | LinkRow
        | undefined);
    return {
      id: r.id,
      dropoffId: r.dropoff_id,
      dropoffTitle: l?.title ?? 'Drop-off',
      guestName: r.guest_name,
      deckTitle: r.deck_title,
      slideCount: r.slide_count,
      rev: r.rev,
      status: r.status,
      ...(r.accepted_presentation_id ? { acceptedPresentationId: r.accepted_presentation_id } : {}),
      targetBooth: l?.target_booth === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  listLinks(): DropoffLink[] {
    this.pruneExpired();
    const rows = this.lib.db
      .prepare(`SELECT * FROM dropoff_links ORDER BY created_at DESC, rowid DESC`)
      .all() as LinkRow[];
    return rows.map((r) => this.rowToLink(r));
  }

  createLink(
    o: { title: string; days?: number; targetBooth?: boolean; folderId?: string },
    sponsor: { id?: string; name: string },
  ): DropoffLink & { secret: string } {
    this.pruneExpired();
    const count = (this.lib.db.prepare(`SELECT COUNT(*) AS n FROM dropoff_links`).get() as { n: number }).n;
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

  revokeLink(id: string): void {
    const r = this.lib.db.prepare(`DELETE FROM dropoff_links WHERE id = ?`).run(id);
    if (!r.changes) throw notFound('Drop-off link not found.');
  }

  open(id: string, secret: string | undefined): DropoffLink & { expires: number } {
    if (!secret) throw ended();
    const row = this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(id) as
      | LinkRow
      | undefined;
    if (!row || row.expires_at <= this.now()) throw ended();
    const got = sha256(secret);
    if (got.length !== row.secret_hash.length || !timingSafeEqual(got, row.secret_hash)) throw ended();
    return { ...this.rowToLink(row), expires: row.expires_at };
  }

  submit(
    link: DropoffLink,
    input: { guestName: string; title: string; sections: PresType['sections']; receipt?: string },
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
      sections: input.sections,
      arrangements: [],
      themeId: DEFAULT_THEME.id,
      archived: false,
      source: { kind: 'manual' },
    });
    const ts = nowIso();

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
    const created = this.lib.db.prepare(`SELECT * FROM guest_submissions WHERE id = ?`).get(id) as SubRow;
    return { submission: this.rowToSummary(created), receipt };
  }

  listSubmissions(): GuestSubmissionSummary[] {
    this.pruneExpired();
    const rows = this.lib.db
      .prepare(
        `SELECT * FROM guest_submissions WHERE status != 'dismissed' ORDER BY updated_at DESC, rowid DESC`,
      )
      .all() as SubRow[];
    return rows.map((r) => this.rowToSummary(r));
  }

  getSubmission(subId: string): GuestSubmissionDetail {
    const row = this.lib.db.prepare(`SELECT * FROM guest_submissions WHERE id = ?`).get(subId) as
      | SubRow
      | undefined;
    if (!row) throw notFound('Submission not found.');
    const deck = Presentation.parse(JSON.parse(row.deck_json));
    return { ...this.rowToSummary(row), deck };
  }

  acceptSubmission(
    subId: string,
    opts: { savedBy?: string; ownerId?: string; shareWithBooth?: boolean },
  ): { presentation: PresType; updatedExisting: boolean } {
    return writeTx(this.lib.db, () => {
      const row = this.lib.db.prepare(`SELECT * FROM guest_submissions WHERE id = ?`).get(subId) as
        | SubRow
        | undefined;
      if (!row) throw notFound('Submission not found.');
      const link = this.lib.db.prepare(`SELECT * FROM dropoff_links WHERE id = ?`).get(row.dropoff_id) as
        | LinkRow
        | undefined;
      const incoming = Presentation.parse(JSON.parse(row.deck_json));

      // Bridge B3: update the previously accepted deck in place (creating a new revision; never breaks pinned live services).
      if (row.accepted_presentation_id) {
        const cur = this.lib.presentations.get(row.accepted_presentation_id);
        if (cur) {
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
      const created = this.lib.savePresentation(
        {
          ...incoming,
          id: newId(),
          rev: 1,
          ...(link?.folder_id ? { folderId: link.folder_id } : {}),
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

  dismissSubmission(subId: string): void {
    const r = this.lib.db
      .prepare(`UPDATE guest_submissions SET status = 'dismissed', updated_at = ? WHERE id = ?`)
      .run(nowIso(), subId);
    if (!r.changes) throw notFound('Submission not found.');
  }
}
