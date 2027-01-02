/**
 * Decks for an assistant (design/52 §5.2): finding, reading, writing and looking at them. Everything is asked as the person it works for
 * may ask it, and only what nobody else relies on is changed: a deck of their own, shared with nobody (so in no plan either). Of any other it
 * makes a copy, which is theirs and private.
 */
import {
  isTemplate,
  newId,
  passageMade,
  passageRef,
  Presentation,
  readTypedRef,
  type Slide,
  type TextRun,
  type VerseMark,
  WEB_PROTESTANT,
  withOrigin,
} from '@ordo/domain';
import { z } from 'zod';
import type { Viewer } from '../../access.ts';
import { Bible } from '../../bible.ts';
import { writeTx } from '../../db.ts';
import { checkNames, openNew } from '../../enforce.ts';
import { HttpError } from '../../errors.ts';
import { API_PREFIX, ASSISTANT_ROUTES } from '@ordo/protocol';
import { appOrigin, appPage } from '../../google.ts';
import { planHub } from '../../pptx/shared.ts';
import { planOnSave } from '../../prerenderplan.ts';
import { makerScope } from '../../reqctx.ts';
import { savedByOf } from '../../revisions.ts';
import type { LibraryApiCtx } from '../../routeKit.ts';
import { validate } from '../../validate.ts';
import { Ask } from '../answers.ts';
import { forAssistant } from '../scripture.ts';
import type { Grant } from '../store.ts';
import {
  BackgroundIn,
  backgroundSaid,
  ElementIn,
  isBack,
  made,
  PatchIn,
  patched,
  said,
  TransitionIn,
  transitionOf,
  type Verses,
  withBackground,
  withEnter,
  Wrong,
} from './format.ts';
import { Painter, type Preview } from './painter.ts';
import { PictureLinks } from './pictures.ts';
import { findingWords } from './preview-job.ts';

/** Pictures in one answer: more slides are looked at in turns. */
const PICTURES = 6;
const SLIDES_MAX = 200;

const SlideId = z.string().min(1).max(200);
/** A slide that is there, by its id or its number as the deck stands at that change. */
const WhichSlide = z.union([z.number().int().min(1), SlideId]);
const Where = WhichSlide.describe('a slide, or "start" or "end"');
const More = {
  notes: z.string().max(20_000).optional().describe('speaker notes'),
  transition: TransitionIn.optional(),
  seconds: z
    .number()
    .min(0)
    .max(3600)
    .optional()
    .describe('goes on by itself after so long, for slides that loop; 0: it waits'),
};
export const ChangeIn = z.discriminatedUnion('do', [
  z
    .object({
      do: z.literal('add'),
      id: SlideId.optional(),
      after: Where.optional(),
      background: BackgroundIn.optional(),
      elements: z.array(ElementIn).max(120),
      ...More,
    })
    .strict()
    .describe('a new slide; elements lie in order, the first at the bottom'),
  z
    .object({
      do: z.literal('change'),
      slide: WhichSlide,
      clear: z.boolean().optional().describe('takes everything off it first'),
      background: BackgroundIn.optional(),
      set: z.array(PatchIn).max(120).optional().describe('what becomes different, by id'),
      add: z.array(ElementIn).max(120).optional(),
      remove: z.array(SlideId).max(200).optional(),
      order: z.array(SlideId).max(200).optional().describe('ids from bottom to top; others stay below'),
      hidden: z.boolean().optional(),
      ...More,
    })
    .strict(),
  z
    .object({
      do: z.literal('duplicate'),
      slide: WhichSlide,
      id: SlideId.optional(),
      after: Where.optional(),
    })
    .strict(),
  z.object({ do: z.literal('move'), slide: WhichSlide, after: Where }).strict(),
  z.object({ do: z.literal('remove'), slide: WhichSlide }).strict(),
]);
export type ChangeIn = z.infer<typeof ChangeIn>;
/** Checked here and not by the schema of the tool, so that what is wrong can be said in a line that helps. */
export function readChanges(sent: readonly unknown[]): ChangeIn[] {
  return sent.map((c, i) => {
    const r = ChangeIn.safeParse(c);
    if (r.success) return r.data;
    const said = r.error.issues.slice(0, 5).map((x) => {
      const at = x.path.reduce((v: unknown, k) => (v as Record<PropertyKey, unknown> | undefined)?.[k], c);
      const path = x.path
        .map((k) => (typeof k === 'number' ? `[${k}]` : `.${String(k)}`))
        .join('')
        .replace(/^\./, '');
      const got =
        at === undefined || typeof at === 'object' ? '' : ` (it is ${JSON.stringify(at).slice(0, 60)})`;
      return `${path || 'it'}: ${x.message}${got}`;
    });
    throw new Ask(`Nothing was changed. Change ${i + 1} (${(c as { do?: string }).do}): ${said.join('; ')}.`);
  });
}
export type Said = { text: string; pictures?: { caption: string; jpeg: Buffer }[] };

const slidesOf = (p: Presentation): Slide[] => p.sections.flatMap((s) => s.slides);

export class Workshop {
  readonly painter: Painter;
  private ctx: LibraryApiCtx;
  private bible: Bible;
  readonly pictures: PictureLinks;
  constructor(ctx: LibraryApiCtx, still: (grant: string) => boolean) {
    this.ctx = ctx;
    this.pictures = new PictureLinks(ctx, still);
    this.bible = new Bible(ctx.lib);
    this.painter = new Painter(ctx);
  }

  /** What the person may see and do, as for a request of their own (`viewerOf`). */
  private viewer(id: string): Viewer {
    const { db } = this.ctx.lib;
    const u = db.prepare(`SELECT decks, booth, admin FROM users WHERE id = ?`).get(id) as {
      decks: number;
      booth: string;
      admin: number;
    };
    const teams = db
      .prepare(
        `SELECT m.team_id AS id, r.manager AS manager FROM team_members m
           LEFT JOIN team_roles r ON r.team_id = m.team_id AND r.user_id = m.user_id WHERE m.user_id = ?`,
      )
      .all(id) as { id: string; manager: number | null }[];
    return {
      kind: 'person',
      id,
      decks: !!u.decks || !!u.admin,
      booth: u.booth as 'none' | 'view' | 'prepare' | 'run',
      admin: !!u.admin,
      teams: teams.map((t) => t.id),
      manages: teams.filter((t) => t.manager).map((t) => t.id),
    };
  }

  private deck(g: Grant, id: string): Presentation {
    const { lib } = this.ctx;
    const p = lib.presentations.get(id);
    if (
      !p ||
      p.kind !== 'slides' ||
      p.archived ||
      !lib.access.may(this.viewer(g.person.id), 'presentation', id, 'view')
    )
      throw new Ask(`There is no deck "${id}". ordo_find_decks gives the ids.`);
    return p;
  }

  /** Why this deck is not changed from here; undefined: it is. */
  private relied(g: Grant, p: Presentation): string | undefined {
    const { lib } = this.ctx;
    const own = lib.access.grants('presentation', p.id);
    if (own?.owner !== g.person.id) return 'it is not theirs';
    if (own.booth || own.everyone || Object.keys({ ...own.users, ...own.teams }).length)
      return 'it is shared with others';
    if (isTemplate(p)) return 'it is a template';
    if (
      lib.db
        .prepare(`SELECT 1 FROM deck_links WHERE presentation_id = ? AND expires_at > ?`)
        .get(p.id, Date.now())
    )
      return 'others have a link to it';
    return undefined;
  }

  private url(p: Presentation, host: string): string {
    return `${appPage(this.ctx.cfg, 'decks', host)}#/edit/${encodeURIComponent(p.id)}`;
  }

  // ---------------- finding ----------------
  find(g: Grant, q: { query?: string; what?: 'decks' | 'templates' | 'pictures' | 'fonts' }): string {
    const { lib } = this.ctx;
    const v = this.viewer(g.person.id);
    const words = (q.query ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    if (q.what === 'fonts') return `Fonts that can be drawn here: ${this.families().join(', ')}.`;
    if (q.what === 'pictures') {
      const all = lib.media
        .list()
        .filter(
          (m) =>
            m.state === 'ready' &&
            m.kind !== 'audio' &&
            words.every((w) => `${m.name} ${m.tags.join(' ')}`.toLowerCase().includes(w)) &&
            lib.access.may(v, 'media', m.id, 'view'),
        )
        .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
      const rows = all
        .slice(0, 40)
        .map(
          (m) =>
            `- "${m.name}" | id ${m.id} | ${m.kind}${m.width ? ` ${m.width}x${m.height}` : ''}${m.tags.length ? ` | ${m.tags.join(', ')}` : ''}`,
        );
      return [`${all.length} pictures and clips${all.length > 40 ? ', the first 40' : ''}:`, ...rows].join(
        '\n',
      );
    }
    const like = (w: string) => `%${w.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const ids = lib.db
      .prepare(
        `SELECT id FROM presentations WHERE kind = 'slides' AND archived = 0
         ${words.map(() => `AND (title LIKE ? ESCAPE '\\' OR json LIKE ? ESCAPE '\\')`).join(' ')} ORDER BY updated_at DESC LIMIT 400`,
      )
      .all(...words.flatMap((w) => [like(w), like(w)])) as { id: string }[];
    const rows = ids
      .filter(({ id }) => lib.access.may(v, 'presentation', id, 'view'))
      .flatMap(({ id }) => lib.presentations.get(id) ?? [])
      .filter((p) => isTemplate(p) === (q.what === 'templates'))
      .slice(0, 20)
      .map((p) => {
        const why = this.relied(g, p);
        return `- "${p.title}" | id ${p.id} | ${slidesOf(p).length} slides | changed ${p.updatedAt?.slice(0, 10) ?? '?'} | ${why ? `to read and copy: ${why}` : 'can be changed'}`;
      });
    return rows.length
      ? rows.join('\n')
      : `No ${q.what ?? 'decks'} found${words.length ? ` for "${q.query}"` : ''}.`;
  }

  // ---------------- reading ----------------
  private pick(p: Presentation, which: readonly (string | number)[]): { s: Slide; n: number }[] {
    const all = slidesOf(p);
    return which.map((w) => {
      const n = typeof w === 'number' ? w - 1 : all.findIndex((s) => s.id === w);
      const s = all[n];
      if (!s) throw new Ask(`"${p.title}" has no slide ${w}. It has ${all.length}, numbered from 1.`);
      return { s, n: n + 1 };
    });
  }

  read(g: Grant, q: { deck: string; slides?: (string | number)[] }, host: string): string {
    const raw = this.deck(g, q.deck);
    // The words of a licensed Bible are the WEB-P's from here on: for reading only.
    const p = forAssistant(raw);
    const why = this.relied(g, raw);
    const head = `"${p.title}" | deck ${p.id} | rev ${p.rev} | ${slidesOf(p).length} slides | ${why ? `to read and copy: ${why}` : 'can be changed'} | ${this.url(p, host)}`;
    const notes = new Map(slidesOf(raw).map((s) => [s.id, s.notes]));
    const art = (s: Slide) => p.meta.layouts?.find((l) => l.id === s.layout)?.name;
    if (!q.slides?.length) {
      const look = p.meta.look;
      return [
        head,
        ...(look ? [`Look: titles ${look.titleFont}, words ${look.bodyFont}`] : []),
        ...slidesOf(p).map((s, i) => {
          const text = s.objects.flatMap((o) =>
            o.type === 'text' && o.text.trim() ? [o.text.replace(/\s+/g, ' ').trim()] : [],
          );
          const rest = s.objects.filter((o) => o.type !== 'text' && !isBack(o)).length;
          return `${i + 1}. ${s.id}${s.hidden ? ' (hidden)' : ''}${art(s) ? ` [${art(s)}]` : ''}: ${text.join(' / ').slice(0, 160) || 'no words'}${rest ? ` + ${rest} other ${rest === 1 ? 'thing' : 'things'}` : ''}${notes.get(s.id) ? ' + notes' : ''}`;
        }),
      ].join('\n');
    }
    const shown = this.pick(p, q.slides.slice(0, 20)).map(({ s, n }) =>
      [
        `## Slide ${n} | ${s.id}${art(s) ? ` | layout "${art(s)}", which draws things of its own under this` : ''}`,
        `background: ${JSON.stringify(backgroundSaid(s, p))}`,
        ...s.objects.filter((o) => !isBack(o)).map((o) => JSON.stringify(said(o))),
        ...(s.build?.length
          ? [
              `comes in ${s.build.length} ${s.build.length === 1 ? 'step' : 'steps'}: ${s.build.map((b) => `${b.target?.objectId ?? 'a click'} ${b.effect} on ${b.start}`).join('; ')}`,
            ]
          : []),
        ...(notes.get(s.id) ? [`notes: ${notes.get(s.id)}`] : []),
      ].join('\n'),
    );
    return [head, ...shown].join('\n\n');
  }

  // ---------------- pictures ----------------
  addPictures(g: Grant, host: string): Said {
    const key = this.pictures.make(g);
    const { cfg } = this.ctx;
    return {
      text: [
        `For the person: ${appPage(cfg, 'decks', host)}#/picture/${key}`,
        `To send a file yourself: curl -T photo.jpg "${appOrigin(cfg, 'decks', host)}${API_PREFIX}${ASSISTANT_ROUTES.pictures}/${key}?name=photo.jpg" (PNG, JPEG, WebP or GIF, up to 25 MB). The answer has the id.`,
        'Both are good for 15 minutes. Once the person says that the pictures are in, ordo_find_decks what:"pictures" lists them, the newest first.',
      ].join('\n'),
    };
  }

  // ---------------- looking ----------------
  async see(g: Grant, q: { deck: string; slides: (string | number)[] }): Promise<Said> {
    const p = this.deck(g, q.deck);
    return this.look(p, this.pick(p, q.slides.slice(0, PICTURES)));
  }
  private async look(p: Presentation, which: { s: Slide; n: number }[]): Promise<Said> {
    const got: Preview[] = await this.painter.draw(
      p,
      which.map((x) => x.s),
    );
    const lines = got.flatMap((r, i) => {
      const at = `Slide ${which[i]!.n} (${which[i]!.s.id})`;
      return r.findings.length
        ? [`${at}:`, ...r.findings.slice(0, 12).map((f) => `- ${findingWords(f)}`)]
        : [`${at}: nothing found by measuring.`];
    });
    this.ctx.log.info({ slides: got.length, ms: got.map((r) => r.ms) }, 'an assistant looked at slides');
    return {
      text: lines.join('\n'),
      pictures: got.map((r, i) => ({ caption: `Slide ${which[i]!.n}`, jpeg: r.jpeg })),
    };
  }

  // ---------------- writing ----------------
  /** The families that can be drawn here. One that is not would be replaced without a word on every screen. */
  private families(): string[] {
    return [...new Set(['Inter', ...this.ctx.lib.fonts.drawnFonts().map((f) => f.family)])].sort();
  }
  private fontsThere(v: unknown): void {
    const have = new Map(this.families().map((f) => [f.toLowerCase(), f]));
    const look = (x: unknown): void => {
      if (Array.isArray(x)) {
        for (const y of x) look(y);
        return;
      }
      if (!x || typeof x !== 'object') return;
      for (const [k, y] of Object.entries(x))
        if (k === 'font' && typeof y === 'string' && !have.has(y.toLowerCase()))
          throw new Ask(
            `Nothing was changed: there is no font "${y}" here. There are: ${[...have.values()].join(', ')}.`,
          );
        else look(y);
    };
    look(v);
  }

  private verses: Verses = async (typed, translation, o) => {
    const ref = readTypedRef(typed);
    if (!ref) throw new Wrong(`"${typed}" is not a passage ordo can read. Write it like "John 3:16-18".`);
    const id = /^web-?p?$/i.test(translation)
      ? WEB_PROTESTANT
      : translation.toUpperCase().replace('NIRV', 'NIrV');
    let got: Awaited<ReturnType<Bible['passage']>>;
    try {
      got = await this.bible.passage(id, ref.parts);
    } catch (e) {
      if (e instanceof HttpError) throw new Wrong(`${e.message} The WEB-P always works.`);
      throw e;
    }
    let text = '';
    const many = got.verses.length > 1 && o.numbers !== false;
    const runs: TextRun[] = [];
    const marks = got.verses.map((v, i): VerseMark => {
      if (i) text += v.text.includes('\n') || got.verses[i - 1]!.text.includes('\n') ? '\n' : ' ';
      const at = text.length;
      const n = many ? String(v.verse) : '';
      text += `${n && `${n} `}${v.text}`;
      if (n) runs.push({ start: at, end: at + n.length, baseline: 0.3 });
      return {
        at,
        digits: n.length,
        chapter: v.chapter,
        verse: v.verse,
        ...(v.para ? { para: v.para } : {}),
      };
    });
    const end = text.length;
    const book = ref.parts[0]!.book.name;
    const label = `${passageRef(book, marks)} (${id === WEB_PROTESTANT ? 'WEB-P' : id})`;
    const line = o.reference === false ? '' : `\n${label}`;
    // Never smaller than what can be read, however small a share of the verse's own size that is.
    const scale = (o.reference_size ?? Math.max(36, o.size * 0.6)) / o.size;
    return {
      text: text + line,
      runs: [...runs, ...(line ? [{ start: end + 1, end: end + 1 + label.length, sizeScale: scale }] : [])],
      // Some air between the words and where they are from.
      paras: (text + line)
        .split('\n')
        .map((_, i, all) => (line && i === all.length - 1 ? { spaceBeforePx: 16 } : null)),
      passage: {
        id: newId(),
        translation: id,
        book,
        provider: got.provider,
        fetchedAt: new Date().toISOString(),
        made: passageMade(text),
        end,
        marks,
      },
    };
  };

  /** `p` with one change made; the slides to look at afterwards are put into `touched`. */
  private async changed(p: Presentation, sent: ChangeIn, touched: Set<string>): Promise<Presentation> {
    const all = slidesOf(p);
    const byNumber = (w: string | number): string => {
      if (typeof w === 'string') return w;
      const s = all[w - 1];
      if (!s) throw new Wrong(`There is no slide ${w}: the deck has ${all.length}.`);
      return s.id;
    };
    const c = {
      ...sent,
      ...('slide' in sent ? { slide: byNumber(sent.slide) } : {}),
      ...('after' in sent && sent.after !== undefined ? { after: byNumber(sent.after) } : {}),
    } as ChangeIn & { slide: string; after?: string };
    const need = (id: string) => {
      const s = all.find((x) => x.id === id);
      if (!s) throw new Wrong(`There is no slide "${id}" in this deck.`);
      return s;
    };
    const put = (base: Presentation, s: Slide, after: string | undefined): Presentation => {
      const sections = base.sections.length
        ? base.sections
        : [{ id: newId(), label: 'Slides', short: '', slides: [] }];
      if (after === 'start')
        return { ...base, sections: sections.map((x, i) => (i ? x : { ...x, slides: [s, ...x.slides] })) };
      const last = sections.length - 1;
      if (!after || after === 'end')
        return {
          ...base,
          sections: sections.map((x, i) => (i === last ? { ...x, slides: [...x.slides, s] } : x)),
        };
      if (!sections.some((x) => x.slides.some((y) => y.id === after)))
        throw new Wrong(`There is no slide "${after}" to put it after.`);
      return {
        ...base,
        sections: sections.map((x) => ({
          ...x,
          slides: x.slides.flatMap((y) => (y.id === after ? [y, s] : [y])),
        })),
      };
    };
    const without = (id: string): Presentation => ({
      ...p,
      sections: p.sections.map((x) => ({ ...x, slides: x.slides.filter((s) => s.id !== id) })),
    });
    const free = (id: string | undefined) => {
      if (id && all.some((s) => s.id === id)) throw new Wrong(`There is a slide "${id}" already.`);
      return id ?? newId();
    };
    switch (c.do) {
      case 'remove':
        need(c.slide);
        return without(c.slide);
      case 'move':
        if (c.after === c.slide) return p;
        return put(without(c.slide), need(c.slide), c.after);
      case 'duplicate': {
        const { secondOf: _s, ...s } = structuredClone(need(c.slide));
        const id = free(c.id);
        touched.add(id);
        return put(p, { ...s, id }, c.after ?? c.slide);
      }
      case 'add': {
        const id = free(c.id);
        touched.add(id);
        const s = await this.dressed(
          { id, objects: [] },
          { ...c, background: c.background ?? '#000000' },
          c.elements,
        );
        return put(p, s, c.after);
      }
      case 'change': {
        touched.add(c.slide);
        const s = await this.dressed(need(c.slide), c, c.add ?? [], c);
        return {
          ...p,
          sections: p.sections.map((x) => ({ ...x, slides: x.slides.map((y) => (y.id === s.id ? s : y)) })),
        };
      }
    }
  }

  private async dressed(
    was: Slide,
    c: Pick<Extract<ChangeIn, { do: 'add' }>, 'background' | 'notes' | 'transition' | 'seconds'>,
    add: readonly ElementIn[],
    edit: Partial<
      Pick<Extract<ChangeIn, { do: 'change' }>, 'set' | 'remove' | 'order' | 'hidden' | 'clear'>
    > = {},
  ): Promise<Slide> {
    let s: Slide = was;
    const has = new Map(s.objects.map((o) => [o.id, o]));
    const enter = new Map<string, NonNullable<ElementIn['enter']> | null>();
    if (edit.clear)
      for (const [id, o] of has)
        if (!isBack(o)) {
          has.delete(id);
          enter.set(id, null);
        }
    for (const id of edit.remove ?? []) {
      if (!has.delete(id)) throw new Wrong(`There is nothing called "${id}" on slide ${s.id}.`);
      enter.set(id, null);
    }
    for (const e of edit.set ?? []) {
      const o = has.get(e.id);
      if (!o)
        throw new Wrong(
          `There is nothing called "${e.id}" on slide ${s.id}. It has: ${[...has.keys()].slice(0, 40).join(', ')}.`,
        );
      has.set(e.id, await patched(o, e, this.verses));
      if (e.enter !== undefined) enter.set(e.id, e.enter);
    }
    for (const e of add) {
      const o = await made(e, this.verses);
      if (has.has(o.id)) throw new Wrong(`Two things on slide ${s.id} are called "${o.id}".`);
      has.set(o.id, o);
      if (e.enter) enter.set(o.id, e.enter);
    }
    let objects = [...has.values()];
    if (edit.order) {
      const top = edit.order.map((id) => {
        const o = has.get(id);
        if (!o) throw new Wrong(`There is nothing called "${id}" on slide ${s.id}.`);
        return o;
      });
      objects = [...objects.filter((o) => !top.includes(o)), ...top];
    }
    s = { ...s, objects };
    if (c.background !== undefined) s = withBackground(s, c.background);
    if (c.notes !== undefined) s = { ...s, notes: c.notes };
    if (c.seconds !== undefined) {
      const { durationMs: _d, ...rest } = s;
      s = c.seconds ? { ...rest, durationMs: c.seconds * 1000 } : rest;
    }
    if (c.transition) s = { ...s, transition: transitionOf(c.transition) };
    if (edit.hidden !== undefined) s = { ...s, hidden: edit.hidden };
    return withEnter(s, enter);
  }

  /** A new deck, empty or a copy of another. What is on it is `edit`'s. */
  async create(g: Grant, q: { title: string; copy_of?: string }, host: string): Promise<Said> {
    const from = q.copy_of ? this.deck(g, q.copy_of) : undefined;
    const title = q.title.trim();
    if (!title) throw new Ask('A new deck needs a title.');
    const {
      folderId: _f,
      createdAt: _c,
      updatedAt: _u,
      ...rest
    } = from ? structuredClone(from) : ({ sections: [], arrangements: [] } as unknown as Presentation);
    const meta = { ...(from?.meta ?? { tags: [] }) };
    delete meta.template;
    const p = withOrigin(
      { ...rest, id: newId(), rev: 1, title, kind: 'slides', archived: false, meta },
      from,
    );
    const saved = await this.save(g, p, undefined, q.copy_of);
    return {
      text: [
        this.line('Made', saved, host),
        'It is private to the person. Give them the link.',
        from ? this.slideIds(saved) : 'It has no slides yet: ordo_edit_deck adds them.',
      ].join('\n'),
    };
  }
  private line(did: string, p: Presentation, host: string): string {
    return `${did} "${p.title}" | deck ${p.id} | rev ${p.rev} | ${slidesOf(p).length} slides | ${this.url(p, host)}`;
  }
  private slideIds(p: Presentation): string {
    return `Slides: ${slidesOf(p)
      .map((s, i) => `${i + 1} ${s.id}`)
      .join(', ')}`;
  }

  async edit(
    g: Grant,
    q: { deck: string; rev: number; title?: string; changes: ChangeIn[]; look?: boolean },
    host: string,
  ): Promise<Said> {
    let p = this.deck(g, q.deck);
    const why = this.relied(g, p);
    if (why)
      throw new Ask(
        `"${p.title}" is not changed from here: ${why}. Make a private copy with ordo_create_deck (copy_of), change that, and tell the person.`,
      );
    if (q.rev !== p.rev)
      throw new Ask(
        `"${p.title}" was changed since you read it: it is at rev ${p.rev} now. Read the slides you mean to change again.`,
      );
    this.fontsThere(q.changes);
    const touched = new Set<string>();
    for (const [i, c] of q.changes.entries())
      try {
        p = await this.changed(p, c, touched);
      } catch (e) {
        if (e instanceof Wrong) throw new Ask(`Nothing was changed. Change ${i + 1} (${c.do}): ${e.message}`);
        throw e;
      }
    if (q.title?.trim()) p = { ...p, title: q.title.trim() };
    if (slidesOf(p).length > SLIDES_MAX)
      throw new Ask(`Nothing was changed: a deck has at most ${SLIDES_MAX} slides here.`);
    const saved = await this.save(g, p, p.rev);
    const all = slidesOf(saved);
    const text = `${this.line('Changed', saved, host)}\n${this.slideIds(saved)}`;
    const ids = [...touched].filter((id) => all.some((s) => s.id === id));
    if (q.look === false || !ids.length) return { text };
    try {
      const seen = await this.look(saved, this.pick(saved, ids.slice(0, PICTURES)));
      const more =
        ids.length > PICTURES
          ? `\nNot shown: ${ids.slice(PICTURES).join(', ')}. See them with ordo_see_slides.`
          : '';
      return { text: `${text}\n${seen.text}${more}`, pictures: seen.pictures };
    } catch (e) {
      // It is saved: why there is no picture is said beside it.
      if (e instanceof Ask) return { text: `${text}\n${e.message}` };
      throw e;
    }
  }

  private async save(
    g: Grant,
    p: Presentation,
    rev: number | undefined,
    copyOf?: string,
  ): Promise<Presentation> {
    const { lib, cfg, fonts, prerenderKeys } = this.ctx;
    const v = this.viewer(g.person.id);
    let body: Presentation;
    try {
      body = validate(Presentation.strict(), p);
      checkNames(lib, v, body, rev === undefined ? undefined : p.id);
    } catch (e) {
      if (e instanceof HttpError && e.status < 500) throw new Ask(`Nothing was changed: ${e.message}`);
      throw e;
    }
    const planned = planOnSave(body, planHub(cfg, lib));
    const keys = await prerenderKeys.keysFor(planned);
    // Whoever reads the history sees both: the person, and what did it for them.
    const by = savedByOf(`${g.person.name}, with ${g.name}`, `assistant@${g.id}`, false);
    if (copyOf) fonts.copyScoped(copyOf, p.id);
    const saved = makerScope.run({ owner: g.person.id, booth: false, everyone: false }, () =>
      writeTx(lib.db, () => {
        if (rev !== undefined) {
          const now = lib.presentations.get(p.id);
          const why = now ? this.relied(g, now) : 'it was deleted';
          if (why || now!.rev !== rev)
            throw new Ask(
              `Nothing was changed: ${why ?? 'somebody changed it at the same moment. Read it again'}.`,
            );
        }
        const done = lib.savePresentation(planned, {
          ...(rev === undefined ? { create: true } : { expectedRev: rev }),
          by,
          keys,
        });
        if (rev === undefined) openNew(lib, done, 'mine');
        return done;
      }),
    );
    lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    return saved;
  }
}
