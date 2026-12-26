/**
 * `--faces hub|offers` (README "Which faces draw"): the faces an ordo hub gives its outputs, in place of whatever
 * fontconfig has on this machine for a family it lacks.
 *
 * - `hub`: a fresh hub. Its bundled faces (`BUNDLED_FACES`) and nothing else, so a missing family is drawn as an output
 *   draws it: by the metric substitute the converter named, or ordo's default face.
 * - `offers`: the same hub once somebody took what the import card offers: the family itself when Google Fonts has it,
 *   else ordo's match for it (`FONT_MATCHES`, a stand-in).
 * - `--try-faces FILE` (with `offers`): a table like `FONT_MATCHES` whose entries win over it, to measure a candidate.
 *
 * Both have the faces the deck embeds (`p:embeddedFontLst`, `deckFaces`), as a hub's import decodes them; they win over
 * an offer for the same family.
 *
 * Google's files are kept in `--font-cache` and read from there by the next run. Only family names of the decks that
 * Google Fonts lists, or that a table names, are asked for; a deck's other font names never leave the machine.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_FONT, type FontMatchFace, matchFor, type Slide } from '@ordo/domain';
import { BUNDLED_FACES } from '../../../apps/hub/src/fonts/bundled.ts';
import {
  cssUrls,
  DESKTOP_CHROME_UA,
  GOOGLE_FONTS,
  parseFontCss,
  storedWeight,
} from '../../../apps/hub/src/fonts/google.ts';
import { eotTask } from '../../../apps/hub/src/fonts/eot.ts';
import { INCLUDED_FILES, includedFontsDir } from '../../../apps/hub/src/fonts/included.ts';
import { browserEmbeddedFaces } from '@ordo/importers/pptx-embedded.ts';
import { BoundedZip, zipSource } from '@ordo/importers/zip-bounded.ts';
import { metricCompatible } from '@ordo/renderer/text/fonts.ts';
import { familiesOf, fileHash, type HarnessFont, hostFonts, MAX_FAMILIES, type ScriptFace } from './fonts.ts';

export type FaceMode = 'host' | 'hub' | 'offers';
/** A table of matches to try: the missing family → its faces. */
export type FaceTable = Readonly<Record<string, readonly FontMatchFace[]>>;

const FONTS_DIR = '/usr/share/fonts';
/** The subsets of a Google family the corpus can use; the others are left where they are. */
const SUBSETS = new Set(['latin', 'latin-ext', 'greek', 'cyrillic', 'hebrew', 'arabic', 'vietnamese']);

const key = (s: string) => s.trim().toLowerCase();

/** The bundled faces of the asked families on this machine, and ordo's default face. */
async function bundled(asked: ReadonlySet<string>, notes: string[]): Promise<HarnessFont[]> {
  const out: HarnessFont[] = [];
  for (const f of BUNDLED_FACES) {
    if (!asked.has(key(f.family))) continue;
    const file = f.paths.map((p) => join(FONTS_DIR, p)).find((p) => existsSync(p));
    if (!file) {
      notes.push(`font ${f.family} ${f.weight} ${f.style}: the hub bundles it, this machine lacks it`);
      continue;
    }
    const { family, weight, style, unicodeRange } = f;
    out.push({
      family,
      weight,
      style,
      ...(unicodeRange ? { unicodeRange } : {}),
      file,
      hash: await fileHash(file),
    });
  }
  return out;
}

/** The faces the deck embeds, decoded into `dir` by the hub's decoder and under its limits. */
export async function deckFaces(deck: string, dir: string): Promise<HarnessFont[]> {
  const zip = await BoundedZip.open(zipSource(new Uint8Array(await readFile(deck))));
  // Only the presentation's own parts are read (they name the fonts); every other part is an empty placeholder.
  const xml = new Map<string, Uint8Array>();
  for (const { path } of zip.entries.values()) {
    const own = /^(\[Content_Types\]\.xml|_rels\/.*|ppt\/presentation\.xml|ppt\/_rels\/.*)$/i.test(path);
    xml.set(path, own ? await zip.read(path, 16 * 1024 * 1024) : new Uint8Array(0));
  }
  const { faces } = await browserEmbeddedFaces(zip, xml, async (buf, part) => eotTask({ buf, part }), {
    keepTtf: () => true,
  });
  const out: HarnessFont[] = [];
  for (const { family, weight, style, hash, ttf } of faces) {
    const file = join(dir, `embedded-${hash.slice(0, 16)}.ttf`);
    await mkdir(dir, { recursive: true });
    await writeFile(file, ttf!);
    out.push({ family, weight, style, file, hash });
  }
  return out;
}

type Fetched = Pick<HarnessFont, 'weight' | 'style' | 'unicodeRange' | 'file' | 'hash'>;

export class HubFaces {
  readonly #cache: string;
  readonly #table: ReadonlyMap<string, readonly FontMatchFace[]>;
  readonly #got = new Map<string, Promise<Fetched[]>>();

  constructor(cache: string, table: FaceTable = {}) {
    this.#cache = cache;
    this.#table = new Map(Object.entries(table).map(([k, v]) => [key(k), v]));
  }

  /** The matches drawing `family`: the tried table's, else ordo's own. */
  match(family: string): readonly FontMatchFace[] | undefined {
    return this.#table.get(key(family)) ?? matchFor(family)?.faces;
  }

  /** The faces, the way `hostFonts` answers. */
  async fonts(
    slides: readonly Slide[],
    mode: Exclude<FaceMode, 'host'>,
    embedded: readonly HarnessFont[] = [],
  ): Promise<{ fonts: HarnessFont[]; notes: string[]; scripts: ScriptFace[] }> {
    const notes: string[] = [];
    const families = [...familiesOf(slides)].slice(0, MAX_FAMILIES);
    const asked = new Set([...families, DEFAULT_FONT].map(key));
    const fonts = [...embedded, ...(await bundled(asked, notes))];
    // The script fallbacks, as this machine has them.
    const host = await hostFonts(slides);
    const have = new Set(fonts.map((f) => key(f.family)));
    fonts.push(...host.fonts.filter((f) => f.unicodeRange && !have.has(key(f.family))));
    if (mode === 'offers')
      for (const family of families) {
        if (have.has(key(family))) continue;
        have.add(key(family));
        try {
          fonts.push(...(await this.#offer(family)));
        } catch (e) {
          notes.push(`font match: ${(e as Error).message.slice(0, 200)}`);
        }
      }
    return { fonts, notes, scripts: host.scripts };
  }

  async #offer(family: string): Promise<HarnessFont[]> {
    const tried = this.#table.get(key(family));
    const own = GOOGLE_FONTS.find((f) => key(f.family) === key(family));
    if (!tried && own) {
      const got = await this.#google(own.family, cssUrls(own.family)[0]!);
      return got.map((f) => ({ family, ...f, weight: storedWeight(own.family, f.weight) }));
    }
    const out: HarnessFont[] = [];
    for (const face of this.match(family) ?? []) {
      const style: HarnessFont['style'] = face.style ?? 'normal';
      const row = {
        family,
        weight: face.weight,
        style,
        standIn: true as const,
        ...(face.scale ? { scale: face.scale } : {}),
        ...(metricCompatible(family, face.family) ? {} : { substitute: true }),
      };
      if (face.included) {
        const file = join(includedFontsDir(), INCLUDED_FILES[`${face.family} ${face.faceWeight}`]!);
        out.push({ ...row, file, hash: await fileHash(file) });
        continue;
      }
      const fam = encodeURIComponent(face.family).replace(/%20/g, '+');
      const axis = style === 'italic' ? `ital,wght@1,${face.faceWeight}` : `wght@${face.faceWeight}`;
      const url = `https://fonts.googleapis.com/css2?family=${fam}:${axis}&display=swap`;
      for (const f of await this.#google(face.family, url)) out.push({ ...f, ...row });
    }
    return out;
  }

  #google(family: string, url: string): Promise<Fetched[]> {
    let p = this.#got.get(url);
    if (!p) {
      p = this.#download(family, url);
      this.#got.set(url, p);
    }
    return p;
  }

  async #download(family: string, url: string): Promise<Fetched[]> {
    const css = (await this.#file(url, 'css')).toString('utf8');
    const out: Fetched[] = [];
    for (const f of parseFontCss(css)) {
      if (key(f.family) !== key(family) || (f.subset && !SUBSETS.has(f.subset))) continue;
      await this.#file(f.url, 'woff2');
      const file = this.#path(f.url, 'woff2');
      const hash = await fileHash(file);
      for (const weight of f.weights)
        out.push({
          weight,
          style: f.style,
          ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
          file,
          hash,
        });
    }
    if (!out.length) throw new Error(`Google Fonts sent no faces of ${family}`);
    return out;
  }

  #path(url: string, ext: string): string {
    return join(this.#cache, `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.${ext}`);
  }

  async #file(url: string, ext: string): Promise<Buffer> {
    const at = this.#path(url, ext);
    if (existsSync(at)) return readFile(at);
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))
      throw new Error(`refused ${u.hostname}`);
    const r = await fetch(url, {
      headers: { 'User-Agent': DESKTOP_CHROME_UA },
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok)
      throw new Error(`${u.hostname} answered HTTP ${r.status} for ${ext === 'css' ? u.search : 'a file'}`);
    const buf = Buffer.from(await r.arrayBuffer());
    await mkdir(this.#cache, { recursive: true });
    // Several runs share the folder: a file is there whole or not at all.
    const tmp = `${at}.${process.pid}`;
    await writeFile(tmp, buf);
    await rename(tmp, at);
    return buf;
  }
}
