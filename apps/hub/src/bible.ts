import { randomUUID } from 'node:crypto';
import {
  type BibleBook,
  type BibleRef,
  bibleRefText,
  type BibleVerse,
  readVerses,
  typedRefText,
  WEB_PROTESTANT,
  WEB_PROTESTANT_NAME,
  webProtestantVerses,
  withParagraphs,
} from '@ordo/domain';
import { HttpError } from './errors.ts';
import { webProtestant } from './webProtestant.ts';

/**
 * Bible passages for slides (design/31 W12): the ESV from Crossway's api.esv.org, and NIV, NLT and NIrV from
 * API.Bible, each with the church's own key. The keys stay on the hub: no answer, log or error carries one. The hub
 * keeps no licensed text, only what was looked up lately, in memory, within the services' limits. The World English
 * Bible comes with ordo (design/33 §6): it needs no key and no internet, and has none of these limits.
 */
export type BibleKeys = { esv?: string; apiBible?: string };
export type Translation = { id: string; name: string; by: 'esv' | 'apiBible' | 'ordo' };
export type Passage = {
  translation: string;
  reference: string;
  verses: BibleVerse[];
  copyright: string;
  provider: string;
};
/** One translation's notice for the copyright page, a string a paragraph. */
export type BibleCredit = { id: string; name: string; by: 'esv' | 'apiBible'; notice: string[] };

const WANTED: readonly { id: string; name: string; is: RegExp }[] = [
  {
    id: 'NIV',
    name: 'New International Version',
    is: /^(the holy bible,?\s*)?new international version(\s*\(?(us|2011)\)?)?$/i,
  },
  { id: 'NLT', name: 'New Living Translation', is: /^(the holy bible,?\s*)?new living translation$/i },
  { id: 'NIrV', name: "New International Reader's Version", is: /new international reader.?s version/i },
];
const ESV: Translation & { by: 'esv' } = { id: 'ESV', name: 'English Standard Version', by: 'esv' };
const WEB: Translation = { id: WEB_PROTESTANT, name: WEB_PROTESTANT_NAME, by: 'ordo' };
const ESV_COPYRIGHT =
  'ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers.';

/** Crossway's notice for a copyright page, word for word (api.esv.org, "What is the standard copyright notice"). */
const ESV_NOTICE = [
  'Scripture quotations marked “ESV” are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved. The ESV text may not be quoted in any publication made available to the public by a Creative Commons license. The ESV may not be translated into any other language.',
  'Users may not copy or download more than 500 verses of the ESV Bible or more than one half of any book of the ESV Bible.',
];

/**
 * Verses in each chapter of the books short enough for MAX_CHAPTERS to pass half of one, so that the ESV service is
 * never asked for more than it allows.
 */
export const SHORT_BOOKS: Readonly<Record<string, readonly number[]>> = {
  RUT: [22, 23, 18, 22],
  LAM: [22, 22, 66, 22, 22],
  JOL: [20, 32, 21],
  OBA: [21],
  JON: [17, 10, 10, 11],
  NAM: [15, 13, 19],
  HAB: [17, 20, 19],
  ZEP: [18, 15, 20],
  HAG: [15, 23],
  MAL: [14, 17, 18, 6],
  GAL: [24, 21, 29, 31, 26, 18],
  EPH: [23, 22, 21, 32, 33, 24],
  PHP: [30, 30, 21, 23],
  COL: [29, 23, 25, 18],
  '1TH': [10, 20, 13, 18, 28],
  '2TH': [12, 17, 18],
  '1TI': [20, 15, 16, 16, 25, 21],
  '2TI': [18, 26, 17, 22],
  TIT: [16, 15, 15],
  PHM: [25],
  JAS: [27, 26, 18, 17, 20],
  '1PE': [25, 25, 22, 19, 14],
  '2PE': [21, 22, 18],
  '1JN': [10, 29, 24, 21, 21],
  '2JN': [13],
  '3JN': [14],
  JUD: [25],
};

/** What may be kept, and for how long: under both services' limits (500 verses; API.Bible: 14 days). */
const KEEP_VERSES = 400;
const KEEP_MS = 13 * 86_400_000;
const LIST_MS = 86_400_000;
const TIMEOUT_MS = 10_000;
/** At most this many chapters in one passage, and verses. */
const MAX_CHAPTERS = 3;
const MAX_VERSES = 200;
const MAX_BYTES = 1_000_000;

type Store = { getInternal<T>(key: string): T | undefined; putInternal(key: string, value: unknown): void };
type Fetch = (
  url: string,
  init: { headers?: Record<string, string>; signal: AbortSignal },
) => Promise<Response>;

const KEY = 'bible.keys';
const DEVICE = 'bible.device';

export class Bible {
  private store: Store;
  private fetch: Fetch;
  private now: () => number;
  private cache = new Map<string, { at: number; p: Passage; book: BibleBook }>();
  private notices = new Map<string, { at: number; text: string }>();
  private list?: { at: number; key: string; found: Map<string, { bibleId: string; name: string }> };
  private session: string = randomUUID();

  constructor(store: Store, fetcher: Fetch = (u, i) => fetch(u, i), now: () => number = () => Date.now()) {
    this.store = store;
    this.fetch = fetcher;
    this.now = now;
  }

  private keys(): BibleKeys {
    return this.store.getInternal<BibleKeys>(KEY) ?? {};
  }

  /** Whether each service has a key: never the key. */
  configured(): { esv: boolean; apiBible: boolean } {
    const k = this.keys();
    return { esv: !!k.esv, apiBible: !!k.apiBible };
  }

  setKeys(patch: { esv?: string | null; apiBible?: string | null }): void {
    const k = { ...this.keys() };
    for (const f of ['esv', 'apiBible'] as const) {
      const v = patch[f];
      if (v === undefined) continue;
      if (v === null || !v.trim()) delete k[f];
      else k[f] = v.trim();
    }
    this.store.putInternal(KEY, k);
    this.list = undefined;
    this.notices.clear();
    this.cache.clear();
  }

  async translations(): Promise<{ translations: Translation[]; problem?: string }> {
    const k = this.keys();
    const out: Translation[] = k.esv ? [ESV] : [];
    if (!k.apiBible) return { translations: [...out, WEB] };
    try {
      const found = await this.bibles(k.apiBible);
      for (const w of WANTED) if (found.has(w.id)) out.push({ id: w.id, name: w.name, by: 'apiBible' });
      return { translations: [...out, WEB] };
    } catch (e) {
      return { translations: [...out, WEB], problem: (e as Error).message };
    }
  }

  /** The notices for the copyright page: only of the services that have a key. */
  async credits(): Promise<{ credits: BibleCredit[]; problem?: string }> {
    const k = this.keys();
    const credits: BibleCredit[] = k.esv ? [{ ...ESV, notice: ESV_NOTICE }] : [];
    if (!k.apiBible) return { credits };
    try {
      const found = await this.bibles(k.apiBible);
      for (const w of WANTED) {
        const b = found.get(w.id);
        if (!b) continue;
        const text = await this.notice(k.apiBible, b.bibleId);
        credits.push({
          id: w.id,
          name: w.name,
          by: 'apiBible',
          notice: text.split(/\s*\n\s*/).filter(Boolean),
        });
      }
      return { credits };
    } catch (e) {
      return { credits, problem: (e as Error).message };
    }
  }

  /** A Bible's copyright as API.Bible words it, kept for a day. */
  private async notice(key: string, bibleId: string): Promise<string> {
    const had = this.notices.get(bibleId);
    if (had && this.now() - had.at < LIST_MS) return had.text;
    const r = (await this.get(`https://rest.api.bible/v1/bibles/${bibleId}`, 'API.Bible', {
      'api-key': key,
    })) as { data?: { copyright?: unknown } };
    const c = r.data?.copyright;
    const text = typeof c === 'string' ? c.trim().slice(0, 4000) : '';
    if (text) this.notices.set(bibleId, { at: this.now(), text });
    return text;
  }

  /** A passage in one or more parts ("Hebrews 11:8-10, 17-19"), with the paragraph starts. */
  async passage(translation: string, refs: BibleRef | readonly BibleRef[]): Promise<Passage> {
    const parts = Array.isArray(refs) ? (refs as readonly BibleRef[]) : [refs as BibleRef];
    const first = parts[0]!;
    const reference = typedRefText(parts);
    const span = parts.reduce((n, r) => n + r.endChapter - r.chapter, 0);
    if (span >= MAX_CHAPTERS)
      throw new HttpError(400, 'bible_long', `At most ${MAX_CHAPTERS} chapters at a time.`);
    if (translation === WEB_PROTESTANT) {
      const verses = webProtestantVerses(webProtestant(), parts);
      if (!verses.length) throw new HttpError(404, 'bible_none', `${reference} was not found.`);
      tooMany(verses.length);
      return { translation, reference, verses, copyright: '', provider: 'ordo' };
    }
    if (translation === ESV.id)
      withinHalf(
        first,
        parts.reduce((n, r) => n + shortVerses(r), 0),
      );
    const got: Passage[] = [];
    for (const r of parts) got.push(await this.part(translation, r));
    const verses = got.flatMap((p) => p.verses);
    tooMany(verses.length);
    if (translation === ESV.id) withinHalf(first, verses.length);
    return { ...got[0]!, reference, verses: withParagraphs(webProtestant(), first.book.id, verses) };
  }

  private async part(translation: string, ref: BibleRef): Promise<Passage> {
    const reference = bibleRefText(ref);
    const at = `${translation}|${reference}`;
    this.expire();
    const hit = this.cache.get(at);
    if (hit) return hit.p;
    const k = this.keys();
    const p =
      translation === ESV.id
        ? await this.esv(need(k.esv, 'ESV'), ref, reference)
        : await this.apiBible(need(k.apiBible, 'API.Bible'), translation, ref, reference);
    if (!p.verses.length) throw new HttpError(404, 'bible_none', `${reference} was not found.`);
    tooMany(p.verses.length);
    if (translation === ESV.id) withinHalf(ref, p.verses.length);
    this.cache.set(at, { at: this.now(), p, book: ref.book });
    this.expire();
    return p;
  }

  /** Drop what is old, and the oldest of a translation past its verses, or of the ESV past half of a book. */
  private expire(): void {
    const n = new Map<string, number>();
    for (const [key, c] of [...this.cache].reverse()) {
      const total = (n.get(c.p.translation) ?? 0) + c.p.verses.length;
      const book = `${c.p.translation}|${c.book.id}`;
      const ofBook = (n.get(book) ?? 0) + c.p.verses.length;
      const overHalf = c.p.translation === ESV.id && ofBook * 2 > c.book.verses;
      if (this.now() - c.at > KEEP_MS || total > KEEP_VERSES || overHalf) this.cache.delete(key);
      else n.set(c.p.translation, total).set(book, ofBook);
    }
  }

  private async esv(key: string, ref: BibleRef, reference: string): Promise<Passage> {
    const q = new URLSearchParams({
      q: reference.replaceAll('–', '-'),
      'include-passage-references': 'false',
      'include-headings': 'false',
      'include-footnotes': 'false',
      'include-short-copyright': 'false',
      'include-verse-numbers': 'true',
      'include-first-verse-numbers': 'true',
      'indent-paragraphs': '0',
      'indent-poetry': 'false',
      'indent-declares': '0',
      'indent-psalm-doxology': '0',
    });
    const r = (await this.get(`https://api.esv.org/v3/passage/text/?${q}`, 'The ESV service', {
      Authorization: `Token ${key}`,
    })) as { passages?: unknown };
    const text = Array.isArray(r.passages) && typeof r.passages[0] === 'string' ? r.passages[0] : '';
    return {
      translation: ESV.id,
      reference,
      verses: within(readVerses(text, ref.chapter, ref.verse), ref),
      copyright: ESV_COPYRIGHT,
      provider: 'esv.org',
    };
  }

  private async bibles(key: string): Promise<Map<string, { bibleId: string; name: string }>> {
    if (this.list && this.list.key === key && this.now() - this.list.at < LIST_MS) return this.list.found;
    const r = (await this.get('https://rest.api.bible/v1/bibles?language=eng', 'API.Bible', {
      'api-key': key,
    })) as {
      data?: unknown;
    };
    const found = new Map<string, { bibleId: string; name: string }>();
    for (const b of Array.isArray(r.data) ? r.data : []) {
      const { id, name } = (b ?? {}) as { id?: unknown; name?: unknown };
      if (typeof id !== 'string' || typeof name !== 'string' || !/^[\w-]{1,60}$/.test(id)) continue;
      const w = WANTED.find((x) => x.is.test(name.trim()));
      if (w && !found.has(w.id)) found.set(w.id, { bibleId: id, name });
    }
    this.list = { at: this.now(), key, found };
    return found;
  }

  private async apiBible(
    key: string,
    translation: string,
    ref: BibleRef,
    reference: string,
  ): Promise<Passage> {
    const b = (await this.bibles(key)).get(translation);
    if (!b)
      throw new HttpError(404, 'bible_none', `The church's API.Bible account does not have ${translation}.`);
    const id = (c: number, v: number) => `${ref.book.id}.${c}.${v}`;
    const paths: { path: string; chapter: number; verse: number }[] = [];
    if (ref.verse !== undefined)
      paths.push({
        path: `passages/${id(ref.chapter, ref.verse)}-${id(ref.endChapter, ref.endVerse!)}`,
        chapter: ref.chapter,
        verse: ref.verse,
      });
    else
      for (let c = ref.chapter; c <= ref.endChapter; c++)
        paths.push({ path: `chapters/${ref.book.id}.${c}`, chapter: c, verse: 1 });
    const verses: BibleVerse[] = [];
    let copyright = '';
    const tokens: string[] = [];
    for (const p of paths) {
      const r = (await this.get(
        `https://rest.api.bible/v1/bibles/${b.bibleId}/${p.path}?content-type=text&include-titles=false&include-notes=false&include-verse-numbers=true&include-chapter-numbers=false`,
        'API.Bible',
        { 'api-key': key },
      )) as { data?: { content?: unknown; copyright?: unknown }; meta?: { fumsToken?: unknown } };
      if (typeof r.data?.content === 'string') verses.push(...readVerses(r.data.content, p.chapter, p.verse));
      if (typeof r.data?.copyright === 'string') copyright = r.data.copyright.trim().slice(0, 1000);
      if (typeof r.meta?.fumsToken === 'string') tokens.push(r.meta.fumsToken);
    }
    this.report(tokens);
    return { translation, reference, verses: within(verses, ref), copyright, provider: 'api.bible' };
  }

  /** API.Bible's usage report (its Fair Use Management System): this hub is the one device. Failures are ignored. */
  private report(tokens: string[]): void {
    if (!tokens.length) return;
    let device = this.store.getInternal<string>(DEVICE);
    if (!device) {
      device = randomUUID();
      this.store.putInternal(DEVICE, device);
    }
    const q = new URLSearchParams([...tokens.map((t) => ['t', t]), ['dId', device], ['sId', this.session]]);
    void this.fetch(`https://fums.api.bible/f3?${q}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((r) => r.body?.cancel())
      .catch(() => undefined);
  }

  private async get(url: string, who: string, headers: Record<string, string>): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new HttpError(
        502,
        'bible_offline',
        `The hub could not reach ${who.replace(/^The /, 'the ')}. Check its internet connection.`,
      );
    }
    if (res.status === 401 || res.status === 403)
      throw new HttpError(
        502,
        'bible_key',
        `${who} did not accept the church's key. Check it in ordo's settings.`,
      );
    if (res.status === 404) throw new HttpError(404, 'bible_none', 'That passage was not found.');
    if (res.status === 429)
      throw new HttpError(
        503,
        'bible_limit',
        `Too many requests to ${who.replace(/^The /, 'the ')} right now. Try again later.`,
      );
    if (!res.ok) throw new HttpError(502, 'bible_error', `${who} could not answer (HTTP ${res.status}).`);
    try {
      const body = await res.text();
      if (body.length > MAX_BYTES) throw new Error('too long');
      return JSON.parse(body) ?? {};
    } catch {
      throw new HttpError(502, 'bible_error', `${who} gave an answer ordo cannot read.`);
    }
  }
}

function need(key: string | undefined, what: string): string {
  if (key) return key;
  throw new HttpError(409, 'bible_key', `No ${what} key is set in ordo's settings.`);
}

function tooMany(verses: number): void {
  if (verses > MAX_VERSES)
    throw new HttpError(400, 'bible_long', `That is ${verses} verses. At most ${MAX_VERSES} at a time.`);
}

/** The verses a reference takes in a short book; 0 for the others, where MAX_CHAPTERS is under half. */
function shortVerses(r: BibleRef): number {
  const chapters = SHORT_BOOKS[r.book.id];
  if (!chapters) return 0;
  let n = 0;
  for (let c = r.chapter; c <= r.endChapter; c++) {
    const all = chapters[c - 1] ?? 0;
    const from = c === r.chapter ? (r.verse ?? 1) : 1;
    const to = c === r.endChapter ? Math.min(r.endVerse ?? all, all) : all;
    n += Math.max(0, to - from + 1);
  }
  return n;
}

/** Crossway's limit: never more than half of a book at once. */
function withinHalf(r: BibleRef, verses: number): void {
  if (verses * 2 <= r.book.verses) return;
  throw new HttpError(
    400,
    'bible_long',
    `The ESV may be quoted up to half of a book at a time: ${Math.floor(r.book.verses / 2)} verses of ${r.book.name}.`,
  );
}

/** Only the verses asked for. */
function within(verses: BibleVerse[], r: BibleRef): BibleVerse[] {
  return verses.filter((v) => {
    if (v.chapter < r.chapter || v.chapter > r.endChapter) return false;
    if (r.verse === undefined) return true;
    if (v.chapter === r.chapter && v.verse < r.verse) return false;
    return !(v.chapter === r.endChapter && v.verse > r.endVerse!);
  });
}
