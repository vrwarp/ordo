import {
  adjustedPlaylist,
  DEFAULT_THEME,
  fixedTexts,
  type Font,
  CountdownSpec,
  GeneratedSpec,
  isSvgMime,
  LiveFixes,
  type Media,
  mergeById,
  newId,
  pngSize,
  SVG_DEFAULT_SIZE,
  SVG_HEAD_BYTES,
  svgIntrinsicSize,
  svgRasterProblem,
  svgRasterSizeFor,
  type Output,
  type Playlist,
  Playlist as PlaylistSchema,
  type Presentation,
  Presentation as PresentationSchema,
  type Theme,
  Theme as ThemeSchema,
  readTypedRef,
  typedRefText,
  WEB_PROTESTANT,
  WEB_PROTESTANT_NAME,
  type WebProtestantText,
  webProtestantVerses,
  mapDecks,
  MISSING_LIMITS,
  showsDeck,
} from '@ordo/domain';
import {
  assemblePptxScene,
  BoundedZip,
  CONVERTER_VERSION,
  importPro7,
  M9_WRITES,
  type PptxClientScene,
  parsePptxScene,
  parseSongFile,
  PRO7_MEDIA_PREFIX,
  readZip,
  remapMediaIds,
  type Pro7Existing,
  zipSource,
} from '@ordo/importers';
import { importDigest } from '@ordo/importers/pptx-core.ts';
import { ClipError, type ClipSource, type ClipTry } from '@ordo/importers/pptx-clips.ts';
import { PPTX_CLIENT_LIMITS, sniffMediaKind } from '@ordo/importers/pptx-client.ts';
import { sha256Blob } from '@ordo/importers/sha256.ts';
import { clipKey } from '@ordo/pptx-scene/media.ts';
import { importedObject } from '@ordo/domain/objectOrigin.ts';
import { initialState } from '@ordo/live-state';
import { bandAnswer } from './band.ts';
import { answersAway, AWAY_CAPABILITIES } from './away.ts';
import { faceOfFile } from '@ordo/importers/fonts/face.ts';
import { importAgain, NOTHING_KEPT, type Pro7Kept, withFolder, withoutFolder } from './pro7.ts';
import { pro7FontReport } from './pro7Fonts.ts';
import { videoHasSound } from './videoSound.ts';
import {
  type HubCapabilities,
  type Job,
  type LibrarySnapshot,
  SETTINGS_BODY,
  type Settings,
  type SettingsKey,
} from '@ordo/protocol';
import { ZodError } from 'zod';

/**
 * The hub's REST API answered inside a browser (docs/design/42 step 5), over a library its `LocalHubEnv` keeps:
 *
 * - **the demo** (apps/demo, GitHub Pages; design/26): the sample service and the visitor's changes to it, in a service
 *   worker. What needs the real hub's server tools answers with a clear "not in the demo";
 * - **Booth while its hub is away** (`env.away`, apps/operator `workers/away.worker.ts`): the copy of the hub's library with
 *   the changes made here on top. Only decks, playlists, pictures and videos can be changed; `save` keeps what changed for
 *   the hub.
 *
 * One implementation for both, so what is imported without the hub is what the demo's tests import.
 */
export type LocalHubEnv = {
  library(): Promise<Lib>;
  save(next: Lib): Promise<void>;
  getDoc<T>(key: string): Promise<T | undefined>;
  putDoc(key: string, value: unknown): Promise<void>;
  getFile(hash: string): Promise<Blob | undefined>;
  putFile(hash: string, blob: Blob): Promise<void>;
  deleteFile(hash: string): Promise<void>;
  /** A file that came with the library: never deleted. */
  isSeed(hash: string): boolean;
  /** Where the site's own files are (`demo/files/`, `demo/web-protestant.json`). */
  site(path: string): URL;
  /** The Bible that comes with ordo, where this keeps its own copy. */
  bible?(): Promise<Response>;
  /** The demo's reset. */
  clear?(): Promise<void>;
  /** This is Booth, and its hub is away. */
  away?: boolean;
};

type Lib = LibrarySnapshot;
type Res = Response;

const VERSION = '0.1.0-demo';
let env: LocalHubEnv;
/** What the API is answered from: one for each worker. */
export function setLocalHub(e: LocalHubEnv): void {
  env = e;
}
const library = () => env.library();
const save = (next: Lib) => {
  if (noRoom) throw noRoom;
  return env.save(next);
};
const getDoc: LocalHubEnv['getDoc'] = (key) => env.getDoc(key);
const putDoc = (key: string, value: unknown) => env.putDoc(key, value);
/** The disk had no room for a file of this request, whoever made less of it: nothing that would name it is saved. */
let noRoom: Error | undefined;
const putFile = (hash: string, blob: Blob) =>
  env.putFile(hash, blob).catch((e: Error) => {
    if (e?.name === 'QuotaExceededError') noRoom = e;
    throw e;
  });
const deleteFile = (hash: string) => env.deleteFile(hash);

const json = (body: unknown, status = 200): Res =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, code: string, message: string): Res =>
  json({ error: { code, message } }, status);
const noContent = (): Res => new Response(null, { status: 204 });
const notInDemo = (what: string) =>
  env.away
    ? fail(
        503,
        'no_hub',
        `${what} needs the hub, which this computer cannot reach. Try again once it is back.`,
      )
    : fail(
        501,
        'not_in_demo',
        `${what} needs the ordo hub on a server; it is not available in the browser demo.`,
      );
class NeedsHub extends Error {}
const nowIso = () => new Date().toISOString();

/** An output token as the hub mints them (library.ts `newToken`): 32 random bytes, base64url. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** A `.parse` failure as the hub's `validate()` reports it: one line, the first few issues. */
function invalid(e: ZodError, what = 'body'): string {
  const msg = e.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || what}: ${i.message}`)
    .join('; ');
  return `Invalid ${what}: ${msg}`;
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const out = list.slice();
  out[i] = item;
  return out;
}

async function sha256(blob: Blob): Promise<string> {
  // A video is hashed as it is read: never held whole.
  if (blob.size > 32 * 1024 * 1024) return sha256Blob(blob);
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const VIDEO = /\.(mp4|m4v|mov|webm|mkv)$/i;
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

function mimeOf(name: string, given: string): string {
  if (given && given !== 'application/octet-stream') return given;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return (
    {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      bmp: 'image/bmp',
      svg: 'image/svg+xml',
      mp4: 'video/mp4',
      m4v: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm',
      mkv: 'video/x-matroska',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      m4a: 'audio/mp4',
      aac: 'audio/aac',
      ogg: 'audio/ogg',
      flac: 'audio/flac',
    }[ext] ?? 'application/octet-stream'
  );
}

/** A media item from a file the visitor added: stored as-is (browsers play these formats directly). */
async function mediaFromBlob(
  blob: Blob,
  name: string,
  opts: {
    isBackground?: boolean;
    tags?: string[];
    generated?: GeneratedSpec;
    countdown?: CountdownSpec;
    kind?: Media['kind'];
  } = {},
): Promise<Media> {
  const mime = mimeOf(name, blob.type);
  const kind =
    opts.kind ??
    (mime.startsWith('video/') || VIDEO.test(name)
      ? 'video'
      : mime.startsWith('audio/') || AUDIO.test(name)
        ? 'audio'
        : 'image');
  if (kind === 'image' && !IMAGE.test(name) && !mime.startsWith('image/'))
    throw new Error(`"${name}" is not a picture, video or audio file`);
  const hash = await sha256(blob);
  await putFile(hash, blob);
  const ref = { hash, bytes: blob.size, mime, path: `files/${hash}` };
  const base = name.replace(/\.[^.]+$/, '').slice(0, 200) || 'Media';
  const m: Media = {
    id: newId(),
    rev: 1,
    name: base,
    tags: opts.tags ?? [],
    kind,
    original: ref,
    state: 'ready',
    loop: false,
    isBackground: !!opts.isBackground,
    ...(kind === 'image' && opts.generated ? { generated: opts.generated } : {}),
    ...(kind === 'image' && opts.countdown ? { countdown: opts.countdown } : {}),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  if (kind !== 'image') m.delivery = ref;
  if (kind === 'video' && (await videoHasSound(blob))) m.audio = { gainDb: 0 };
  if (isSvgMime(mime)) {
    // The size outputs draw it at (design/26): a service worker cannot decode an SVG.
    const size = svgRasterSizeFor(
      svgIntrinsicSize(await blob.slice(0, SVG_HEAD_BYTES).text()),
      SVG_DEFAULT_SIZE,
    );
    m.width = size.width;
    m.height = size.height;
    m.hasAlpha = true;
  } else if (kind === 'image') {
    try {
      const bmp = await createImageBitmap(blob);
      m.width = bmp.width;
      m.height = bmp.height;
      bmp.close();
    } catch {
      /* dimensions unknown: drawn as decoded */
    }
  }
  return m;
}

/** The type of a library file by its hash (media originals, deliveries and posters, fonts). */
function mimeOfHash(l: Lib, hash: string): string | undefined {
  for (const m of l.media)
    for (const f of [m.original, m.delivery, m.poster]) if (f?.hash === hash) return f.mime;
  for (const f of l.fonts as Font[]) if (f.file.hash === hash) return f.file.mime;
  return undefined;
}

/**
 * An SVG's still from the operator's upload (field "raster", design/12 "Media pipeline"), checked as the hub
 * checks it, kept as the item's delivery: outputs draw it instead of the SVG. Throws for a raster with
 * anything but one SVG, or one that is not a PNG of its shape within the caps.
 */
async function withRaster(m: Media, svg: Blob, raster: Blob): Promise<Media> {
  if (!isSvgMime(m.original.mime) && !m.countdown)
    throw new Error('a still picture can only come with an SVG');
  const png = pngSize(new Uint8Array(await raster.slice(0, 64).arrayBuffer()));
  if (!png) throw new Error('the still picture is not a PNG');
  const problem = m.countdown
    ? png.width === m.width && png.height === m.height
      ? undefined
      : 'the two pictures of a countdown have the same size'
    : svgRasterProblem(svgIntrinsicSize(await svg.slice(0, SVG_HEAD_BYTES).text()), png);
  if (problem) throw new Error(problem);
  const hash = await sha256(raster);
  await putFile(hash, new Blob([raster], { type: 'image/png' }));
  return {
    ...m,
    delivery: { hash, bytes: raster.size, mime: 'image/png', path: `files/${hash}` },
    width: png.width,
    height: png.height,
  };
}

function job(kind: string, result: unknown, log: string[], error?: string): Job {
  const at = nowIso();
  return {
    id: newId(),
    kind,
    state: error ? 'failed' : 'done',
    progress: 1,
    log,
    result,
    error,
    createdAt: at,
    updatedAt: at,
  };
}

async function saveJob(j: Job): Promise<Job> {
  const jobs = ((await getDoc<Job[]>('jobs')) ?? []).filter((x) => x.id !== j.id).slice(-49);
  await putDoc('jobs', [...jobs, j]);
  return j;
}

/** Keeps a presentation as saved, and what it was before when that is not kept yet. */
async function keepRevision(prev: Presentation | undefined, p: Presentation): Promise<void> {
  type StoredRevision = { rev: number; savedAt: string; savedBy?: string; title: string; json: string };
  const revs = (await getDoc<StoredRevision[]>(`revs:${p.id}`)) ?? [];
  if (prev && !revs.some((r) => r.rev === prev.rev)) {
    revs.unshift({
      rev: prev.rev,
      savedAt: prev.updatedAt ?? prev.createdAt ?? nowIso(),
      savedBy: 'operator',
      title: prev.title,
      json: JSON.stringify(prev),
    });
  }
  revs.unshift({
    rev: p.rev,
    savedAt: p.updatedAt ?? nowIso(),
    savedBy: 'operator',
    title: p.title,
    json: JSON.stringify(p),
  });
  await putDoc(`revs:${p.id}`, revs.slice(0, 50));
}

/** ProPresenter 7 import in the browser: a .pro, a .probundle, a .proPlaylist or a zip of a library. */
async function importPro7Upload(file: File, existing: Pro7Existing): Promise<Job> {
  const log: string[] = [`reading ${file.name}`];
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const files = isZip ? await readZip(bytes) : new Map([[file.name, bytes]]);
    const r = importPro7(files);
    for (const l of r.log) log.push(`[${l.level}] ${l.item ? `${l.item}: ` : ''}${l.message}`);
    const map = new Map<string, string>();
    let l = await library();
    // As the hub's job reports them; no Google families, as the demo cannot add fonts.
    const fonts = pro7FontReport({
      fonts: r.fonts,
      presentations: r.presentations,
      library: (l.fonts as Font[]).filter((f) => !f.scope).map((f) => f.family),
    });
    for (const x of fonts.log) log.push(`[${x.level}] ${x.message}`);
    let media = l.media;
    for (const m of r.media) {
      const data = files.get(m.path);
      if (!data || data.length === 0) {
        log.push(`[warn] media ${m.path}: file not in the import`);
        continue;
      }
      try {
        const item = await mediaFromBlob(
          new Blob([data as Uint8Array<ArrayBuffer>]),
          m.path.split('/').pop() ?? m.path,
          {
            isBackground: m.background === true,
            tags: ['pro7'],
          },
        );
        const existing = media.find((x) => x.original.hash === item.original.hash);
        map.set(m.key, existing?.id ?? item.id);
        if (!existing) media = [...media, item];
      } catch (e) {
        log.push(`[warn] media ${m.path}: ${(e as Error).message}`);
      }
    }
    const done = importAgain(
      l,
      (await getDoc<Pro7Kept>('pro7')) ?? NOTHING_KEPT,
      {
        presentations: r.presentations.map((raw) => {
          const p = remapMediaIds(raw, map) as Presentation;
          stripPlaceholders(p);
          return p;
        }),
        playlists: r.playlists.map((raw) => {
          const p = remapMediaIds(raw, map) as Playlist;
          return {
            ...p,
            ...(env.away ? { folderId: undefined } : {}),
            items: p.items.filter((it) => it.kind !== 'media' || !it.mediaId.startsWith(PRO7_MEDIA_PREFIX)),
          };
        }),
        // Folders are made on the hub; without it the playlists come unfiled.
        playlistFolders: env.away ? [] : r.playlistFolders,
      },
      existing,
      nowIso(),
    );
    log.push(...done.log);
    for (const was of done.before) {
      const now = done.presentations.find((p) => p.id === was.id)!;
      await keepRevision(was, now);
    }
    await putDoc('pro7', done.kept);
    const { presentations, playlists, playlistFolders } = done;
    l = { ...l, media, presentations, playlists, playlistFolders };
    await save(l);
    log.push(
      `imported ${r.presentations.length} presentation(s), ${r.playlists.length} playlist(s), ${map.size} media file(s)`,
    );
    return saveJob(
      job(
        'pro7-import',
        {
          presentations: r.presentations.length,
          playlists: r.playlists.length,
          media: map.size,
          presentationIds: done.ids,
          again: done.again,
          log: r.log,
          missingFonts: fonts.missingFonts,
          missingFontsMore: fonts.missingFontsMore,
          googleFonts: fonts.googleFonts,
        },
        log,
      ),
    );
  } catch (e) {
    log.push(`[error] ${(e as Error).message}`);
    return saveJob(job('pro7-import', undefined, log, (e as Error).message));
  }
}

/** Media references whose file was not in the import stay as placeholders: drop them, as the hub does. */
function stripPlaceholders(p: Presentation): void {
  const bad = (id?: string) => !!id && id.startsWith(PRO7_MEDIA_PREFIX);
  if (bad(p.backgroundMediaId)) delete p.backgroundMediaId;
  for (const s of p.sections)
    for (const sl of s.slides) {
      if (bad(sl.backgroundMediaId)) delete sl.backgroundMediaId;
      sl.objects = sl.objects.filter((o) => o.type !== 'image' || !bad(o.mediaId));
    }
}

/**
 * The demo's placeholder page where a hub would show LibreOffice's picture of a slide ('Pictures (LibreOffice)',
 * 'Show original', a picture-class slide). What ordo cannot draw on a native slide is listed on it instead
 * (`Slide.pptx.missing`), as on a hub without LibreOffice.
 */
async function ensureDemoFallbackMedia(l: Lib): Promise<{ full: Media; nextLib: Lib }> {
  const name = env.away ? 'Drawn by the hub' : 'Demo Fallback Slide';
  const [title, why, also] = env.away
    ? [
        'This slide is drawn once the hub is back',
        'It has more pictures than this computer can lay out by itself.',
        'Show it in PowerPoint until then.',
      ]
    : [
        'Rendering Not Available in Browser Demo',
        'This element or slide picture requires LibreOffice on the Ordo Hub server.',
        'Native editable slides remain fully supported and editable in this demo.',
      ];
  let full = l.media.find((m) => m.name === name);
  let mediaList = l.media;

  if (!full) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">
  <rect width="1920" height="1080" fill="#0f172a"/>
  <rect x="40" y="40" width="1840" height="1000" rx="24" fill="#1e293b" stroke="#334155" stroke-width="4" stroke-dasharray="16 12"/>
  <g transform="translate(960, 420)">
    <path d="M-40 -70 L10 -70 L40 -40 L40 70 L-40 70 Z" fill="#334155" stroke="#94a3b8" stroke-width="6" stroke-linejoin="round"/>
    <path d="M10 -70 L10 -40 L40 -40" fill="none" stroke="#94a3b8" stroke-width="6" stroke-linejoin="round"/>
    <line x1="-20" y1="-15" x2="20" y2="-15" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
    <line x1="-20" y1="15" x2="20" y2="15" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
    <line x1="-20" y1="40" x2="10" y2="40" stroke="#64748b" stroke-width="5" stroke-linecap="round"/>
  </g>
  <text x="960" y="580" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="44" font-weight="600">${title}</text>
  <text x="960" y="640" text-anchor="middle" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="28">${why}</text>
  <text x="960" y="690" text-anchor="middle" fill="#64748b" font-family="system-ui, -apple-system, sans-serif" font-size="22">${also}</text>
</svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    full = await mediaFromBlob(blob, `${name}.svg`, {
      isBackground: true,
      tags: [env.away ? 'pptx' : 'demo-fallback'],
    });
    full.width ??= 1920;
    full.height ??= 1080;
    mediaList = [...mediaList, full];
  }

  return { full, nextLib: { ...l, media: mediaList } };
}

/** Import PowerPoint or PDF in the browser demo. */
async function importDocumentUpload(file: File, form: FormData): Promise<Job> {
  let l = await library();
  // Booth makes it only for a slide that needs it: everything made here goes to the hub.
  let made: Media | undefined;
  const placeholder = async (): Promise<Media> => {
    if (!made) {
      const f = await ensureDemoFallbackMedia(l);
      l = f.nextLib;
      made = f.full;
    }
    return made;
  };
  if (!env.away) await placeholder();

  const isPdf = /\.pdf$/i.test(file.name);
  if (isPdf && env.away) throw new NeedsHub('A PDF');
  if (isPdf) {
    const { id: imageMediaId } = await placeholder();
    const hash = await sha256(file);
    await putFile(hash, file);
    const p: Presentation = {
      id: newId(),
      rev: 1,
      title: file.name.replace(/\.pdf$/i, '').slice(0, 200) || 'PDF',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: newId(),
          label: 'Slides',
          short: '',
          slides: [
            {
              id: newId(),
              objects: [],
              imported: {
                fileId: hash,
                page: 1,
                imageMediaId,
                textBoxes: [],
                textAligned: true,
              },
            },
          ],
        },
      ],
      arrangements: [],
      source: { kind: 'pdf', fileId: hash },
      createdAt: nowIso(),
      updatedAt: nowIso(),
      archived: false,
    };
    p.arrangements = [{ id: newId(), name: 'Default', sectionIds: p.sections.map((s) => s.id) }];
    const saved = PresentationSchema.parse(p);
    await save({ ...l, presentations: upsert(l.presentations, saved) });
    return saveJob(
      job('document', { presentationId: saved.id }, [
        `imported PDF ${file.name} (page rendering uses fallback image in demo)`,
      ]),
    );
  }

  // PowerPoint import: the scene the operator's import worker parsed (`clientScene`), else parsed here, both for
  // a hub without LibreOffice (design/26: the demo draws what ordo draws and lists the rest), then version 1
  // with the import core, as a hub builds it (`assemblePptxScene`).
  const renderer = form.get('renderer');
  const extendBackgrounds = form.get('extendBackgrounds') !== '0';
  const parse = await demoParse(file, form.get('clientScene'), extendBackgrounds);
  const clips = new Map<string, Media>();
  const parsed = await assemblePptxScene(parse, file, {
    fileName: file.name,
    libraryFamilies: [
      ...(l.fonts as Font[]).filter((f) => !f.scope).map((f) => f.family),
      ...(parse.scene.embeddedFaces ?? []).filter((e) => form.has(`font:${e.hash}`)).map((e) => e.family),
    ],
    clips: (zip) => formClips(zip, form, clips),
  });

  // Store uploaded PPTX file by hash
  await putFile(parsed.deckHash, file);

  if (!env.away && (renderer === 'libreoffice' || renderer === 'pptx-preview')) {
    let page = 0;
    const { id: imageMediaId } = await placeholder();
    const p: Presentation = {
      id: newId(),
      rev: 1,
      title: parsed.presentation.title,
      kind: 'slides',
      meta: { tags: [] },
      sections: parsed.presentation.sections.map((sec) => ({
        ...sec,
        slides: sec.slides.map((sl) => ({
          id: sl.id,
          objects: [],
          ...(sl.notes ? { notes: sl.notes } : {}),
          ...(sl.hidden ? { hidden: true } : {}),
          imported: {
            fileId: parsed.deckHash,
            page: ++page,
            imageMediaId,
            textBoxes: [],
            textAligned: true,
          },
        })),
      })),
      arrangements: parsed.presentation.arrangements,
      source: { kind: 'pptx', fileId: parsed.deckHash, renderer: 'libreoffice' },
      createdAt: nowIso(),
      updatedAt: nowIso(),
      archived: false,
    };
    const saved = PresentationSchema.parse(p);
    await save({ ...l, presentations: upsert(l.presentations, saved) });
    return saveJob(
      job('document', { presentationId: saved.id }, [
        `imported PowerPoint ${file.name} as pictures (page rendering uses fallback image in demo)`,
      ]),
    );
  }

  // Store shape files (geometry and decoration files, by the SHA-256 the import core named them)
  for (const g of parsed.geoms) {
    await putFile(g.hash, new Blob([g.bytes as Uint8Array<ArrayBuffer>], { type: 'application/json' }));
  }

  // The deck's own fonts, as this browser read them for the slides (`import.worker.ts`).
  let fonts = l.fonts as Font[];
  for (const e of parse.scene.embeddedFaces ?? []) {
    const file = form.get(`font:${e.hash}`);
    if (!(file instanceof Blob)) continue;
    const { family, weight, style, fsType, subset } = e;
    const font = await storedFont(fonts, file, {
      family,
      weight,
      style,
      scope: parsed.presentation.id,
      embed: { fsType, subset },
    });
    fonts = upsert(fonts, font);
  }

  // Store pictures and remap presentation media IDs
  const mediaMap = new Map<string, string>();
  // After the placeholder, should a slide need it, so that the list below has it.
  if (
    parsed.presentation.sections.some((s) =>
      s.slides.some((sl) => sl.pptx?.class === 'picture' && !sl.objects.length),
    )
  )
    await placeholder();
  let mediaList = [...l.media, ...[...clips.values()].filter((c) => !l.media.some((x) => x.id === c.id))];
  const unseen = new Set<string>();
  for (const [, pic] of parsed.pictures) {
    const blob = new Blob([pic.bytes as Uint8Array<ArrayBuffer>], { type: pic.mime });
    const item = await mediaFromBlob(blob, pic.name, {
      isBackground: pic.isBackground,
      tags: ['pptx'],
    });
    // A scan or a camera's own format, which no browser shows: said now, and not at the service.
    if (item.width === undefined && !isSvgMime(pic.mime) && typeof createImageBitmap === 'function') {
      unseen.add(pic.key);
      continue;
    }
    if (pic.width) item.width ??= pic.width;
    if (pic.height) item.height ??= pic.height;
    if (pic.hasAlpha) item.hasAlpha = true;
    const existing = mediaList.find((x) => x.original.hash === item.original.hash);
    const chosenId = existing?.id ?? item.id;
    mediaMap.set(pic.key, chosenId);
    if (!existing) mediaList = [...mediaList, item];
  }

  const notShown = withoutPictures(parsed.presentation, unseen);

  // Apply media mapping across presentation (backgroundMediaId, slide backgrounds, image objects)
  parsed.presentation = remapMediaIds(parsed.presentation, mediaMap);

  // Without LibreOffice nothing waits for it: what ordo cannot draw is listed on its slide
  // (`Slide.pptx.missing`). Only a picture-class slide (more pictures than a slide may hold), which no build
  // draws natively yet, shows the demo's placeholder page, as a hub would show LibreOffice's.
  for (const sec of parsed.presentation.sections)
    for (const sl of sec.slides)
      if (sl.pptx?.class === 'picture' && !sl.objects.length)
        sl.imported = {
          fileId: parsed.deckHash,
          page: sl.pptx.index + 1,
          imageMediaId: (await placeholder()).id,
          textBoxes: [],
          textAligned: true,
        };

  // Save presentation
  const savedPres = PresentationSchema.parse({
    ...parsed.presentation,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  l = { ...l, fonts, media: mediaList, presentations: upsert(l.presentations, savedPres) };
  await save(l);

  const slides = savedPres.sections.flatMap((s) => s.slides);
  const jobResult = {
    presentationId: savedPres.id,
    slides: parsed.classes.length,
    native: parsed.classes.filter((c) => c === 'native').length,
    hybrid: parsed.classes.filter((c) => c === 'hybrid').length,
    picture: parsed.classes.filter((c) => c === 'picture').length,
    compact: 0,
    simplified: parsed.simplified,
    pending: 0,
    missing: slides.filter((sl) => sl.pptx?.missing?.length).length,
    libreoffice: false,
    missingFonts: parsed.missingFonts,
    notes: [
      ...(env.away
        ? ['Imported on this computer: the hub gets it when it is back.']
        : [
            parse.fromClient
              ? 'Parsed in this browser and built in the demo'
              : 'Parsed and built in the demo',
          ]),
      ...parsed.notes,
      ...notShown.map((n) => `slide ${n}: a picture is in a format this computer cannot show`),
    ],
  };

  return saveJob(job('pptx-native', jobResult, parsed.log));
}

/** A font of this computer's: its file is kept, and it takes the place of the same face. */
async function storedFont(
  fonts: readonly Font[],
  file: Blob,
  f: Pick<Font, 'family' | 'weight' | 'style' | 'scope' | 'embed'>,
): Promise<Font> {
  const hash = await sha256(file);
  const mime = { OTTO: 'font/otf', wOFF: 'font/woff', wOF2: 'font/woff2' }[await file.slice(0, 4).text()];
  const type = mime ?? 'font/ttf';
  await putFile(hash, new Blob([file], { type }));
  const same = fonts.find(
    (x) =>
      x.source === 'upload' &&
      x.scope === f.scope &&
      x.family === f.family &&
      x.weight === f.weight &&
      x.style === f.style &&
      !x.standIn,
  );
  return {
    id: same?.id ?? newId(),
    ...f,
    file: { hash, bytes: file.size, mime: type, path: `files/${hash}` },
    source: 'upload',
  };
}

/** Takes these pictures out, and lists each on its slide as not drawn. Answers the numbers of those slides. */
function withoutPictures(p: Presentation, keys: ReadonlySet<string>): number[] {
  if (!keys.size) return [];
  const out = new Set<number>();
  let n = 0;
  for (const s of p.sections)
    for (const sl of s.slides) {
      n++;
      const kept = sl.objects.filter((o) => o.type !== 'image' || !keys.has(o.mediaId));
      const behind = !!sl.backgroundMediaId && keys.has(sl.backgroundMediaId);
      if (kept.length === sl.objects.length && !behind) continue;
      if (behind) delete sl.backgroundMediaId;
      sl.objects = kept;
      if (sl.pptx) {
        sl.pptx.missing = [...new Set([...(sl.pptx.missing ?? []), 'picture'])].slice(
          0,
          MISSING_LIMITS.entries,
        );
        // Still as it was imported: the hub may draw it.
        sl.pptx.digest = importDigest(sl.objects);
      }
      out.add(n);
    }
  if (p.backgroundMediaId && keys.has(p.backgroundMediaId)) delete p.backgroundMediaId;
  return [...out];
}

/**
 * The deck's clips as the upload says this browser found them (`clips`: `ClipTry` by `clipKey`; `clip:<key>`: the file made
 * of one), stored as media items into `into`. One that nobody tried is stored as it is, but for a trim nobody made.
 */
async function formClips(zip: BoundedZip, form: FormData, into: Map<string, Media>): Promise<ClipSource> {
  const sent = form.get('clips');
  const tries = new Map<string, ClipTry>();
  if (typeof sent === 'string')
    for (const c of JSON.parse(sent) as { key: string; try: ClipTry }[]) tries.set(c.key, c.try);
  const l = await library();
  const kinds = new Map<string, 'video' | 'audio' | undefined>();
  for (const part of zip.entries.keys())
    if (/^ppt\/media\//i.test(part))
      kinds.set(
        part,
        sniffMediaKind(await zip.head(part, PPTX_CLIENT_LIMITS.clipHeadBytes).catch(() => new Uint8Array(0))),
      );
  return {
    has: (part) => zip.has(part),
    kindOf: (part) => kinds.get(part),
    async store(c) {
      const key = clipKey(c.part, c.trim);
      const t = tries.get(key);
      if (t && !t.ok) throw new ClipError(t.why);
      if (!t && c.trim) throw new ClipError('nobody cut it to its part');
      const made = form.get(`clip:${key}`);
      const ext = c.part.slice(c.part.lastIndexOf('.')).toLowerCase();
      const blob =
        made instanceof Blob
          ? made
          : await zip.blob(c.part, PPTX_CLIENT_LIMITS.spillBytes, mimeOf(`clip${ext}`, ''));
      const item = await mediaFromBlob(blob, `${c.name}${ext}`, { tags: ['pptx'], kind: c.kind });
      const same = [...l.media, ...into.values()].find((x) => x.original.hash === item.original.hash);
      if (same) return { id: same.id, created: false };
      if (t?.ok) {
        if (t.width) item.width = t.width;
        if (t.height) item.height = t.height;
        item.durationMs = t.durationMs;
      }
      into.set(item.id, item);
      return {
        id: item.id,
        created: true,
        ...(t?.ok && t.trimmed ? { trimmed: t.trimmed } : {}),
        ...(t?.ok && t.silent
          ? { note: 'plays without its sound: this computer cannot play the sound’s format' }
          : {}),
      };
    },
  };
}

/**
 * The deck's scene: the one the operator's import worker sent (`clientScene`) when it is of this converter,
 * its stored fields and parsed without LibreOffice (the demo has none), else parsed here. A scene that is not
 * readable is never used. Never a split hand-over (HD-4): the demo has no split-part import.
 */
export async function demoParse(
  file: File,
  sent: FormDataEntryValue | null,
  extendBackgrounds: boolean,
): Promise<{ scene: PptxClientScene; zip: BoundedZip; fromClient: boolean }> {
  if (sent instanceof Blob && sent.size <= CLIENT_SCENE_MAX_BYTES) {
    try {
      const scene = JSON.parse(await sent.text()) as PptxClientScene;
      if (demoUsesScene(scene))
        return { scene, zip: await BoundedZip.open(zipSource(file)), fromClient: true };
    } catch {
      // not a usable scene: parsed here
    }
  }
  // HD-4: the demo has no split-part import, so a deck over 2,000 slides imports its first 2,000 (0.15.0's import).
  const parse = await parsePptxScene(file, { extendBackgrounds, libreoffice: false, split: false });
  return { scene: parse.scene, zip: parse.zip, fromClient: false };
}

/**
 * Whether the demo builds from a scene as sent: of this converter, its stored fields, parsed without LibreOffice, and
 * not for a hub that keeps heavy slides whole (`wholeSlides`, Q24.b): the service-worker demo hub answers prerender
 * off (QD1), so such a scene is parsed again here.
 */
export function demoUsesScene(scene: PptxClientScene): boolean {
  const fields = new Set(Array.isArray(scene?.m9Writes) ? scene.m9Writes : []);
  return (
    scene?.version === CONVERTER_VERSION &&
    scene.libreoffice === false &&
    scene.wholeSlides === undefined &&
    fields.size === M9_WRITES.size &&
    [...M9_WRITES].every((f) => fields.has(f)) &&
    Array.isArray(scene.listed) &&
    Array.isArray(scene.slides)
  );
}

/** The largest scene the demo reads (as a hub's bound, `clientScene.ts`). */
const CLIENT_SCENE_MAX_BYTES = 32 * 1024 * 1024;

function outputByToken(l: Lib, token: string | null) {
  return l.settings.outputs.find((o) => o.token && o.token === token);
}

let bibleText: Promise<WebProtestantText> | undefined;
/** A passage of the Bible that comes with ordo, from the site's copy of the hub's file (design/33 §6). */
async function biblePassage(url: URL): Promise<Res> {
  const ref = readTypedRef(url.searchParams.get('ref') ?? '');
  if (!ref)
    return fail(400, 'bad_request', 'That is not a passage ordo can read. Write it like “John 3:16-18”.');
  if (url.searchParams.get('translation') !== WEB_PROTESTANT) return notInDemo('Another translation');
  bibleText ??= (env.bible?.() ?? fetch(env.site('demo/web-protestant.json')))
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<WebProtestantText>;
    })
    .catch((e) => {
      bibleText = undefined;
      throw e;
    });
  const verses = webProtestantVerses(await bibleText, ref.parts);
  const reference = typedRefText(ref.parts);
  if (!verses.length) return fail(404, 'bible_none', `${reference} was not found.`);
  if (verses.length > 200)
    return fail(400, 'bible_long', `That is ${verses.length} verses. At most 200 at a time.`);
  return json({ translation: WEB_PROTESTANT, reference, verses, copyright: '', provider: 'ordo' });
}

type DeckComment = {
  id: string;
  slideId: string;
  replyTo?: string;
  name: string;
  text: string;
  at: string;
  resolvedBy?: string;
};

/** A deck's comments, as the hub answers them: every write answers the whole list. */
async function deckComments(req: Request, deck: string, id?: string): Promise<Res> {
  const key = `comments:${deck}`;
  let list = (await getDoc<DeckComment[]>(key)) ?? [];
  if (req.method === 'GET') return json(list);
  if (req.method === 'DELETE') list = list.filter((c) => c.id !== id && c.replyTo !== id);
  else {
    const b = (await req.json()) as Partial<DeckComment> & { resolved?: boolean };
    const name = b.name || 'You';
    if (req.method === 'POST')
      list = [
        ...list,
        {
          id: crypto.randomUUID(),
          slideId: String(b.slideId),
          ...(b.replyTo ? { replyTo: b.replyTo } : {}),
          name,
          text: String(b.text ?? ''),
          at: new Date().toISOString(),
        },
      ];
    else
      list = list.map((c) => {
        if (c.id !== id) return c;
        const { resolvedBy: _r, ...open } = c;
        return b.resolved ? { ...open, resolvedBy: name } : open;
      });
  }
  await putDoc(key, list);
  return json(list);
}

/** Route one API request (path after `/api/v1`). */
export async function handle(req: Request): Promise<Res> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/api\/v1/, '');
  const m = req.method;
  const seg = path.split('/').filter(Boolean);
  noRoom = undefined;
  if (env.away && !answersAway(m, path)) return notInDemo('This');
  try {
    // ---- session: one visitor, always the operator
    if (path === '/auth/me')
      return json({ role: 'operate', setupRequired: false, version: VERSION, domain: '' });
    if (path === '/auth/pins') return notInDemo('Changing the PINs');
    if (seg[0] === 'auth') return json({ ok: true });
    if (path === '/health') return json({ ok: true, demo: true, version: VERSION });
    // design/27 M9: what the server tools allow. The pages demo has no LibreOffice and no poppler-utils, but
    // it imports PowerPoint (parsed in the browser, without LibreOffice: `art` false, so what ordo cannot draw
    // is listed on its slide) and PDF files, and shows its placeholder pictures where a hub's tools would draw
    // a whole page (a picture import, 'Show original', a picture-class slide, a PDF page), so the operator
    // offers those (`importDocumentUpload`, the pptx-reference route).
    if (path === '/capabilities')
      return json(
        env.away
          ? AWAY_CAPABILITIES
          : ({
              libreoffice: { state: 'absent' },
              pdf: true,
              documents: ['pptx', 'ppsx', 'potx', 'pptm', 'pdf'],
              pptx: { pictures: true, reference: true, referencePdf: false, art: false },
              // No picture routes in the demo: pictures of heavy slides are never made here.
              prerender: { state: 'off' },
            } satisfies HubCapabilities),
      );

    // ---- the band's page (design/44)
    const band = env.away ? undefined : await bandAnswer({ library, save, getDoc, putDoc }, m, seg, req);
    if (band) return band;
    if (seg[0] === 'band') return notInDemo('This');

    // ---- the reset button

    if (path === '/demo/reset' && m === 'POST') {
      await env.clear?.();
      return json({ ok: true });
    }

    // ---- files: the visitor's own (IndexedDB), else the sample service's (on the site)
    if (seg[0] === 'files' && seg[1]) {
      // As the hub serves them (design/21): a sandboxed document that loads nothing, and an SVG downloads
      // when opened as a page, so a visitor's SVG never runs script on the demo's origin.
      const safe = (type: string): Record<string, string> => ({
        'content-type': type,
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
        ...(isSvgMime(type) ? { 'content-disposition': 'attachment' } : {}),
      });
      const own = await env.getFile(seg[1]);
      if (own) return new Response(own, { headers: safe(own.type || 'application/octet-stream') });
      const site = await fetch(env.site(`demo/files/${seg[1]}`));
      if (!site.ok) return site;
      // The site serves the sample's files without an extension: their type is the library's.
      const type = mimeOfHash(await library(), seg[1]) ?? site.headers.get('content-type');
      return new Response(site.body, {
        status: site.status,
        headers: safe(type ?? 'application/octet-stream'),
      });
    }

    const l = await library();

    // ---- live: the browser is the authority; the "hub" is always idle
    if (path === '/live') return json({ seq: 0, state: initialState() });
    if (path === '/live/summary') return json({ seq: 0, mode: 'idle', lockedPresentationIds: [] });
    if (path === '/live/events' || path === '/actions')
      return fail(503, 'no_hub', 'The demo runs the service in the browser');
    if (path === '/cache/manifest') return json({ manifestId: '', files: [] });

    // ---- output and stage windows
    if (path === '/output/config') {
      const token = req.headers.get('x-ordo-token') ?? url.searchParams.get('token');
      const out = outputByToken(l, token);
      if (!out) return fail(401, 'unauthorized', 'Unknown output token');
      const { token: _t, ...output } = out;
      const logo = l.settings.general.logoMediaId
        ? l.media.find((x) => x.id === l.settings.general.logoMediaId)
        : undefined;
      return json({
        output,
        looks: l.settings.looks,
        audio: l.settings.audio,
        general: l.settings.general,
        logo,
        motion: l.settings.motion,
        fonts: l.fonts,
      });
    }

    // ---- library
    if (path === '/library/snapshot') return json(l);
    if (seg[0] === 'settings') {
      // One visitor and nobody else: nothing to go back to that somebody else changed.
      if (seg[2] === 'revisions') return json([]);
      if (m === 'GET') return json(seg[1] ? l.settings[seg[1] as keyof Settings] : l.settings);
      if ((m === 'PUT' || m === 'PATCH') && seg[1]) {
        const key = seg[1] as SettingsKey;
        const schema = Object.hasOwn(SETTINGS_BODY, key) ? SETTINGS_BODY[key] : undefined;
        if (!schema) return fail(404, 'not_found', `Unknown setting ${key}`);
        const body = (await req.json()) as { base: unknown; value: unknown };
        let value = (
          m === 'PUT'
            ? schema.parse(body)
            : mergeById<unknown>(schema.parse(body.base), schema.parse(body.value), l.settings[key])
        ) as Settings[SettingsKey];
        if (key === 'outputs') {
          // Tokens are only changed by rotation; new outputs get a fresh one (as the hub does).
          const cur = new Map(l.settings.outputs.map((o) => [o.id, o]));
          value = (value as Output[]).map((o) => ({
            ...o,
            id: o.id || newId(),
            token: cur.get(o.id)?.token ?? newToken(),
          }));
          const ids = new Set<string>();
          for (const o of value as Output[]) {
            if (ids.has(o.id))
              return fail(400, 'bad_request', `Two screens in the list are the same one (${o.name})`);
            ids.add(o.id);
          }
        }
        await save({ ...l, settings: { ...l.settings, [key]: value } });
        return json(value);
      }
    }
    // What was changed in a service that ended (the hub's livefixes.ts). Nobody else saves here, so what the library holds
    // is what the service went live with.
    if (path === '/service-fixes' && m === 'POST') {
      const fixes = LiveFixes.parse(await req.json());
      const updatedAt = nowIso();
      const presentations = l.presentations.map((p) => {
        const d = fixes.decks.find((x) => x.id === p.id);
        const sections = d && fixedTexts(p, d.texts, p).sections;
        return sections ? { ...p, updatedAt, sections, rev: p.rev + 1 } : p;
      });
      const playlists = l.playlists.map((p) => {
        const adjusted = fixes.playlist?.id === p.id && adjustedPlaylist(p, fixes.playlist.items, p);
        return adjusted ? { ...adjusted, updatedAt, rev: p.rev + 1 } : p;
      });
      await save({ ...l, presentations, playlists });
      return json({ left: [] });
    }
    if (seg[0] === 'outputs' && seg[2] === 'token') {
      const o = l.settings.outputs.find((x) => x.id === seg[1]);
      if (!o) return fail(404, 'not_found', 'No such output');
      return json(o);
    }

    // ---- Decks (design/31): one visitor, so a slide is always theirs; comments are kept; links need a server
    if (path === '/bible')
      return json({
        configured: { esv: false, apiBible: false },
        translations: [{ id: WEB_PROTESTANT, name: WEB_PROTESTANT_NAME, by: 'ordo' }],
      });
    if (path === '/bible/credits') return json({ credits: [] });
    if (path === '/bible/passage') return biblePassage(url);
    if (seg[0] === 'bible') return notInDemo('A Bible key');
    if (seg[0] === 'shared') return notInDemo('A link to a deck');
    if (seg[0] === 'presentations' && seg[2] === 'editing') {
      const b = m === 'POST' ? ((await req.json()) as { holds?: string | null; ask?: string }) : {};
      return json({ holds: b.ask ?? b.holds ?? null, others: [], asks: [] });
    }
    if (seg[0] === 'presentations' && seg[2] === 'links')
      return m === 'GET' ? json([]) : notInDemo('A link to a deck');
    if (seg[0] === 'presentations' && seg[1] && seg[2] === 'comments')
      return deckComments(req, seg[1], seg[3]);

    if (seg[0] === 'presentations') {
      if (m === 'GET' && !seg[1]) return json(l.presentations);
      if (m === 'GET' && seg[2] === 'revisions') {
        const p = l.presentations.find((x) => x.id === seg[1]);
        if (!p) return fail(404, 'not_found', 'No such presentation');
        type StoredRevision = { rev: number; savedAt: string; savedBy?: string; title: string; json: string };
        let revs = (await getDoc<StoredRevision[]>(`revs:${seg[1]}`)) ?? [];
        if (revs.length === 0) {
          const baseSavedAt = p.createdAt ?? nowIso();
          const curSavedAt = p.updatedAt ?? baseSavedAt;
          revs = [
            {
              rev: p.rev ?? 1,
              savedAt: curSavedAt,
              savedBy: 'operator',
              title: p.title,
              json: JSON.stringify(p),
            },
          ];
          if ((p.rev ?? 1) > 1) {
            for (let r = (p.rev ?? 1) - 1; r >= 1; r--) {
              revs.push({
                rev: r,
                savedAt: baseSavedAt,
                savedBy: 'sample',
                title: `${p.title} (rev ${r})`,
                json: JSON.stringify({ ...p, rev: r }),
              });
            }
          }
          await putDoc(`revs:${seg[1]}`, revs);
        }
        if (seg[3]) {
          const targetRev = Number(seg[3]);
          const found = revs.find((r) => r.rev === targetRev);
          if (!found) return fail(404, 'not_found', 'This version no longer exists. Reload the page.');
          return json(JSON.parse(found.json) as Presentation);
        }
        return json(revs.map(({ rev, savedAt, savedBy, title }) => ({ rev, savedAt, savedBy, title })));
      }
      if (m === 'GET') {
        const p = l.presentations.find((x) => x.id === seg[1]);
        return p ? json(p) : fail(404, 'not_found', 'No such presentation');
      }
      if (m === 'POST' && !seg[1]) {
        const body = (await req.json()) as Presentation;
        const p = PresentationSchema.parse({
          ...body,
          id: body.id || newId(),
          rev: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
        if (l.presentations.some((x) => x.id === p.id))
          return fail(409, 'conflict', 'This presentation already exists');
        await save({ ...l, presentations: upsert(l.presentations, p) });
        return json(p, 201);
      }
      if (m === 'PUT' && seg[1]) {
        const body = (await req.json()) as Presentation;
        const prev = l.presentations.find((x) => x.id === seg[1]);
        if (prev && typeof body.rev === 'number' && body.rev !== prev.rev)
          return fail(409, 'conflict', 'Someone else changed this after you opened it');
        const nextRev = (prev?.rev ?? 0) + 1;
        const p = PresentationSchema.parse({
          ...body,
          id: seg[1],
          rev: nextRev,
          updatedAt: nowIso(),
        });
        await keepRevision(prev, p);
        await save({ ...l, presentations: upsert(l.presentations, p) });
        return json(p);
      }
      if (m === 'DELETE' && seg[1]) {
        const id = seg[1];
        if (!l.presentations.some((x) => x.id === id)) return fail(404, 'not_found', 'No such presentation');
        // Playlist items that showed it go with it.
        const playlists = l.playlists.map((pl) =>
          showsDeck(pl, id)
            ? {
                ...pl,
                items: pl.items.flatMap(
                  (it) => mapDecks(it, (d) => (d.presentationId === id ? undefined : d)) ?? [],
                ),
                rev: pl.rev + 1,
                updatedAt: nowIso(),
              }
            : pl,
        );
        await save({ ...l, presentations: l.presentations.filter((x) => x.id !== id), playlists });
        return noContent();
      }
      if (m === 'POST' && seg[2] === 'restore') {
        const id = seg[1];
        const targetRev = Number(seg[3]);
        const cur = l.presentations.find((x) => x.id === id);
        if (!cur) return fail(404, 'not_found', 'No such presentation');
        type StoredRevision = { rev: number; savedAt: string; savedBy?: string; title: string; json: string };
        const revs = (await getDoc<StoredRevision[]>(`revs:${id}`)) ?? [];
        const old = revs.find((r) => r.rev === targetRev);
        if (!old) return fail(404, 'not_found', 'This version no longer exists. Reload the page.');
        const restored = JSON.parse(old.json) as Presentation;
        const nextRev = (cur.rev ?? 0) + 1;
        const p = PresentationSchema.parse({
          ...restored,
          id,
          rev: nextRev,
          updatedAt: nowIso(),
        });
        revs.unshift({
          rev: p.rev,
          savedAt: p.updatedAt ?? nowIso(),
          savedBy: 'operator (restored)',
          title: p.title,
          json: JSON.stringify(p),
        });
        await putDoc(`revs:${id}`, revs.slice(0, 50));
        await save({ ...l, presentations: upsert(l.presentations, p) });
        return json(p);
      }
      if (m === 'POST' && seg[4] === 'make-editable') return notInDemo('Making an imported slide editable');
      if (seg[2] === 'pptx-reference' && m === 'POST') {
        const p = l.presentations.find((x) => x.id === seg[1]);
        if (!p) return fail(404, 'not_found', 'No such presentation');
        const fallbacks = await ensureDemoFallbackMedia(l);
        const body = (await req.json().catch(() => ({}))) as { showPicture?: string[] };
        for (const sec of p.sections) {
          for (const sl of sec.slides) {
            if (!sl.pptx) continue;
            sl.pptx.refMediaId = fallbacks.full.id;
            if (body.showPicture && (body.showPicture.length === 0 || body.showPicture.includes(sl.id))) {
              sl.pptx.show = 'picture';
            }
          }
        }
        p.rev = (p.rev ?? 0) + 1;
        p.updatedAt = nowIso();
        await save({ ...fallbacks.nextLib, presentations: upsert(fallbacks.nextLib.presentations, p) });
        return json(
          await saveJob(job('pptx-reference', { presentationId: p.id }, ['Show original in demo'])),
          202,
        );
      }
      if (seg[2] === 'pptx-reimport') {
        const p = l.presentations.find((x) => x.id === seg[1]);
        if (!p) return fail(404, 'not_found', 'No such presentation');
        if (m === 'GET') {
          return json({
            presentationId: p.id,
            fileId: p.source?.fileId ?? '',
            slides: p.sections.flatMap((s) =>
              s.slides.map((sl, i) => ({
                slideId: sl.id,
                number: i + 1,
                kind: sl.pptx ? 'native' : 'other',
                action: 'regenerate',
                userObjects: sl.objects.filter((o) => !importedObject(o)).length,
              })),
            ),
          });
        }
        if (m === 'POST') {
          return json(
            await saveJob(job('pptx-reimport', { presentationId: p.id, rev: p.rev }, ['Re-import in demo'])),
            202,
          );
        }
      }
    }

    if (seg[0] === 'playlists') {
      if (m === 'GET' && !seg[1]) return json(l.playlists);
      if (m === 'GET') {
        const p = l.playlists.find((x) => x.id === seg[1]);
        return p ? json(p) : fail(404, 'not_found', 'No such playlist');
      }
      if (m === 'POST' || m === 'PUT') {
        const body = (await req.json()) as Playlist;
        const id = seg[1] ?? body.id ?? newId();
        const prev = l.playlists.find((x) => x.id === id);
        if (seg[2] === 'folder') {
          const { folderId } = body as { folderId?: string | null };
          if (!prev) return fail(404, 'not_found', 'No such playlist');
          if (folderId && !l.playlistFolders?.some((f) => f.id === folderId))
            return fail(404, 'not_found', 'No such folder');
          const filed = { ...prev, folderId: folderId ?? undefined };
          await save({ ...l, playlists: upsert(l.playlists, filed) });
          return json(filed);
        }
        // Where it is filed is not a part of what is saved, as on the hub.
        const p = PlaylistSchema.parse({
          ...body,
          folderId: prev?.folderId,
          id,
          rev: (prev?.rev ?? 0) + 1,
          updatedAt: nowIso(),
        });
        await save({ ...l, playlists: upsert(l.playlists, p) });
        return json(p, m === 'POST' ? 201 : 200);
      }
      if (m === 'DELETE' && seg[1]) {
        if (!l.playlists.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such playlist');
        await save({ ...l, playlists: l.playlists.filter((x) => x.id !== seg[1]) });
        return noContent();
      }
    }

    if (seg[0] === 'themes') {
      if (m === 'GET' && !seg[1]) return json(l.themes.length ? l.themes : [DEFAULT_THEME]);
      if (m === 'GET' && seg[2] === 'revisions') {
        const theme = l.themes.find((x) => x.id === seg[1]) ?? DEFAULT_THEME;
        if (seg[3]) return json(theme);
        return json([
          {
            rev: theme.rev ?? 1,
            savedAt: (theme as { updatedAt?: string }).updatedAt ?? nowIso(),
            savedBy: 'operator',
            title: theme.name,
          },
        ]);
      }
      if (m === 'POST' && seg[2] === 'restore') {
        const theme = l.themes.find((x) => x.id === seg[1]) ?? DEFAULT_THEME;
        const restored = { ...theme, rev: (theme.rev ?? 1) + 1, updatedAt: nowIso() };
        await save({ ...l, themes: upsert(l.themes, restored) });
        return json(restored);
      }
      if (m === 'GET') return json(l.themes.find((x) => x.id === seg[1]) ?? DEFAULT_THEME);
      if (m === 'POST' || m === 'PUT') {
        const body = (await req.json()) as Theme;
        const prev = l.themes.find((x) => x.id === (seg[1] ?? body.id));
        const t = ThemeSchema.parse({
          ...body,
          id: seg[1] ?? body.id ?? newId(),
          rev: m === 'POST' ? 1 : (prev?.rev ?? 0) + 1,
          updatedAt: nowIso(),
        });
        if (m === 'POST' && l.themes.some((x) => x.id === t.id))
          return fail(409, 'conflict', 'This theme already exists');
        await save({ ...l, themes: upsert(l.themes, t) });
        return json(t, m === 'POST' ? 201 : 200);
      }
      if (m === 'DELETE' && seg[1]) {
        if (seg[1] === DEFAULT_THEME.id) return fail(409, 'conflict', 'The default theme cannot be deleted');
        if (!l.themes.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such theme');
        await save({ ...l, themes: l.themes.filter((x) => x.id !== seg[1]) });
        return noContent();
      }
    }

    if (seg[0] === 'playlist-folders') {
      const folders = l.playlistFolders ?? [];
      if (m === 'GET') return json(folders);
      if (seg[1] && !folders.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such folder');
      if (m === 'DELETE' && seg[1]) {
        await save({ ...l, ...withoutFolder(l, seg[1]) });
        return noContent();
      }
      const body = (await req.json()) as { id?: string; name?: string; parentId?: string };
      const name = String(body.name ?? '')
        .trim()
        .slice(0, 200);
      if (!name) return fail(400, 'bad_request', 'name: required');
      const f = {
        id: seg[1] ?? body.id ?? newId(),
        name,
        ...(body.parentId ? { parentId: body.parentId } : {}),
      };
      const next = withFolder(folders, f);
      if (typeof next === 'string') return fail(409, 'conflict', next);
      await save({ ...l, playlistFolders: next });
      return json(f, m === 'POST' ? 201 : 200);
    }

    if (seg[0] === 'folders') {
      if (m === 'GET') return json(l.folders);
      if (m === 'DELETE' && seg[1]) {
        if (!l.folders.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such folder');
        await save({ ...l, folders: l.folders.filter((x) => x.id !== seg[1]) });
        return noContent();
      }
      if (m !== 'POST' && m !== 'PUT') return fail(404, 'not_found', `${m} ${path} is not part of the demo`);
      const body = (await req.json()) as { id?: string; name: string; parentId?: string };
      const f = {
        id: seg[1] ?? body.id ?? newId(),
        name: String(body.name ?? 'Folder').slice(0, 200),
        parentId: body.parentId,
      };
      await save({ ...l, folders: upsert(l.folders, f) });
      return json(f, m === 'POST' ? 201 : 200);
    }

    if (seg[0] === 'media') {
      if (m === 'GET' && !seg[1]) return json(l.media);
      if (m === 'GET') {
        const x = l.media.find((y) => y.id === seg[1]);
        return x ? json(x) : fail(404, 'not_found', 'No such media');
      }
      if (m === 'POST' && !seg[1]) {
        const form = await req.formData();
        const files = form.getAll('file').filter((f): f is File => f instanceof File);
        if (!files.length) return fail(400, 'bad_request', 'No file in the upload');
        const rasters = form.getAll('raster').filter((f): f is File => f instanceof File);
        if (rasters.length && (rasters.length > 1 || files.length > 1))
          return fail(400, 'bad_request', 'A still picture comes with exactly one file');
        const posters = form.getAll('poster').filter((f): f is File => f instanceof File);
        const posInt = (k: string): number | undefined => {
          const v = Number(form.get(k));
          return Number.isFinite(v) && v > 0 ? Math.round(v) : undefined;
        };
        const formWidth = files.length === 1 ? posInt('width') : undefined;
        const formHeight = files.length === 1 ? posInt('height') : undefined;
        const formDurationMs = files.length === 1 ? posInt('durationMs') : undefined;
        const isBackground = form.get('isBackground') === 'true' || form.get('isBackground') === '1';
        const recipe = form.get('generated');
        const generated = typeof recipe === 'string' ? GeneratedSpec.parse(JSON.parse(recipe)) : undefined;
        const timer = form.get('countdown');
        const countdown = typeof timer === 'string' ? CountdownSpec.parse(JSON.parse(timer)) : undefined;
        const out: Media[] = [];
        let media = l.media;
        for (const f of files) {
          let item = await mediaFromBlob(f, f.name, {
            isBackground,
            ...(generated ? { generated } : {}),
            ...(countdown ? { countdown } : {}),
          });
          const title = files.length === 1 && String(form.get('name') ?? '').trim();
          if (title) item = { ...item, name: title.slice(0, 200) };
          if (rasters[0]) {
            try {
              item = await withRaster(item, f, rasters[0]);
            } catch (e) {
              return fail(400, 'bad_raster', `${f.name}: ${(e as Error).message}`);
            }
          }
          if (item.kind === 'video') {
            if (posters[0] && files.length === 1 && posters[0].size > 0) {
              const pMime = posters[0].type || 'image/jpeg';
              const pHash = await sha256(posters[0]);
              await putFile(pHash, new Blob([posters[0]], { type: pMime }));
              item = {
                ...item,
                poster: { hash: pHash, bytes: posters[0].size, mime: pMime, path: `files/${pHash}` },
              };
            }
            if (formWidth && !item.width) item = { ...item, width: formWidth };
            if (formHeight && !item.height) item = { ...item, height: formHeight };
            if (formDurationMs && !item.durationMs) item = { ...item, durationMs: formDurationMs };
          }
          const same = media.find((x) => x.original.hash === item.original.hash);
          if (same) {
            if (
              (!same.poster && item.poster) ||
              (!same.width && item.width) ||
              (!same.height && item.height) ||
              (!same.durationMs && item.durationMs)
            ) {
              const patched: Media = {
                ...same,
                poster: same.poster ?? item.poster,
                width: same.width ?? item.width,
                height: same.height ?? item.height,
                durationMs: same.durationMs ?? item.durationMs,
                rev: same.rev + 1,
                updatedAt: nowIso(),
              };
              media = upsert(media, patched);
              out.push(patched);
            } else {
              out.push(same);
            }
          } else {
            media = [...media, item];
            out.push(item);
          }
        }
        await save({ ...l, media });
        return json(out.length === 1 ? out[0] : out, 201);
      }
      if (m === 'PUT' && seg[1]) {
        const patch = (await req.json()) as Partial<Media>;
        const prev = l.media.find((x) => x.id === seg[1]);
        if (!prev) return fail(404, 'not_found', 'No such media');
        const next: Media = {
          ...prev,
          ...patch,
          id: prev.id,
          original: prev.original,
          rev: prev.rev + 1,
          updatedAt: nowIso(),
        };
        await save({ ...l, media: upsert(l.media, next) });
        return json(next);
      }
      if (m === 'DELETE' && seg[1]) {
        const x = l.media.find((y) => y.id === seg[1]);
        if (!x) return fail(404, 'not_found', 'No such media');
        const media = l.media.filter((y) => y.id !== x.id);
        await save({ ...l, media });
        // The visitor's own file goes too, unless another item still uses it (the sample's live on the site).
        for (const h of new Set([x.original.hash, x.delivery?.hash, x.poster?.hash])) {
          if (!h || env.isSeed(h)) continue;
          if (media.some((y) => y.original.hash === h || y.delivery?.hash === h || y.poster?.hash === h))
            continue;
          await deleteFile(h);
        }
        return noContent();
      }
      if (m === 'POST' && seg[2] === 'retry') return notInDemo('Retrying media processing');
      if (seg[1] === 'uploads') return notInDemo('Resumable uploads');
    }

    if (seg[0] === 'fonts') {
      if (m === 'GET' && !seg[1]) return json(l.fonts as Font[]);
      if (seg[1] === 'google' && seg[2] === 'search') return json([]);
      if (m === 'DELETE' && seg[1]) {
        const f = (l.fonts as Font[]).find((x) => x.id === seg[1]);
        if (!f) return fail(404, 'not_found', 'No such font');
        await save({ ...l, fonts: l.fonts.filter((x) => x.id !== seg[1]) });
        if (!env.isSeed(f.file.hash)) await deleteFile(f.file.hash);
        return noContent();
      }
      if (env.away && m === 'POST' && seg[1] === 'upload') {
        const form = await req.formData();
        const f = form.get('file');
        if (!(f instanceof File)) return fail(400, 'bad_request', 'No font file in the upload');
        const face = await faceOfFile(f, f.name);
        if (!face) return fail(415, 'unsupported_font', `${f.name}: not a TTF, OTF, WOFF or WOFF2 font`);
        const asked = form.get('family');
        const family = (typeof asked === 'string' && asked.trim()) || face.family;
        const font = await storedFont(l.fonts as Font[], f, {
          family,
          weight: face.weight,
          style: face.style,
        });
        await save({ ...l, fonts: upsert(l.fonts as Font[], font) });
        return json([font], 201);
      }
      return notInDemo('Adding fonts');
    }

    // ---- imports
    if (path === '/import/songselect' && m === 'POST') {
      let text = '';
      let title: string | undefined;
      if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
        const form = await req.formData();
        const f = form.get('file');
        if (f instanceof File) text = await f.text();
        title = (form.get('title') as string | null) ?? undefined;
      } else {
        const b = (await req.json()) as { text?: string; title?: string };
        text = b.text ?? '';
        title = b.title;
      }
      if (!text.trim()) return fail(400, 'bad_request', 'No lyrics text');
      const p = parseSongFile(text, { title, linesPerSlide: l.settings.general.defaultLinesPerSlide });
      if (!p.sections.length) return fail(400, 'bad_request', 'No lyric sections found');
      const saved = PresentationSchema.parse({ ...p, rev: 1, createdAt: nowIso(), updatedAt: nowIso() });
      await save({ ...l, presentations: upsert(l.presentations, saved) });
      return json(saved, 201);
    }
    if (path === '/import/pro7' && m === 'POST') {
      if (!(req.headers.get('content-type') ?? '').includes('multipart/form-data'))
        return notInDemo('Importing from a folder on the NAS');
      const form = await req.formData();
      const f = form.get('file');
      if (!(f instanceof File)) return fail(400, 'bad_request', 'No file');
      const existing = form.get('existing') ?? 'keep';
      if (existing !== 'keep' && existing !== 'overwrite')
        return fail(400, 'bad_request', 'existing: keep or overwrite');
      return json(await importPro7Upload(f, existing), 202);
    }
    if (path === '/import/document' && m === 'POST') {
      const form = await req.formData();
      const f = form.get('file');
      if (!(f instanceof File)) return fail(400, 'bad_request', 'No file');
      return json(await importDocumentUpload(f, form), 202);
    }

    if (seg[0] === 'jobs') {
      const jobs = (await getDoc<Job[]>('jobs')) ?? [];
      if (!seg[1]) return json(jobs);
      const j = jobs.find((x) => x.id === seg[1]);
      return j ? json(j) : fail(404, 'not_found', 'No such job');
    }

    if (seg[0] === 'backup') return notInDemo('Backups');
    if (seg[0] === 'diagnostics') return notInDemo('The diagnostics export');
    return fail(404, 'not_found', `${m} ${path} is not part of the demo`);
  } catch (e) {
    if (e instanceof NeedsHub) return notInDemo(e.message);
    if (e instanceof ZodError) return fail(400, 'bad_request', invalid(e));
    // `req.json()` on a body that is not JSON.
    if (e instanceof SyntaxError) return fail(400, 'bad_request', `Invalid body: ${e.message}`);
    if ((e as Error)?.name === 'QuotaExceededError')
      return fail(
        507,
        'no_room',
        'This computer’s disk is full, so nothing of it was kept. Delete something large, then try again.',
      );
    return fail(500, 'internal', (e as Error).message);
  }
}
