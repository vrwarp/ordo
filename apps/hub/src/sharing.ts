/**
 * Comments on a deck's slides, and links to one deck for people without a PIN (design/31 W11, ADR 0022). Both are
 * tables of their own: a comment never saves the deck, so nothing about it reaches a save, a revision or the live
 * service.
 *
 * A link shows one deck, as pictures its page draws, and nothing else of the hub: `view` returns a copy built field
 * by field, and `file` answers only for the files that copy names. What the copy leaves out on purpose: hidden
 * slides, kept second versions, the speaker's notes unless the link says so, and the imported file (it holds both).
 */
import { randomBytes } from 'node:crypto';
import {
  type DeckLook,
  dressedDeck,
  dressedSlide,
  type FixedText,
  fixedTexts,
  withoutFrames,
  drawnMediaIds,
  type FileRef,
  type Font,
  newId,
  type Presentation,
  type Slide,
  slideContent,
  slideNumber,
  type SlideObject,
  stillFile,
  visibleFonts,
} from '@ordo/domain';
import { refsIn } from './collect.ts';
import { nowIso } from './db.ts';
import { badRequest, HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';
import { isSecret, newSecret, sha256 } from './secrets.ts';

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
  /** Written by whoever reads it, signed in with their own account: they may delete it. */
  mine?: true;
  resolvedBy?: string;
};
export type DeckLink = {
  id: string;
  can: 'view' | 'comment' | 'edit';
  notes: boolean;
  createdAt: string;
  expiresAt: string;
  /** Comments that came by it, answers among them, and the answers that others gave to those: they go with them. */
  comments: number;
  answers: number;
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
  /**
   * Of an edit link: the slides whose words it changes, each with the text boxes the page offers, in the slide's order;
   * without any, the words go into a new one.
   */
  editable?: Record<string, string[]>;
  /** Of an edit link: the look (fonts and colours) of each slide whose words go into a new box, where the deck names one. */
  looks?: Record<string, DeckLook>;
  /** The slides that have a sound, by id: that there is one, and nothing of which. */
  sounds?: string[];
  /** Guest Decks is on (`settings.guests`): the page offers a copy of the deck in this browser. */
  guestDecks?: true;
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
  user_id: string | null;
};
type View = {
  rev: number;
  at: number;
  deck: SharedDeck;
  json: string;
  files: Map<string, FileRef | undefined>;
};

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

/**
 * A slide as a link, a guest or a TV shows it: listed field by field, so a new field stays private until someone adds it
 * here. `build`: with what comes and goes on it (a TV plays it; the others show the slide complete).
 */
export function sharedSlide(s: Slide, notes: boolean, build = false): Slide {
  const ref = s.pptx?.show === 'picture' ? s.pptx.refMediaId : undefined;
  return {
    id: s.id,
    // A slide shown as its PowerPoint picture sends only what is drawn over that picture.
    objects: sharedObjects(slideContent(s).objects),
    ...(s.backgroundMediaId ? { backgroundMediaId: s.backgroundMediaId } : {}),
    ...(s.clearBackground ? { clearBackground: true } : {}),
    ...(s.backgroundFromNext ? { backgroundFromNext: true as const } : {}),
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
    ...(build && s.build ? { build: s.build } : {}),
  };
}

/** A deck cleaned for somebody without a PIN: its slides, the fonts that draw them, and the files both name. */
export type CleanDeck = {
  slides: Slide[];
  json: string;
  fonts: Font[];
  files: Map<string, FileRef | undefined>;
};

export function cleanDeck(lib: Library, p: Presentation, o: { notes: boolean; build?: boolean }): CleanDeck {
  const slides = dressedDeck(p)
    .sections.flatMap((s) => s.slides)
    .filter((s) => !s.hidden && !s.secondOf)
    .map((s) => sharedSlide(withoutFrames(s), o.notes, o.build));
  const json = JSON.stringify(slides);
  const files = new Map<string, FileRef | undefined>();
  for (const h of refsIn(json)) files.set(h, undefined);
  // A slide file's pages (design/29): named by its head, not by the slide.
  const pages = lib.db.prepare(`SELECT page FROM slide_head_pages WHERE head = ?`);
  for (const s of slides) {
    const head = s.prerender?.file?.ref;
    if (head) for (const r of pages.all(head) as { page: string }[]) files.set(r.page, undefined);
  }
  const lower = json.toLowerCase();
  const fonts = visibleFonts([
    ...lib.fonts.libraryFonts(),
    ...lib.fonts.scopedFonts(p.id),
    ...lib.fonts.standInFonts(),
  ]).filter((f) => f.source === 'bundled' || lower.includes(JSON.stringify(f.family.toLowerCase())));
  for (const f of fonts) files.set(f.file.hash, f.file);
  return { slides, json, fonts, files };
}

/**
 * The text boxes of a slide whose words an edit link may change: its own, not locked, and shown whole. Undefined: nothing of
 * the slide can be, because it is drawn from a file of its own.
 */
function guestTexts(s: Slide): SlideObject[] | undefined {
  if (s.prerender?.file) return undefined;
  return slideContent(s).objects.filter(
    (o) => o.type === 'text' && !o.locked && o.lock !== 'all' && !o.paras?.some((x) => x?.hidden),
  );
}
/** The look slide `s` is in: the one chosen for the whole deck, else that of the slide's own theme. */
function namedLook(p: Presentation, s: Slide): DeckLook | undefined {
  if (p.meta.look) return p.meta.look;
  const theme = s.theme ?? p.meta.layouts?.find((x) => x.id === s.layout)?.theme;
  return p.meta.themes?.find((t) => t.id === theme)?.look;
}
const changedMeanwhile = () =>
  new HttpError(409, 'changed', 'Someone changed this slide in the meantime. Look at it and try again.');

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
  /** `reader`: the person who asks, on a hub with accounts. */
  comments(deck: string, reader?: string): Comment[] {
    const rows = this.lib.db
      .prepare(
        `SELECT c.id, slide_id, reply_to, name, text, at, link_id, resolved_by, a.user_id FROM deck_comments c
         LEFT JOIN comment_authors a ON a.comment_id = c.id WHERE presentation_id = ? ORDER BY at, c.rowid`,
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
      ...(reader && r.user_id === reader ? { mine: true as const } : {}),
      ...(r.resolved_by ? { resolvedBy: r.resolved_by } : {}),
    }));
  }

  comment(
    deck: string,
    c: { slideId: string; replyTo?: string; name: string; text: string },
    link?: string,
    author?: string,
  ): Comment[] {
    // Control characters and the marks that turn the reading direction around; joiners stay (emoji, some scripts).
    const text = c.text.replace(/[^\P{Cc}\n]|[\u202a-\u202e\u2066-\u2069]/gu, '').trim();
    if (!text) throw badRequest('Write something first.', 'empty');
    if (text.length > COMMENT_MAX)
      throw badRequest(`A comment can be at most ${COMMENT_MAX} characters.`, 'too_long');
    const have = this.comments(deck);
    if (have.length >= COMMENTS_PER_DECK || (link && have.filter((x) => x.guest).length >= GUEST_COMMENTS))
      throw new HttpError(409, 'comments_full', 'This deck has no room for more comments. Delete old ones.');
    // An answer sits under the first comment, on its slide, whatever the caller said.
    const parent = c.replyTo ? have.find((x) => x.id === c.replyTo && !x.replyTo) : undefined;
    if (c.replyTo && !parent) throw notFound('That comment is gone');
    if (link) this.pace(link);
    const id = newId();
    this.lib.db.transaction(() => {
      this.lib.db
        .prepare(
          `INSERT INTO deck_comments (id, presentation_id, slide_id, reply_to, name, text, at, link_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          deck,
          parent?.slideId ?? c.slideId,
          parent?.id ?? null,
          cleanName(c.name),
          text,
          new Date(this.now()).toISOString(),
          link ?? null,
        );
      if (author)
        this.lib.db
          .prepare(`INSERT INTO comment_authors (comment_id, user_id) VALUES (?, ?)`)
          .run(id, author);
    })();
    return this.comments(deck, author);
  }

  /** Did this person write this comment? */
  wrote(deck: string, id: string, person: string | undefined): boolean {
    return (
      person !== undefined &&
      !!this.lib.db
        .prepare(
          `SELECT 1 FROM comment_authors a JOIN deck_comments c ON c.id = a.comment_id
           WHERE c.id = ? AND c.presentation_id = ? AND a.user_id = ?`,
        )
        .get(id, deck, person)
    );
  }

  resolve(deck: string, id: string, by: string | undefined, reader?: string): Comment[] {
    const r = this.lib.db
      .prepare(
        `UPDATE deck_comments SET resolved_by = ? WHERE id = ? AND presentation_id = ? AND reply_to IS NULL`,
      )
      .run(by === undefined ? null : cleanName(by), id, deck);
    if (!r.changes) throw notFound('That comment is gone');
    return this.comments(deck, reader);
  }

  /** A comment, with its answers. */
  removeComment(deck: string, id: string, reader?: string): Comment[] {
    this.lib.db
      .prepare(`DELETE FROM deck_comments WHERE presentation_id = ? AND (id = ? OR reply_to = ?)`)
      .run(deck, id, id);
    this.sweep('comment');
    return this.comments(deck, reader);
  }

  /** The records of who wrote or made what is gone. */
  private sweep(what: 'comment' | 'link'): void {
    const [table, of] =
      what === 'comment' ? ['comment_authors', 'deck_comments'] : ['link_makers', 'deck_links'];
    this.lib.db.prepare(`DELETE FROM ${table} WHERE ${what}_id NOT IN (SELECT id FROM ${of})`).run();
  }

  // ---- links ----
  links(deck: string): DeckLink[] {
    this.lib.db.prepare(`DELETE FROM deck_links WHERE expires_at <= ?`).run(this.now());
    const rows = this.lib.db
      .prepare(`SELECT * FROM deck_links WHERE presentation_id = ? ORDER BY created_at, rowid`)
      .all(deck) as LinkRow[];
    this.sweep('link');
    return rows.filter((r) => this.stands(r)).map((r) => this.linkOf(r));
  }

  /**
   * A link stands only as long as whoever made it could make it now (design/34 §6): it ends for good when they lose the
   * deck or their account, asked at each use, so no way of losing either is forgotten. One made with a PIN was made by
   * Booth.
   */
  private stands(r: LinkRow): boolean {
    const { access } = this.lib;
    if (!access?.on) return true;
    const maker = this.lib.db.prepare(`SELECT user_id FROM link_makers WHERE link_id = ?`).get(r.id) as
      | { user_id: string }
      | undefined;
    const v = maker ? access.person(maker.user_id) : ({ kind: 'pin' } as const);
    if (v && access.may(v, 'presentation', r.presentation_id, 'share')) return true;
    // In the trash it opens nothing, and works again when the deck is restored.
    if (this.lib.db.prepare(`SELECT 1 FROM trash_items WHERE id = ?`).get(r.presentation_id)) return false;
    this.endLink(r.presentation_id, r.id);
    return false;
  }

  /** A new link. Its secret is in this answer only: the hub keeps the hash. */
  createLink(
    deck: string,
    o: { can: DeckLink['can']; notes: boolean; days: number },
    maker?: string,
  ): DeckLink & { secret: string } {
    if (this.links(deck).length >= LINKS_PER_DECK)
      throw new HttpError(409, 'links_full', `A deck has at most ${LINKS_PER_DECK} links. End one first.`);
    const id = randomBytes(9).toString('base64url');
    const secret = newSecret();
    const expires = this.now() + Math.min(Math.max(1, o.days), LINK_DAYS_MAX) * 86_400_000;
    const row: LinkRow = {
      id,
      presentation_id: deck,
      secret_hash: sha256(secret),
      can: o.can,
      notes: o.notes ? 1 : 0,
      created_at: nowIso(),
      expires_at: expires,
    };
    this.lib.db.transaction(() => {
      this.lib.db
        .prepare(
          `INSERT INTO deck_links (id, presentation_id, secret_hash, can, notes, created_at, expires_at)
         VALUES (@id, @presentation_id, @secret_hash, @can, @notes, @created_at, @expires_at)`,
        )
        .run(row);
      if (maker)
        this.lib.db.prepare(`INSERT INTO link_makers (link_id, user_id) VALUES (?, ?)`).run(id, maker);
    })();
    return { ...this.linkOf(row), secret };
  }

  /** Ends a link; with `comments`, what came by it goes too, with its answers. False: there was none. */
  endLink(deck: string, id: string, o: { comments?: boolean } = {}): boolean {
    if (o.comments)
      this.lib.db
        .prepare(
          `DELETE FROM deck_comments WHERE presentation_id = @deck AND (link_id = @id OR reply_to IN
           (SELECT id FROM deck_comments WHERE presentation_id = @deck AND link_id = @id))`,
        )
        .run({ deck, id });
    const { changes } = this.lib.db
      .prepare(`DELETE FROM deck_links WHERE id = ? AND presentation_id = ?`)
      .run(id, deck);
    if (o.comments) this.sweep('comment');
    this.sweep('link');
    this.views.delete(id);
    return changes > 0;
  }

  /**
   * The edit PIN changed: the links it opened end. With accounts, a person's own do not: they follow the person
   * (`stands`).
   */
  endAllLinks(): void {
    this.lib.db
      .prepare(
        `DELETE FROM deck_links${this.lib.access.on ? ' WHERE id NOT IN (SELECT link_id FROM link_makers)' : ''}`,
      )
      .run();
    this.sweep('link');
    this.views.clear();
  }

  /** Every link a person made: they are suspended or removed, or signed out everywhere. */
  endLinksOf(person: string): void {
    this.lib.db
      .prepare(`DELETE FROM deck_links WHERE id IN (SELECT link_id FROM link_makers WHERE user_id = ?)`)
      .run(person);
    this.sweep('link');
  }

  /** The deck is deleted. */
  dropDeck(deck: string): void {
    this.lib.db.prepare(`DELETE FROM deck_comments WHERE presentation_id = ?`).run(deck);
    this.lib.db.prepare(`DELETE FROM deck_links WHERE presentation_id = ?`).run(deck);
    this.sweep('comment');
    this.sweep('link');
  }

  // ---- what a link opens ----
  /** The link's deck, for its secret. Throws the same 404 for every way it can fail. */
  open(id: string, secret: string | undefined): DeckLink & { deck: string; expires: number } {
    if (!secret || secret.length > 100) throw ended();
    const r = this.lib.db.prepare(`SELECT * FROM deck_links WHERE id = ?`).get(id) as LinkRow | undefined;
    if (!r || r.expires_at <= this.now()) throw ended();
    if (!isSecret(secret, Buffer.from(r.secret_hash, 'hex'))) throw ended();
    if (!this.stands(r)) throw ended();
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
    return v.files.has(name) ? this.lib.files.getFile(name) : undefined;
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

  /** Whether a slide's own sound is heard when its deck is presented. */
  private sounds({ audio }: Slide): boolean {
    if (!audio || audio.muted) return false;
    const m = this.lib.media.get(audio.mediaId);
    return !!m && m.state !== 'failed';
  }

  private build(l: DeckLink & { deck: string }, p: Presentation): View {
    const { slides, fonts, files } = cleanDeck(this.lib, p, { notes: l.notes });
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
    const editable: Record<string, string[]> = {};
    const looks: Record<string, DeckLook> = {};
    if (l.can === 'edit')
      for (const s of p.sections.flatMap((x) => x.slides)) {
        const boxes = !s.hidden && !s.secondOf && guestTexts(s);
        if (!boxes) continue;
        // A date, a footer or a number is the page's, not what the slide says.
        const ids = boxes.flatMap((o) => (/^(dt|ftr|hdr|sldNum)\b/.test(o.origin?.ph ?? '') ? [] : [o.id]));
        editable[s.id] = ids;
        const look = !ids.length && namedLook(p, s);
        if (look) looks[s.id] = look;
      }
    const shown = new Set(slides.map((s) => s.id));
    const sounds = p.sections
      .flatMap((x) => x.slides)
      .filter((s) => shown.has(s.id) && this.sounds(s))
      .map((s) => s.id);
    const deck: SharedDeck = {
      title: p.title,
      can: l.can,
      expiresAt: l.expiresAt,
      rev: p.rev,
      slides,
      ...(p.backgroundMediaId ? { backgroundMediaId: p.backgroundMediaId } : {}),
      pictures,
      fonts,
      ...(l.can === 'edit' ? { editable, looks } : {}),
      ...(sounds.length ? { sounds } : {}),
      ...(this.lib.getSettings().guests?.enabled ? { guestDecks: true as const } : {}),
    };
    return { rev: p.rev, at: this.now(), deck, json: JSON.stringify(deck), files };
  }

  /**
   * An edit link changes the words of one slide it shows, and nothing else: of `objects`, the slide as its page was given
   * it, only the words of the text boxes that `editable` allows count, and one new text box. What the page was not given
   * (hidden words, where an object came from, what the layout draws) stays as it is, and nothing a guest sends can name a
   * picture or a file, which the link would then open. `rev`: the deck the page was shown; words somebody else changed
   * since are not typed over. Signed `Guest (<name>)`.
   */
  guestSaveSlide(
    l: DeckLink & { deck: string },
    slideId: string,
    patch: { objects?: SlideObject[]; notes?: string; rev?: number },
    guestName: string,
    plan: (p: Presentation) => Presentation = (p) => p,
  ): { deck: SharedDeck; json: string } {
    if (l.can !== 'edit') throw new HttpError(403, 'not_editable', 'This link does not allow editing.');
    this.pace(l.id);
    const p = this.lib.presentations.get(l.deck);
    if (!p || p.archived) throw ended();
    const slideOf = (d: Presentation) =>
      d.sections.flatMap((s) => s.slides).find((s) => s.id === slideId && !s.hidden && !s.secondOf);
    const now = slideOf(p);
    if (!now) throw notFound('That slide is gone.');
    const base = patch.rev === undefined || patch.rev === p.rev ? p : this.versionOf(l.deck, patch.rev);
    const was = base && slideOf(base);
    if (!base || !was) throw changedMeanwhile();
    const place = slideNumber(base, slideId);
    const shown = new Map(dressedSlide(base, was).objects.map((o) => [o.id, o]));
    const may = new Set(guestTexts(was)?.map((o) => o.id));
    const fixed = () =>
      new HttpError(400, 'words_only', 'This part of the slide cannot be changed through a link.');

    const texts: FixedText[] = [];
    const added: SlideObject[] = [];
    for (const o of patch.objects ?? []) {
      const before = shown.get(o.id);
      if (!before) {
        if (o.type !== 'text' || added.length || !guestTexts(was)) throw fixed();
        const { id, type, text, box, opacity, style } = o;
        added.push({ id, type, text, box, opacity, style } as SlideObject);
      } else if (o.type === 'text' && before.type === 'text') {
        // As the page has it: hidden words are made unreadable there.
        const [had] = sharedObjects([before]) as [typeof before];
        if (o.text === had.text) continue;
        if (!may.has(o.id)) throw fixed();
        if (!now.objects.some((x) => x.id === o.id)) throw changedMeanwhile();
        texts.push({ slideId, objectId: o.id, text: o.text, place });
      }
    }
    if (added.length && (drawnMediaIds({ objects: added }).length || refsIn(JSON.stringify(added)).size))
      throw fixed();
    if (added.some((o) => p.sections.some((s) => s.slides.some((x) => x.objects.some((y) => y.id === o.id)))))
      throw changedMeanwhile();
    const words = fixedTexts(p, texts, base);
    if (words.clashes.length) throw changedMeanwhile();
    // The page always sends the notes: only those the guest typed in count.
    const notes = l.notes && patch.notes !== undefined && patch.notes !== (was.notes ?? '');
    if (notes && (now.notes ?? '') !== (was.notes ?? '')) throw changedMeanwhile();
    if (!words.sections && !added.length && !notes) return this.viewOf(l);
    const next: Presentation = {
      ...p,
      sections: (words.sections ?? p.sections).map((sec) => ({
        ...sec,
        slides: sec.slides.map((sl) =>
          sl.id !== slideId
            ? sl
            : {
                ...sl,
                ...(added.length ? { objects: [...sl.objects, ...added] } : {}),
                ...(notes ? { notes: patch.notes } : {}),
              },
        ),
      })),
    };
    const saved = this.lib.savePresentation(plan(next), {
      expectedRev: p.rev,
      by: `Guest (${cleanName(guestName)})`,
    });
    this.lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    this.views.delete(l.id);
    return this.viewOf(l);
  }

  private versionOf(deck: string, rev: number): Presentation | undefined {
    try {
      return this.lib.revision(deck, rev);
    } catch {
      return undefined;
    }
  }

  private linkOf(r: LinkRow): DeckLink {
    return {
      id: r.id,
      can: r.can === 'edit' ? 'edit' : r.can === 'comment' ? 'comment' : 'view',
      notes: r.notes === 1,
      createdAt: r.created_at,
      expiresAt: new Date(r.expires_at).toISOString(),
      comments: (
        this.lib.db.prepare(`SELECT COUNT(*) n FROM deck_comments WHERE link_id = ?`).get(r.id) as {
          n: number;
        }
      ).n,
      answers: (
        this.lib.db
          .prepare(
            `SELECT COUNT(*) n FROM deck_comments a JOIN deck_comments c ON c.id = a.reply_to
             WHERE c.link_id = @id AND a.link_id IS NOT @id`,
          )
          .get({ id: r.id }) as { n: number }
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
      throw new HttpError(429, 'too_many_requests', 'Too many requests for this link. Wait a minute.', {
        retryAfterS: Math.ceil((r.since + 60_000 - now) / 1000),
      });
  }

  private pace(link: string): void {
    const now = this.now();
    const recent = (this.written.get(link) ?? []).filter((t) => now - t < LINK_WINDOW_MS);
    if (recent.length >= LINK_COMMENTS)
      throw new HttpError(429, 'too_many_comments', 'Too many comments at once. Wait a few minutes.', {
        retryAfterS: Math.ceil((recent[0]! + LINK_WINDOW_MS - now) / 1000),
      });
    this.written.set(link, [...recent, now]);
    if (this.written.size > 1000) this.written.delete(this.written.keys().next().value!);
  }
}
