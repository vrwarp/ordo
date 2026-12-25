/**
 * Comments on a deck's slides, and links to one deck for people without a PIN (design/31 W11, ADR 0022). Both are
 * tables of their own: a comment never saves the deck, so nothing about it reaches a save, a revision or the live
 * service.
 *
 * A link shows one deck, as pictures its page draws, and nothing else of the hub: `view` returns a copy built field
 * by field, and `file` answers only for the files that copy names. What the copy leaves out on purpose: hidden
 * slides, kept second versions, the speaker's notes unless the link says so, and the imported file (it holds both).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  dressedDeck,
  withoutFrames,
  drawnMediaIds,
  type FileRef,
  type Font,
  newId,
  type Presentation,
  type Slide,
  slideContent,
  type SlideObject,
  stillFile,
  visibleFonts,
} from '@ordo/domain';
import { refsIn } from './collect.ts';
import { nowIso } from './db.ts';
import { badRequest, HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';

export const LINK_DAYS_MAX = 90;
const LINKS_PER_DECK = 20;
const COMMENTS_PER_DECK = 500;
/** Of those, the ones that came by link: guests can never fill the deck for the people who work on it. */
const GUEST_COMMENTS = 200;
const COMMENT_MAX = 2000;
/** What one link may write in ten minutes: whoever holds it is a stranger to the hub. */
const LINK_COMMENTS = 30;
const LINK_WINDOW_MS = 10 * 60_000;
/** What one link may read in a minute, all its guests together (a page asks four times, and once for each file). */
const READS: Record<'view' | 'comments' | 'file', number> = { view: 200, comments: 400, file: 3000 };
/** A built view is kept this long: a clip's still may finish without the deck changing. */
const VIEW_MS = 20_000;
const VIEWS_KEPT = 8;

export type Comment = {
  id: string;
  slideId: string;
  /** The comment this one answers. */
  replyTo?: string;
  name: string;
  text: string;
  at: string;
  /** Written through a link, so by someone without a PIN. */
  guest?: true;
  resolvedBy?: string;
};
export type DeckLink = {
  id: string;
  can: 'view' | 'comment';
  notes: boolean;
  createdAt: string;
  expiresAt: string;
  /** Comments that came by it. */
  comments: number;
};
/** What a link's page draws the deck from. */
export type SharedDeck = {
  title: string;
  can: DeckLink['can'];
  expiresAt: string;
  rev: number;
  slides: Slide[];
  backgroundMediaId?: string;
  /** Media id to the file of its still picture. */
  pictures: Record<string, string>;
  fonts: Font[];
};

type LinkRow = {
  id: string;
  presentation_id: string;
  secret_hash: string;
  can: string;
  notes: number;
  created_at: string;
  expires_at: number;
};
type CommentRow = {
  id: string;
  slide_id: string;
  reply_to: string | null;
  name: string;
  text: string;
  at: string;
  link_id: string | null;
  resolved_by: string | null;
};
type View = {
  rev: number;
  at: number;
  deck: SharedDeck;
  json: string;
  files: Map<string, FileRef | undefined>;
};

const hash = (s: string) => createHash('sha256').update(s).digest();
/** One answer for a link that never was, ended, or was given the wrong secret. */
const ended = () => new HttpError(404, 'link_ended', 'This link has ended. Ask for a new one.');

const cleanName = (s: string) =>
  s
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 40) || 'Someone';

/** The objects a drawing needs: without where they came from, and with the words it leaves out made unreadable. */
function sharedObjects(objects: SlideObject[]): SlideObject[] {
  return objects.map((o) => {
    const { origin: _from, ...rest } = o;
    const out = rest as SlideObject;
    const paras = 'paras' in out ? out.paras : undefined;
    if (!('text' in out) || typeof out.text !== 'string' || !paras?.some((p) => p?.hidden)) return out;
    // Laid out but not drawn (`TextPara.hidden`): the same length, so the runs still fit.
    const text = out.text
      .split('\n')
      .map((line, i) => (paras[i]?.hidden ? line.replace(/\S/g, 'x') : line))
      .join('\n');
    return { ...out, text } as SlideObject;
  });
}

/** A slide as a link shows it: listed field by field, so a new field stays private until someone adds it here. */
export function sharedSlide(s: Slide, notes: boolean): Slide {
  const ref = s.pptx?.show === 'picture' ? s.pptx.refMediaId : undefined;
  return {
    id: s.id,
    // A slide shown as its PowerPoint picture sends only what is drawn over that picture.
    objects: sharedObjects(slideContent(s).objects),
    ...(s.backgroundMediaId ? { backgroundMediaId: s.backgroundMediaId } : {}),
    ...(s.clearBackground ? { clearBackground: true } : {}),
    ...(s.prerender ? { prerender: s.prerender } : {}),
    ...(s.imported ? { imported: { fileId: 'shared', page: 0, imageMediaId: s.imported.imageMediaId } } : {}),
    ...(ref
      ? {
          pptx: {
            fileId: 'shared',
            index: 0,
            class: 'picture',
            version: 1,
            refMediaId: ref,
            show: 'picture',
          },
        }
      : {}),
    ...(notes && s.notes ? { notes: s.notes } : {}),
  };
}

export class Sharing {
  private views = new Map<string, View>();
  private written = new Map<string, number[]>();
  private lib: Library;
  private now: () => number;
  constructor(lib: Library, now: () => number = () => Date.now()) {
    this.lib = lib;
    this.now = now;
  }

  // ---- comments ----
  comments(deck: string): Comment[] {
    const rows = this.lib.db
      .prepare(
        `SELECT id, slide_id, reply_to, name, text, at, link_id, resolved_by FROM deck_comments
         WHERE presentation_id = ? ORDER BY at, rowid`,
      )
      .all(deck) as CommentRow[];
    return rows.map((r) => ({
      id: r.id,
      slideId: r.slide_id,
      name: r.name,
      text: r.text,
      at: r.at,
      ...(r.reply_to ? { replyTo: r.reply_to } : {}),
      ...(r.link_id ? { guest: true as const } : {}),
      ...(r.resolved_by ? { resolvedBy: r.resolved_by } : {}),
    }));
  }

  comment(
    deck: string,
    c: { slideId: string; replyTo?: string; name: string; text: string },
    link?: string,
  ): Comment[] {
    // Control characters and the marks that turn the reading direction around; joiners stay (emoji, some scripts).
    const text = c.text.replace(/[^\P{Cc}\n]|[\u202a-\u202e\u2066-\u2069]/gu, '').trim();
    if (!text) throw badRequest('Write something first', 'empty');
    if (text.length > COMMENT_MAX) throw badRequest(`A comment holds ${COMMENT_MAX} characters`, 'too_long');
    const have = this.comments(deck);
    if (have.length >= COMMENTS_PER_DECK || (link && have.filter((x) => x.guest).length >= GUEST_COMMENTS))
      throw new HttpError(409, 'comments_full', 'This deck has no room for more comments. Delete old ones.');
    // An answer sits under the first comment, on its slide, whatever the caller said.
    const parent = c.replyTo ? have.find((x) => x.id === c.replyTo && !x.replyTo) : undefined;
    if (c.replyTo && !parent) throw notFound('That comment is gone');
    if (link) this.pace(link);
    this.lib.db
      .prepare(
        `INSERT INTO deck_comments (id, presentation_id, slide_id, reply_to, name, text, at, link_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId(),
        deck,
        parent?.slideId ?? c.slideId,
        parent?.id ?? null,
        cleanName(c.name),
        text,
        new Date(this.now()).toISOString(),
        link ?? null,
      );
    return this.comments(deck);
  }

  resolve(deck: string, id: string, by: string | undefined): Comment[] {
    const r = this.lib.db
      .prepare(
        `UPDATE deck_comments SET resolved_by = ? WHERE id = ? AND presentation_id = ? AND reply_to IS NULL`,
      )
      .run(by === undefined ? null : cleanName(by), id, deck);
    if (!r.changes) throw notFound('That comment is gone');
    return this.comments(deck);
  }

  /** A comment, with its answers. */
  removeComment(deck: string, id: string): Comment[] {
    this.lib.db
      .prepare(`DELETE FROM deck_comments WHERE presentation_id = ? AND (id = ? OR reply_to = ?)`)
      .run(deck, id, id);
    return this.comments(deck);
  }

  // ---- links ----
  links(deck: string): DeckLink[] {
    this.lib.db.prepare(`DELETE FROM deck_links WHERE expires_at <= ?`).run(this.now());
    const rows = this.lib.db
      .prepare(`SELECT * FROM deck_links WHERE presentation_id = ? ORDER BY created_at, rowid`)
      .all(deck) as LinkRow[];
    return rows.map((r) => this.linkOf(r));
  }

  /** A new link. Its secret is in this answer only: the hub keeps the hash. */
  createLink(
    deck: string,
    o: { can: DeckLink['can']; notes: boolean; days: number },
  ): DeckLink & { secret: string } {
    if (this.links(deck).length >= LINKS_PER_DECK)
      throw new HttpError(409, 'links_full', `A deck has at most ${LINKS_PER_DECK} links. End one first.`);
    const id = randomBytes(9).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    const expires = this.now() + Math.min(Math.max(1, o.days), LINK_DAYS_MAX) * 86_400_000;
    const row: LinkRow = {
      id,
      presentation_id: deck,
      secret_hash: hash(secret).toString('hex'),
      can: o.can,
      notes: o.notes ? 1 : 0,
      created_at: nowIso(),
      expires_at: expires,
    };
    this.lib.db
      .prepare(
        `INSERT INTO deck_links (id, presentation_id, secret_hash, can, notes, created_at, expires_at)
         VALUES (@id, @presentation_id, @secret_hash, @can, @notes, @created_at, @expires_at)`,
      )
      .run(row);
    return { ...this.linkOf(row), secret };
  }

  /** Ends a link; with `comments`, what came by it goes too, with its answers. */
  endLink(deck: string, id: string, o: { comments?: boolean } = {}): void {
    if (o.comments)
      this.lib.db
        .prepare(
          `DELETE FROM deck_comments WHERE presentation_id = @deck AND (link_id = @id OR reply_to IN
           (SELECT id FROM deck_comments WHERE presentation_id = @deck AND link_id = @id))`,
        )
        .run({ deck, id });
    this.lib.db.prepare(`DELETE FROM deck_links WHERE id = ? AND presentation_id = ?`).run(id, deck);
    this.views.delete(id);
  }

  /** Every link of every deck (the edit PIN changed). */
  endAllLinks(): void {
    this.lib.db.prepare(`DELETE FROM deck_links`).run();
    this.views.clear();
  }

  /** The deck is deleted. */
  dropDeck(deck: string): void {
    this.lib.db.prepare(`DELETE FROM deck_comments WHERE presentation_id = ?`).run(deck);
    this.lib.db.prepare(`DELETE FROM deck_links WHERE presentation_id = ?`).run(deck);
  }

  // ---- what a link opens ----
  /** The link's deck, for its secret. Throws the same 404 for every way it can fail. */
  open(id: string, secret: string | undefined): DeckLink & { deck: string; expires: number } {
    if (!secret || secret.length > 100) throw ended();
    const r = this.lib.db.prepare(`SELECT * FROM deck_links WHERE id = ?`).get(id) as LinkRow | undefined;
    if (!r || r.expires_at <= this.now()) throw ended();
    if (!timingSafeEqual(hash(secret), Buffer.from(r.secret_hash, 'hex'))) throw ended();
    return { ...this.linkOf(r), deck: r.presentation_id, expires: r.expires_at };
  }

  view(l: DeckLink & { deck: string }): { deck: SharedDeck; json: string } {
    this.paceRead(l.id, 'view');
    return this.viewOf(l);
  }

  /** The comments on the slides a link shows: one on a hidden slide would tell what is there. */
  guestComments(l: DeckLink & { deck: string }): Comment[] {
    this.paceRead(l.id, 'comments');
    const shown = new Set(this.viewOf(l).deck.slides.map((s) => s.id));
    return this.comments(l.deck).filter((c) => shown.has(c.slideId));
  }

  guestComment(
    l: DeckLink & { deck: string },
    c: { slideId: string; replyTo?: string; name: string; text: string },
  ): Comment[] {
    const seen = this.guestComments(l);
    if (!this.viewOf(l).deck.slides.some((s) => s.id === c.slideId)) throw notFound('That slide is gone');
    if (c.replyTo && !seen.some((x) => x.id === c.replyTo)) throw notFound('That comment is gone');
    this.comment(l.deck, c, l.id);
    return this.guestComments(l);
  }

  /** A file of the shared copy; undefined for any other. */
  file(l: DeckLink & { deck: string }, name: string): FileRef | undefined {
    this.paceRead(l.id, 'file');
    const v = this.viewOf(l);
    return v.files.has(name) ? this.lib.getFile(name) : undefined;
  }

  private viewOf(l: DeckLink & { deck: string }): View {
    const row = this.lib.db.prepare(`SELECT rev, archived FROM presentations WHERE id = ?`).get(l.deck) as
      | { rev: number; archived: number }
      | undefined;
    if (!row || row.archived) throw ended();
    const kept = this.views.get(l.id);
    if (kept && kept.rev === row.rev && this.now() - kept.at < VIEW_MS) return kept;
    const v = this.build(l, this.lib.presentations.must(l.deck));
    this.views.delete(l.id);
    this.views.set(l.id, v);
    while (this.views.size > VIEWS_KEPT) this.views.delete(this.views.keys().next().value!);
    return v;
  }

  private build(l: DeckLink & { deck: string }, p: Presentation): View {
    const slides = dressedDeck(p)
      .sections.flatMap((s) => s.slides)
      .filter((s) => !s.hidden && !s.secondOf)
      .map((s) => sharedSlide(withoutFrames(s), l.notes));
    const json = JSON.stringify(slides);
    const files = new Map<string, FileRef | undefined>();
    for (const h of refsIn(json)) files.set(h, undefined);
    // A slide file's pages (design/29): named by its head, not by the slide.
    const pages = this.lib.db.prepare(`SELECT page FROM slide_head_pages WHERE head = ?`);
    for (const s of slides) {
      const head = s.prerender?.file?.ref;
      if (head) for (const r of pages.all(head) as { page: string }[]) files.set(r.page, undefined);
    }
    const wanted = new Set<string>(p.backgroundMediaId ? [p.backgroundMediaId] : []);
    for (const s of slides) {
      if (s.backgroundMediaId) wanted.add(s.backgroundMediaId);
      for (const id of [...drawnMediaIds(s), ...(s.prerender?.uses?.media ?? [])]) wanted.add(id);
    }
    const pictures: Record<string, string> = {};
    for (const id of wanted) {
      const m = this.lib.media.get(id);
      const f = m && stillFile(m);
      if (!f) continue;
      pictures[id] = f.hash;
      files.set(f.hash, f);
    }
    const lower = json.toLowerCase();
    const fonts = visibleFonts([
      ...this.lib.libraryFonts(),
      ...this.lib.scopedFonts(p.id),
      ...this.lib.standInFonts(),
    ]).filter((f) => f.source === 'bundled' || lower.includes(JSON.stringify(f.family.toLowerCase())));
    for (const f of fonts) files.set(f.file.hash, f.file);
    const deck: SharedDeck = {
      title: p.title,
      can: l.can,
      expiresAt: l.expiresAt,
      rev: p.rev,
      slides,
      ...(p.backgroundMediaId ? { backgroundMediaId: p.backgroundMediaId } : {}),
      pictures,
      fonts,
    };
    return { rev: p.rev, at: this.now(), deck, json: JSON.stringify(deck), files };
  }

  private linkOf(r: LinkRow): DeckLink {
    return {
      id: r.id,
      can: r.can === 'comment' ? 'comment' : 'view',
      notes: r.notes === 1,
      createdAt: r.created_at,
      expiresAt: new Date(r.expires_at).toISOString(),
      comments: (
        this.lib.db.prepare(`SELECT COUNT(*) n FROM deck_comments WHERE link_id = ?`).get(r.id) as {
          n: number;
        }
      ).n,
    };
  }

  private reads = new Map<string, { since: number; n: number }>();
  private paceRead(link: string, what: keyof typeof READS): void {
    const now = this.now();
    const key = `${what}:${link}`;
    let r = this.reads.get(key);
    if (!r || now - r.since >= 60_000) {
      if (this.reads.size > 1000) this.reads.clear();
      r = { since: now, n: 0 };
      this.reads.set(key, r);
    }
    if (++r.n > READS[what])
      throw new HttpError(429, 'too_many_requests', 'This link is asked for too often. Wait a minute.', {
        retryAfterS: Math.ceil((r.since + 60_000 - now) / 1000),
      });
  }

  private pace(link: string): void {
    const now = this.now();
    const recent = (this.written.get(link) ?? []).filter((t) => now - t < LINK_WINDOW_MS);
    if (recent.length >= LINK_COMMENTS)
      throw new HttpError(429, 'too_many_comments', 'That is many comments at once. Wait a few minutes.', {
        retryAfterS: Math.ceil((recent[0]! + LINK_WINDOW_MS - now) / 1000),
      });
    this.written.set(link, [...recent, now]);
    if (this.written.size > 1000) this.written.delete(this.written.keys().next().value!);
  }
}
