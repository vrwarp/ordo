import { api, ApiFailure, fileUrl, upload } from '@ordo/client';
import {
  backgroundOf,
  drawnGeomRefs,
  drawnMediaIds,
  drawnShapeFileRefs,
  type Font,
  type ImageObject,
  isTemplate,
  layoutArt,
  type NewItemAccess,
  CountdownSpec,
  type Media,
  newId,
  Presentation,
  SLIDE_LINK,
  type Slide,
  slideContent,
  slideMediaIds,
  slideWithNumber,
} from '@ordo/domain';
import { comesWithOrdo } from '../lib/missingFonts.ts';
import { readZip, writeZip } from '../lib/zip.ts';
import { drawSlide } from '../services/slidePictures.ts';
import { backdrop } from '../views/editor/ops/deckLook.ts';
import { uploadMedia } from '../services/upload.ts';
import { placeQuery } from './homeStore.ts';

/**
 * A deck as one file, for a church with its own ordo (design/31 W11, J13): the deck, the media it uses and the
 * library fonts it is set in. Opening one goes through the hub's ordinary uploads, so every file in it is checked as
 * any upload is. The fonts a PowerPoint file brought along for one deck stay behind.
 */
const FORMAT = 'ordo-deck';
const VERSION = 1;
const MEDIA_MAX = 1000;
const FONTS_MAX = 64;
const DAMAGED = 'This isn’t a valid ordo deck file, or it’s damaged.';
const TYPE = 'application/vnd.ordo.deck+zip';

type FileMedia = {
  id: string;
  name: string;
  kind: Media['kind'];
  file: string;
  fileName: string;
  loop: boolean;
  isBackground: boolean;
  /** The file is the still of a drawn countdown (design/38); `base` is its picture without numerals. */
  countdown?: { spec: CountdownSpec; base: string };
};
type FileFont = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  file: string;
  fileName: string;
};
type DeckFile = {
  format: typeof FORMAT;
  version: number;
  title: string;
  /** A template (design/50 §7); an older ordo opens it as a deck. */
  template?: true;
  sections: Presentation['sections'];
  backgroundMediaId?: string;
  look?: Presentation['meta']['look'];
  /** The deck's own layouts, the themes of its file they belong to, and guides. */
  layouts?: Presentation['meta']['layouts'];
  themes?: Presentation['meta']['themes'];
  guides?: Presentation['meta']['guides'];
  media: FileMedia[];
  fonts: FileFont[];
};

/** What an object draws from files only the hub has: a shape's outline, a picture's cut, a decoration. */
const needsFile = (o: Slide['objects'][number]): boolean => drawnShapeFileRefs({ objects: [o] }).length > 0;

/** Whether a slide's own objects are all of it: no file of its own on the hub (geometry, slide file, page picture). */
const standsAlone = (s: Slide): boolean =>
  !s.prerender?.file && !drawnGeomRefs(s).length && !slideContent(s).pictureMediaId;

const fullPicture = (mediaId: string): ImageObject => ({
  id: newId(),
  type: 'image',
  mediaId,
  box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
  fit: 'contain',
  opacity: 1,
  radius: 0,
});

const ext = (mime: string) =>
  (
    ({
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/svg+xml': 'svg',
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
      'audio/mpeg': 'mp3',
      'audio/mp4': 'm4a',
      'audio/wav': 'wav',
      'audio/ogg': 'ogg',
      'font/ttf': 'ttf',
      'font/otf': 'otf',
      'font/woff': 'woff',
      'font/woff2': 'woff2',
    }) as Record<string, string>
  )[mime] ?? 'bin';

/** The families a deck's words are set in. */
export function familiesOf(sections: Presentation['sections']): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) {
        if (k === 'fontFamily' && typeof x === 'string') out.add(x);
        else walk(x);
      }
  };
  walk(sections);
  return out;
}

/** The families of all of a deck: its slides, its layouts and its themes. */
function familiesIn(
  p: Pick<Presentation, 'sections'> & { meta: Partial<Presentation['meta']> },
): Set<string> {
  const out = familiesOf([
    ...p.sections,
    { id: '', label: '', short: '', slides: (p.meta.layouts ?? []).map((l) => l.slide) },
  ]);
  for (const t of p.meta.themes ?? []) out.add(t.look.titleFont).add(t.look.bodyFont);
  return out;
}
/** A font somebody added to the library: it goes along in a file, those of ordo are at the other church too. */
const uploaded = (f: Font): boolean => !f.scope && !f.standIn && f.source !== 'bundled' && !f.unicodeRange;
/** The families of a deck that its file would hold. */
export const uploadedFamilies = (p: Presentation, fonts: readonly Font[]): string[] => {
  const of = familiesIn(p);
  return [...new Set(fonts.filter((f) => of.has(f.family) && uploaded(f)).map((f) => f.family))].sort();
};

/** `v` with every string that is a key of `map` replaced: how a deck's media ids become this hub's. */
export function swapIds<T>(v: T, map: ReadonlyMap<string, string>): T {
  if (typeof v === 'string') {
    // A link to a slide of the deck goes with the slide.
    if (v.startsWith(SLIDE_LINK)) return (SLIDE_LINK + swapIds(v.slice(SLIDE_LINK.length), map)) as T;
    return (map.get(v) ?? v) as T;
  }
  if (Array.isArray(v)) return v.map((x) => swapIds(x, map)) as T;
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swapIds(x, map)])) as T;
  return v;
}

async function hubFile(hash: string): Promise<Blob> {
  const r = await fetch(fileUrl(hash), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Couldn’t download a file in this deck from the hub.');
  return r.blob();
}

export type SaveDeckOpts = {
  readFile?: (hash: string) => Promise<Blob>;
  cacheName?: string;
  guest?: boolean;
  sanitizeForGuest?: { stripNotes: boolean };
  /** Families whose fonts stay out of the file: their license may not let them be passed on. */
  withoutFonts?: ReadonlySet<string>;
};

function sanitizeObjectsForGuest(
  objects: Slide['objects'],
  validSlideIds: ReadonlySet<string>,
): Slide['objects'] {
  const stripLink = (v: unknown): unknown => {
    if (typeof v === 'string' && v.startsWith(SLIDE_LINK)) {
      const target = v.slice(SLIDE_LINK.length);
      return validSlideIds.has(target) ? v : undefined;
    }
    if (Array.isArray(v)) return v.map(stripLink);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const cleaned = stripLink(x);
        if (cleaned !== undefined) out[k] = cleaned;
      }
      return out;
    }
    return v;
  };
  return objects.map((o) => {
    const { origin: _from, ...rest } = o as Slide['objects'][number] & { origin?: unknown };
    let out = stripLink(rest) as Slide['objects'][number];
    const paras = 'paras' in out ? out.paras : undefined;
    if ('text' in out && typeof out.text === 'string' && paras?.some((p) => p?.hidden)) {
      const text = out.text
        .split('\n')
        .map((line, i) => (paras[i]?.hidden ? line.replace(/\S/g, 'x') : line))
        .join('\n');
      out = { ...out, text } as Slide['objects'][number];
    }
    return out;
  });
}

export async function saveDeckFile(
  p: Presentation,
  media: (id: string) => Media | undefined,
  fonts: readonly Font[],
  onProgress: (frac: number) => void = () => undefined,
  opts?: SaveDeckOpts,
): Promise<{ file: Blob; pictured: number }> {
  const readBlob = opts?.readFile ?? hubFile;
  const drawOpts =
    opts?.readFile || opts?.cacheName || opts?.guest
      ? { readFile: opts.readFile, cacheName: opts.cacheName, guest: opts.guest }
      : undefined;
  const guestSanitize = opts?.sanitizeForGuest;
  const files = new Map<string, Blob>();
  const list: FileMedia[] = [];
  let pictured = 0;

  const sourceSections = guestSanitize
    ? p.sections
        .map((sec) => ({
          ...sec,
          slides: sec.slides.filter((sl) => !sl.hidden && !sl.secondOf),
        }))
        .filter((sec) => sec.slides.length > 0)
    : p.sections;
  const validSlideIds = new Set(sourceSections.flatMap((s) => s.slides.map((sl) => sl.id)));

  const all = sourceSections.flatMap((s) => s.slides);
  const slides = new Map<string, Slide>();
  let done = 0;
  for (const s of all) {
    if (standsAlone(s)) {
      const {
        pptx: _p,
        imported: _i,
        prerender: _r,
        digest: _d,
        ...keep
      } = s as Slide & { digest?: unknown };
      if (guestSanitize) {
        const sanitized: Slide = {
          ...keep,
          objects: sanitizeObjectsForGuest(keep.objects, validSlideIds),
          ...(guestSanitize.stripNotes ? { notes: undefined } : {}),
        };
        if (guestSanitize.stripNotes) delete sanitized.notes;
        slides.set(s.id, sanitized);
      } else {
        slides.set(s.id, keep as Slide);
      }
    } else {
      // Drawn: its detail lives in files only this hub has.
      pictured++;
      const id = newId();
      const name = `picture-${id}`;
      files.set(name, await drawSlide(slideWithNumber(p, s), p, media, 1920, drawOpts));
      list.push({
        id,
        name: `${p.title} (slide)`,
        kind: 'image',
        file: name,
        fileName: `${id}.jpg`,
        loop: false,
        isBackground: false,
      });
      const includeNotes = guestSanitize ? !guestSanitize.stripNotes && !!s.notes : !!s.notes;
      slides.set(s.id, {
        id: s.id,
        ...(includeNotes ? { notes: s.notes } : {}),
        ...(s.hidden && !guestSanitize ? { hidden: true } : {}),
        ...(s.layout ? { layout: s.layout } : {}),
        ...(s.theme ? { theme: s.theme } : {}),
        objects: [fullPicture(id)],
      } as Slide);
    }
    onProgress((++done / Math.max(1, all.length)) * 0.4);
  }
  const sections = sourceSections.map((s) => ({ ...s, slides: s.slides.map((x) => slides.get(x.id)!) }));
  const given =
    guestSanitize && p.meta.layouts
      ? p.meta.layouts.map((l) => ({
          ...l,
          slide: {
            ...l.slide,
            objects: sanitizeObjectsForGuest(l.slide.objects, validSlideIds),
          },
        }))
      : p.meta.layouts;
  // A layout's art that needs the hub's files is one picture, under its boxes: a slide added to the deck shows it there.
  const layouts =
    given &&
    (await Promise.all(
      given.map(async (l) => {
        if (!l.slide.objects.some(needsFile)) return l;
        const art = new Set(layoutArt(l.slide));
        const back = backgroundOf(l.slide);
        const id = newId();
        const name = `picture-${id}`;
        const drawn = { ...l.slide, objects: l.slide.objects.filter((o) => back.includes(o) || art.has(o)) };
        files.set(name, await drawSlide(drawn, p, media, 1920, drawOpts));
        list.push({
          id,
          name: `${p.title} (${l.name})`,
          kind: 'image',
          file: name,
          fileName: `${id}.jpg`,
          loop: false,
          isBackground: false,
        });
        const plain = back.filter((o) => !needsFile(o));
        return {
          ...l,
          slide: {
            ...l.slide,
            objects: [
              ...(plain.length ? plain : [backdrop({ r: 255, g: 255, b: 255, a: 1 })]),
              fullPicture(id),
              ...l.slide.objects.filter((o) => !back.includes(o) && !art.has(o)),
            ],
          },
        };
      }),
    ));
  const have = new Set(list.map((m) => m.id));
  const wanted = new Set<string>(p.backgroundMediaId ? [p.backgroundMediaId] : []);
  for (const s of [...sections.flatMap((x) => x.slides), ...(layouts ?? []).map((l) => l.slide)]) {
    if (s.backgroundMediaId) wanted.add(s.backgroundMediaId);
    for (const id of [...drawnMediaIds(s), ...slideMediaIds(s)]) if (!have.has(id)) wanted.add(id);
  }
  done = 0;
  for (const id of wanted) {
    const m = media(id);
    if (m) {
      // A clip as the screens play it: its own cut, already converted.
      const f = m.kind === 'video' ? (m.delivery ?? m.original) : m.original;
      if (!files.has(f.hash)) files.set(f.hash, await readBlob(f.hash));
      // A countdown is its recipe with two pictures (design/38).
      const base = m.countdown ? m.delivery : undefined;
      if (base && !files.has(base.hash)) files.set(base.hash, await readBlob(base.hash));
      list.push({
        id,
        name: m.name,
        kind: m.kind,
        file: f.hash,
        fileName: `${f.hash.slice(0, 12)}.${ext(f.mime)}`,
        loop: m.loop,
        isBackground: m.isBackground,
        ...(m.countdown && base ? { countdown: { spec: m.countdown, base: base.hash } } : {}),
      });
    }
    onProgress(0.4 + (++done / Math.max(1, wanted.size)) * 0.4);
  }
  const families = familiesIn({ sections, meta: { ...p.meta, layouts } });
  const faces: FileFont[] = [];
  for (const f of fonts) {
    if (!families.has(f.family) || !uploaded(f) || opts?.withoutFonts?.has(f.family)) continue;
    if (!files.has(f.file.hash)) files.set(f.file.hash, await readBlob(f.file.hash));
    faces.push({
      family: f.family,
      weight: f.weight,
      style: f.style,
      file: f.file.hash,
      fileName: `${f.file.hash.slice(0, 12)}.${ext(f.file.mime)}`,
    });
  }
  const deck: DeckFile = {
    format: FORMAT,
    version: VERSION,
    title: p.title,
    ...(isTemplate(p) && !guestSanitize ? { template: true as const } : {}),
    sections,
    ...(p.backgroundMediaId ? { backgroundMediaId: p.backgroundMediaId } : {}),
    ...(p.meta.look ? { look: p.meta.look } : {}),
    ...(layouts ? { layouts } : {}),
    ...(p.meta.themes ? { themes: p.meta.themes } : {}),
    ...(p.meta.guides ? { guides: p.meta.guides } : {}),
    media: list,
    fonts: faces,
  };
  const file = await writeZip(
    [
      { name: 'deck.json', data: JSON.stringify(deck) },
      ...[...files].map(([name, data]) => ({ name: `files/${name}`, data })),
    ],
    TYPE,
  );
  onProgress(1);
  return { file, pictured };
}

const str = (v: unknown, max = 300): string | undefined =>
  typeof v === 'string' && v.length <= max ? v : undefined;

/** `deck.json`, read defensively: the file came from someone else. The hub checks the slides again when they are saved. */
export function readDeckJson(text: string): DeckFile {
  const bad = new Error(DAMAGED);
  let v: Partial<DeckFile>;
  try {
    v = JSON.parse(text) as Partial<DeckFile>;
  } catch {
    throw bad;
  }
  if (!v || typeof v !== 'object' || v.format !== FORMAT || !Array.isArray(v.sections)) throw bad;
  if (typeof v.version !== 'number' || v.version > VERSION)
    throw new Error('This deck file was created by a newer version of ordo. Update ordo first.');
  const media = (Array.isArray(v.media) ? v.media : []).flatMap((m): FileMedia[] => {
    const id = str(m?.id);
    const file = str(m?.file);
    const fileName = str(m?.fileName);
    if (!id || !file || !fileName) return [];
    const spec = CountdownSpec.safeParse(m.countdown?.spec);
    const base = str(m.countdown?.base);
    return [
      {
        ...(spec.success && base ? { countdown: { spec: spec.data, base } } : {}),
        id,
        file,
        fileName,
        name: str(m.name, 1000) ?? fileName,
        kind: m.kind,
        loop: m.loop === true,
        isBackground: m.isBackground === true,
      },
    ];
  });
  const fonts = (Array.isArray(v.fonts) ? v.fonts : []).flatMap((f): FileFont[] => {
    const family = str(f?.family);
    const file = str(f?.file);
    const fileName = str(f?.fileName);
    if (!family || !file || !fileName || typeof f.weight !== 'number') return [];
    return [{ family, file, fileName, weight: f.weight, style: f.style === 'italic' ? 'italic' : 'normal' }];
  });
  return {
    format: FORMAT,
    version: v.version,
    title: str(v.title, 1000) || 'Untitled deck',
    ...(v.template === true ? { template: true as const } : {}),
    sections: v.sections,
    ...(str(v.backgroundMediaId) ? { backgroundMediaId: v.backgroundMediaId } : {}),
    ...(v.look ? { look: v.look } : {}),
    ...(Array.isArray(v.layouts) ? { layouts: v.layouts } : {}),
    ...(Array.isArray(v.themes) ? { themes: v.themes } : {}),
    ...(v.guides ? { guides: v.guides } : {}),
    media,
    fonts,
  };
}

/** What a file says it is, before anything of it is opened; undefined when it is none of ours. */
export async function deckFileHead(file: Blob): Promise<{ title: string; template: boolean } | undefined> {
  try {
    const json = (await readZip(file)).get('deck.json');
    if (!json || json.size > 60_000_000) return undefined;
    const d = readDeckJson(await json.text());
    return { title: d.title, template: !!d.template };
  } catch {
    return undefined;
  }
}

/** Open a deck file into this hub's library: its media, the fonts missing here, then the deck. */
export async function openDeckFile(
  file: Blob,
  have: readonly Font[],
  onProgress: (frac: number) => void,
  folderId: string | undefined,
  /** Asked before fonts of families this library lacks are added for every deck. */
  addFonts: (families: string[]) => Promise<boolean>,
  /** Archived from the start: only its slides are wanted. */
  aside = false,
  /** Whose it is, in no folder (`newIn`). */
  team?: string,
  /** As a template; and whom it is for, where that is asked or must not be the church's default. */
  { template = false, who }: { template?: boolean; who?: NewItemAccess } = {},
): Promise<{ deck: Presentation; missing: number; noFont: string[] }> {
  const zip = await readZip(file);
  const json = zip.get('deck.json');
  if (!json || json.size > 60_000_000) throw new Error(DAMAGED);
  const d = readDeckJson(await json.text());
  // The deck is checked before anything of it is uploaded.
  const sections = Presentation.shape.sections.safeParse(d.sections);
  if (!sections.success) throw new Error(DAMAGED);
  d.sections = sections.data;
  const own = Presentation.shape.meta.safeParse({
    tags: [],
    layouts: d.layouts,
    themes: d.themes,
    guides: d.guides,
  });
  if (!own.success) throw new Error(DAMAGED);
  const { layouts, themes, guides } = own.data;
  const used = JSON.stringify([d.sections, layouts ?? [], d.backgroundMediaId ?? '']);
  const wanted = d.media.filter((m) => used.includes(JSON.stringify(m.id)));
  if (wanted.length > MEDIA_MAX || d.fonts.length > FONTS_MAX) throw new Error(DAMAGED);
  // A family the library has is never touched: another weight of it would change other decks.
  const known = new Set(have.filter((f) => !f.scope && !f.standIn).map((f) => f.family.toLowerCase()));
  let fonts = d.fonts.filter((f) => !known.has(f.family.toLowerCase()));
  if (fonts.length && !(await addFonts([...new Set(fonts.map((f) => f.family))]))) fonts = [];
  // What its words are set in and nobody here has: they are drawn in another font.
  const brought = new Set(fonts.map((f) => f.family.toLowerCase()));
  const noFont = [...familiesIn({ sections: d.sections, meta: own.data })]
    .filter((f) => !comesWithOrdo(f) && !known.has(f.toLowerCase()) && !brought.has(f.toLowerCase()))
    .sort();
  const map = new Map<string, string>();
  const steps = wanted.length + fonts.length + 1;
  const sent = new Map<string, string>();
  let done = 0;
  let missing = 0;
  for (const m of wanted) {
    const blob = zip.get(`files/${m.file}`);
    // Two countdowns can look the same at their beginning: five minutes, and one to 5:00.
    const what = m.countdown ? `${m.file} ${JSON.stringify(m.countdown.spec)}` : m.file;
    const same = sent.get(what);
    if (same) map.set(m.id, same);
    else if (!blob) missing++;
    else {
      const f = new File([blob], m.fileName, { type: '' });
      try {
        const base = m.countdown && zip.get(`files/${m.countdown.base}`);
        const made = await uploadMedia(
          f,
          {
            isBackground: m.isBackground,
            ...(m.countdown && base ? { countdown: { spec: m.countdown.spec, base } } : {}),
          },
          () => undefined,
        );
        map.set(m.id, made.id);
        sent.set(what, made.id);
        await api(`/media/${made.id}`, { method: 'PUT', json: { name: m.name, loop: m.loop } }).catch(
          () => undefined,
        );
      } catch (e) {
        // A file the hub will not have is left out; with no hub at all the opening stops.
        if (!(e instanceof ApiFailure) || e.status < 400 || e.status >= 500) throw e;
        missing++;
      }
    }
    onProgress(++done / steps);
  }
  for (const f of fonts) {
    const blob = zip.get(`files/${f.file}`);
    if (blob) {
      const form = new FormData();
      form.append('family', f.family);
      form.append('weight', String(f.weight));
      form.append('style', f.style);
      form.append('file', new File([blob], f.fileName));
      await upload('/fonts/upload', form).catch(() => {
        missing++;
      });
    }
    onProgress(++done / steps);
  }
  // New ids for the slides and sections: the same file opened twice makes two decks.
  for (const s of d.sections) {
    if (typeof s?.id === 'string') map.set(s.id, newId());
    for (const x of Array.isArray(s?.slides) ? s.slides : [])
      if (typeof x?.id === 'string') map.set(x.id, newId());
  }
  for (const l of layouts ?? []) map.set(l.slide.id, newId());
  const query = new URLSearchParams(team && !folderId ? placeQuery(team) : '');
  if (who) query.set('for', who);
  const q = query.toString();
  const deck = await api<Presentation>(`/presentations${q && `?${q}`}`, {
    method: 'POST',
    json: {
      ...(folderId ? { folderId } : {}),
      ...swapIds(
        {
          id: newId(),
          rev: 1,
          title: d.title,
          kind: 'slides',
          meta: {
            tags: [],
            ...(template ? { template: true } : {}),
            ...(d.look ? { look: d.look } : {}),
            ...(layouts ? { layouts } : {}),
            ...(themes ? { themes } : {}),
            ...(guides ? { guides } : {}),
          },
          sections: d.sections,
          ...(d.backgroundMediaId ? { backgroundMediaId: d.backgroundMediaId } : {}),
          arrangements: [],
          archived: aside,
        },
        map,
      ),
    },
  });
  onProgress(1);
  return { deck, missing, noFont };
}
