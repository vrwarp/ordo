import { randomUUID } from 'node:crypto';
import { type BibleRef, bibleRefText, type BibleVerse, readVerses } from '@ordo/domain';
import { HttpError } from './errors.ts';

/**
 * Bible passages for slides (design/31 W12): the ESV from Crossway's api.esv.org, and NIV, NLT and NIrV from
 * API.Bible, each with the church's own key. The keys stay on the hub: no answer, log or error carries one. The hub
 * keeps no Bible of its own, only what was looked up lately, in memory, within the services' limits.
 */
export type BibleKeys = { esv?: string; apiBible?: string };
export type Translation = { id: string; name: string; by: 'esv' | 'apiBible' };
export type Passage = {
  translation: string;
  reference: string;
  verses: BibleVerse[];
  copyright: string;
  provider: string;
};

const WANTED: readonly { id: string; name: string; is: RegExp }[] = [
  {
    id: 'NIV',
    name: 'New International Version',
    is: /^(the holy bible,?\s*)?new international version(\s*\(?(us|2011)\)?)?$/i,
  },
  { id: 'NLT', name: 'New Living Translation', is: /^(the holy bible,?\s*)?new living translation$/i },
  { id: 'NIrV', name: 'New International Reader’s Version', is: /new international reader.?s version/i },
];
const ESV: Translation = { id: 'ESV', name: 'English Standard Version', by: 'esv' };
const ESV_COPYRIGHT =
  'ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers.';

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
  private cache = new Map<string, { at: number; p: Passage }>();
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
    this.cache.clear();
  }

  async translations(): Promise<{ translations: Translation[]; problem?: string }> {
    const k = this.keys();
    const out: Translation[] = k.esv ? [ESV] : [];
    if (!k.apiBible) return { translations: out };
    try {
      const found = await this.bibles(k.apiBible);
      for (const w of WANTED) if (found.has(w.id)) out.push({ id: w.id, name: w.name, by: 'apiBible' });
      return { translations: out };
    } catch (e) {
      return { translations: out, problem: (e as Error).message };
    }
  }

  async passage(translation: string, ref: BibleRef): Promise<Passage> {
    if (ref.endChapter - ref.chapter >= MAX_CHAPTERS)
      throw new HttpError(400, 'bible_long', `At most ${MAX_CHAPTERS} chapters at a time.`);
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
    if (p.verses.length > MAX_VERSES)
      throw new HttpError(
        400,
        'bible_long',
        `That is ${p.verses.length} verses. At most ${MAX_VERSES} at a time.`,
      );
    this.cache.set(at, { at: this.now(), p });
    this.expire();
    return p;
  }

  /** Drop what is old, and the oldest of a translation past its verses. */
  private expire(): void {
    const n = new Map<string, number>();
    for (const [key, c] of [...this.cache].reverse()) {
      const total = (n.get(c.p.translation) ?? 0) + c.p.verses.length;
      if (this.now() - c.at > KEEP_MS || total > KEEP_VERSES) this.cache.delete(key);
      else n.set(c.p.translation, total);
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
        `The hub could not reach ${who}. Check its internet connection.`,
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
      throw new HttpError(503, 'bible_limit', `${who} has had enough requests for now. Try again later.`);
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

/** Only the verses asked for. */
function within(verses: BibleVerse[], r: BibleRef): BibleVerse[] {
  return verses.filter((v) => {
    if (v.chapter < r.chapter || v.chapter > r.endChapter) return false;
    if (r.verse === undefined) return true;
    if (v.chapter === r.chapter && v.verse < r.verse) return false;
    return !(v.chapter === r.endChapter && v.verse > r.endVerse!);
  });
}
