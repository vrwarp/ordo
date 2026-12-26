/**
 * What people changed in a deck on a phone and have not put in yet (design/28 §17.4, ADR 0029). One draft for a person
 * and a deck, with the version it was made from, so that any device of theirs can put it in, look at it or drop it. It
 * is a table of its own: a draft never saves the deck and reaches no revision, no other person and not the live service.
 *
 * A read asks the access rule again each time. Whoever lost the deck gets back the lines they wrote themselves, and
 * nothing of the deck; with the deck back, the draft is what it was.
 */
import type { Presentation, Slide } from '@ordo/domain';
import {
  type DeckDraft,
  type DeckDraftPut,
  type DeckDraftSaved,
  DRAFT_CODES,
  type DraftRow,
} from '@ordo/protocol';
import type { Viewer } from './access.ts';
import { writeTx } from './db.ts';
import { HttpError } from './errors.ts';
import type { Library } from './library.ts';

/** Decks one person may have a draft of. */
export const DRAFTS_PER_PERSON = 20;
/** A draft nobody touched for this long goes. */
export const DRAFT_DAYS = 90;
const DRAFT_MS = DRAFT_DAYS * 86_400_000;
/** Lines of their own a person who lost the deck gets back. */
const WORDS_MAX = 500;

type Row = {
  presentation_id: string;
  draft_rev: number;
  base_rev: number;
  base_json: string;
  json: string;
  slide_id: string | null;
  saved_at: number;
};

const iso = (ms: number) => new Date(ms).toISOString();
const slidesOf = (p: Presentation): Slide[] => p.sections.flatMap((s) => s.slides);

/** How many slides of `draft` are not as in `base`: changed, new, gone or in another place. */
export function slidesChanged(base: Presentation, draft: Presentation): number {
  const was = slidesOf(base);
  const now = slidesOf(draft);
  const before = new Map(was.map((s) => [s.id, JSON.stringify(s)]));
  const after = new Set(now.map((s) => s.id));
  const changed = new Set<string>(was.filter((s) => !after.has(s.id)).map((s) => s.id));
  for (const s of now) if (before.get(s.id) !== JSON.stringify(s)) changed.add(s.id);
  // Moved: out of the longest run that kept its order would be exact; a neighbour that changed is enough to count one.
  const order = was.filter((s) => after.has(s.id)).map((s) => s.id);
  const kept = now.filter((s) => before.has(s.id)).map((s) => s.id);
  if (!changed.size && order.some((id, i) => kept[i] !== id)) return 1;
  return changed.size;
}

function linesOf(p: Presentation): string[] {
  const out: string[] = [];
  const add = (t: string | undefined) => {
    for (const line of (t ?? '').split(/\r?\n/)) if (line.trim()) out.push(line.trim());
  };
  for (const s of slidesOf(p)) {
    for (const o of s.objects) {
      if (o.type === 'text') add(o.text);
      else if (o.type === 'shape' && o.table) for (const c of o.table.cells) add(c.text);
    }
    add(s.notes);
  }
  return out;
}

/** The lines of a draft the deck did not have: the person's own words. */
export function ownWords(base: Presentation, draft: Presentation): string[] {
  const had = new Set(linesOf(base));
  return [...new Set(linesOf(draft).filter((l) => !had.has(l)))].slice(0, WORDS_MAX);
}

export class Drafts {
  private lib: Library;
  private now: () => number;
  constructor(lib: Library, now: () => number = Date.now) {
    this.lib = lib;
    this.now = now;
  }

  private row(user: string, deck: string): Row | undefined {
    return this.lib.db
      .prepare(`SELECT * FROM deck_drafts WHERE user_id = ? AND presentation_id = ?`)
      .get(user, deck) as Row | undefined;
  }

  get(user: string, deck: string): DeckDraft | undefined {
    const r = this.row(user, deck);
    return (
      r && {
        draftRev: r.draft_rev,
        savedAt: iso(r.saved_at),
        baseRev: r.base_rev,
        base: JSON.parse(r.base_json) as Presentation,
        draft: JSON.parse(r.json) as Presentation,
        ...(r.slide_id ? { slideId: r.slide_id } : {}),
      }
    );
  }

  /** The deck at `rev`, as the hub has it: the draft's own copy, the deck, or a kept version of it. */
  base(user: string, deck: string, rev: number): string | undefined {
    const had = this.row(user, deck);
    if (had?.base_rev === rev) return had.base_json;
    const now = this.lib.presentations.get(deck);
    if (now?.rev === rev) return JSON.stringify(now);
    return (
      this.lib.db
        .prepare(`SELECT json FROM presentation_revisions WHERE presentation_id = ? AND rev = ?`)
        .get(deck, rev) as { json: string } | undefined
    )?.json;
  }

  /** Stores the draft (checked by the route) over the one it goes on from. */
  put(user: string, deck: string, d: DeckDraftPut, base: string): DeckDraftSaved {
    return writeTx(this.lib.db, () => {
      this.prune();
      const was = this.row(user, deck);
      if ((was?.draft_rev ?? 0) !== d.draftRev && was)
        throw new HttpError(409, DRAFT_CODES.changed, 'Your draft was changed on another device.', {
          draftRev: was.draft_rev,
        });
      if (!was) {
        const n = this.lib.db
          .prepare(`SELECT COUNT(*) AS n FROM deck_drafts WHERE user_id = ?`)
          .get(user) as {
          n: number;
        };
        if (n.n >= DRAFTS_PER_PERSON)
          throw new HttpError(
            409,
            DRAFT_CODES.full,
            `You have changes waiting in ${n.n} decks. Put some in or discard them first.`,
          );
      }
      const at = this.now();
      // Never a number this person's devices have seen for another draft of the deck: one that was put in is gone.
      const rev = Math.max(was?.draft_rev ?? 0, d.draftRev) + 1;
      const json = JSON.stringify(d.draft);
      this.lib.db
        .prepare(
          `INSERT INTO deck_drafts (user_id, presentation_id, draft_rev, base_rev, base_json, json, slide_id, made_at, saved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, presentation_id) DO UPDATE SET draft_rev = excluded.draft_rev,
             base_rev = excluded.base_rev, base_json = excluded.base_json, json = excluded.json,
             slide_id = excluded.slide_id, saved_at = excluded.saved_at`,
        )
        .run(user, deck, rev, d.baseRev, base, json, d.slideId ?? null, at, at);
      this.lib.refs.recordDraft(user, deck, json, base);
      return { draftRev: rev, savedAt: iso(at) };
    });
  }

  /** `rev`: only that draft (it was put in); a later one of another device stays. */
  drop(user: string, deck: string, rev?: number): void {
    this.lib.db
      .prepare(
        `DELETE FROM deck_drafts WHERE user_id = ? AND presentation_id = ? AND (? IS NULL OR draft_rev = ?)`,
      )
      .run(user, deck, rev ?? null, rev ?? null);
  }

  list(v: Viewer): DraftRow[] {
    if (v.kind !== 'person') return [];
    const rows = this.lib.db
      .prepare(`SELECT * FROM deck_drafts WHERE user_id = ? AND saved_at > ? ORDER BY saved_at DESC`)
      .all(v.id, this.now() - DRAFT_MS) as Row[];
    return rows.map((r) => {
      const id = r.presentation_id;
      const base = JSON.parse(r.base_json) as Presentation;
      const draft = JSON.parse(r.json) as Presentation;
      const at = { presentationId: id, draftRev: r.draft_rev, savedAt: iso(r.saved_at) };
      const slides = slidesChanged(base, draft);
      const deck = this.lib.access.level(v, 'presentation', id) && this.lib.presentations.get(id);
      return deck
        ? { ...at, slides, title: deck.title }
        : { ...at, slides, lost: true as const, words: ownWords(base, draft) };
    });
  }

  /** Who has changes waiting in a deck, for Booth before it goes live: only people who could still put them in. */
  waiting(deck: string): { id: string; name: string }[] {
    const rows = this.lib.db
      .prepare(
        `SELECT u.id AS id, u.name AS name FROM deck_drafts d JOIN users u ON u.id = d.user_id
         WHERE d.presentation_id = ? AND d.saved_at > ? AND u.state = 'active' ORDER BY d.saved_at DESC`,
      )
      .all(deck, this.now() - DRAFT_MS) as { id: string; name: string }[];
    return rows.filter((r) => {
      const v = this.lib.access.person(r.id);
      return !!v && this.lib.access.may(v, 'presentation', deck, 'edit');
    });
  }

  /** The decks whose drafts use a media item, but for those that use it themselves. */
  usingMedia(mediaId: string, decks: readonly string[]): { id: string; title: string }[] {
    const quoted = JSON.stringify(mediaId);
    const rows = this.lib.db
      .prepare(
        `SELECT DISTINCT d.presentation_id AS id, COALESCE(p.title, '') AS title FROM deck_drafts d
         LEFT JOIN presentations p ON p.id = d.presentation_id WHERE instr(d.json, ?) > 0 ORDER BY title, id`,
      )
      .all(quoted) as { id: string; title: string }[];
    return rows.filter((r) => !decks.includes(r.id));
  }

  /** Drafts nobody touched for `DRAFT_DAYS`. */
  prune(): void {
    this.lib.db.prepare(`DELETE FROM deck_drafts WHERE saved_at < ?`).run(this.now() - DRAFT_MS);
  }
}
