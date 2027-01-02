import { ApiFailure, type LocalTransport } from '@ordo/client';
import {
  type Font,
  isSvgMime,
  type Media,
  newId,
  pngSize,
  Presentation as PresentationSchema,
  type Presentation,
  readTypedRef,
  svgRasterProblem,
  typedRefText,
  WEB_PROTESTANT,
  WEB_PROTESTANT_NAME,
  type WebProtestantText,
  webProtestantVerses,
} from '@ordo/domain';
import type { Folder, HubCapabilities, Job } from '@ordo/protocol';
import { controller } from '../../services/controller.ts';
import { upsertLocal } from '../../state/library.ts';
import {
  guestFileUrl,
  guestSnapshotFromDoc,
  hydrateGuestBlobUrls,
  isSafeGuestMime,
  loadGuestDoc,
  putGuestFile,
  saveGuestDoc,
} from './store.ts';

const nowIso = () => new Date().toISOString();

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const out = list.slice();
  out[i] = item;
  return out;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

function mimeOf(name: string, given: string): string {
  if (given && given !== 'application/octet-stream') return given;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return MIME_BY_EXT[ext] ?? given ?? 'application/octet-stream';
}

function mediaKindOf(mime: string): Media['kind'] {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'image';
}

const GUEST_CAPABILITIES: HubCapabilities = {
  libreoffice: { state: 'absent' },
  pdf: false,
  documents: ['pptx', 'ppsx', 'potx', 'pptm'],
  pptx: { pictures: false, reference: false, referencePdf: false, art: false },
  prerender: { state: 'off' },
};

const syntheticJobs = new Map<string, Job>();
let bibleTextPromise: Promise<WebProtestantText | undefined> | undefined;

async function loadWebProtestant(): Promise<WebProtestantText | undefined> {
  if (bibleTextPromise) return bibleTextPromise;
  bibleTextPromise = (async () => {
    try {
      const r = await fetch('/bible/web-protestant.json');
      if (!r.ok) return undefined;
      return (await r.json()) as WebProtestantText;
    } catch {
      return undefined;
    }
  })();
  return bibleTextPromise;
}

function parseRoute(path: string): { clean: string; query: URLSearchParams } {
  const q = path.indexOf('?');
  const clean = q >= 0 ? path.slice(0, q) : path;
  const query = new URLSearchParams(q >= 0 ? path.slice(q + 1) : '');
  return { clean, query };
}

function bodyJson(init?: RequestInit & { json?: unknown }): unknown {
  if (init?.json !== undefined) return init.json;
  if (typeof init?.body === 'string' && init.body) {
    try {
      return JSON.parse(init.body);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function handleMediaUpload(form: FormData, onProgress?: (frac: number) => void): Promise<Media> {
  const file = form.get('file');
  if (!(file instanceof Blob)) throw new ApiFailure(400, 'bad_request', 'Missing media file.');
  const fileName = file instanceof File ? file.name : String(form.get('name') ?? 'media');
  const rawMime = mimeOf(fileName, file.type);
  const name = String(form.get('name') ?? fileName.replace(/\.[^.]+$/, '')).trim() || 'Media';
  const loop = form.get('loop') === 'true' || form.get('loop') === '1';
  const isBackground = form.get('isBackground') === 'true' || form.get('isBackground') === '1';

  onProgress?.(0.3);
  let stored: { hash: string; bytes: number };
  let finalMime = rawMime;
  let width: number | undefined;
  let height: number | undefined;

  if (isSvgMime(rawMime) || /\.svg$/i.test(fileName)) {
    const raster = form.get('raster');
    if (!(raster instanceof Blob)) {
      throw new ApiFailure(400, 'svg_raster_required', 'SVG files must be rasterized to PNG in Guest Mode.');
    }
    const pngBytes = new Uint8Array(await raster.arrayBuffer());
    const dim = pngSize(pngBytes);
    if (!dim) throw new ApiFailure(400, 'invalid_svg', 'Could not verify rasterized SVG PNG.');
    const prob = svgRasterProblem({}, dim);
    if (prob) throw new ApiFailure(400, 'invalid_svg', prob);
    width = dim.width;
    height = dim.height;
    finalMime = 'image/png';
    stored = await putGuestFile(new Blob([pngBytes], { type: 'image/png' }), 'image/png');
  } else {
    if (!isSafeGuestMime(rawMime)) {
      throw new ApiFailure(400, 'unsupported_media', `Unsupported file type in Guest Mode (${rawMime}).`);
    }
    stored = await putGuestFile(file, rawMime);
  }

  let posterRef: Media['poster'];
  const poster = form.get('poster');
  if (poster instanceof Blob && poster.size > 0) {
    const pMime = poster.type || 'image/jpeg';
    if (isSafeGuestMime(pMime)) {
      const pStored = await putGuestFile(poster, pMime);
      posterRef = { hash: pStored.hash, bytes: pStored.bytes, mime: pMime, path: pStored.hash };
    }
  }

  const wField = Number(form.get('width'));
  const hField = Number(form.get('height'));
  const dField = Number(form.get('durationMs'));
  if (!width && Number.isFinite(wField) && wField > 0) width = Math.round(wField);
  if (!height && Number.isFinite(hField) && hField > 0) height = Math.round(hField);
  const durationMs = Number.isFinite(dField) && dField > 0 ? Math.round(dField) : undefined;

  const ref = { hash: stored.hash, bytes: stored.bytes, mime: finalMime, path: stored.hash };
  const media: Media = {
    id: newId(),
    rev: 1,
    name,
    kind: mediaKindOf(finalMime),
    state: 'ready',
    original: ref,
    delivery: ref,
    ...(posterRef ? { poster: posterRef } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(durationMs ? { durationMs } : {}),
    tags: [],
    loop,
    isBackground,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  const doc = await loadGuestDoc();
  const next = await saveGuestDoc({ ...doc, media: upsert(doc.media, media) });
  upsertLocal('media', media);
  controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
  onProgress?.(1);
  return media;
}

async function handleFontUpload(form: FormData, onProgress?: (frac: number) => void): Promise<Font> {
  const file = form.get('file');
  if (!(file instanceof Blob)) throw new ApiFailure(400, 'bad_request', 'Missing font file.');
  const fileName = file instanceof File ? file.name : 'font.ttf';
  const mime = mimeOf(fileName, file.type);
  if (!isSafeGuestMime(mime)) {
    throw new ApiFailure(400, 'unsupported_font', 'Unsupported font file in Guest Mode.');
  }
  onProgress?.(0.4);
  const stored = await putGuestFile(file, mime);
  const family = String(form.get('family') ?? fileName.replace(/\.[^.]+$/, '')).trim() || 'Custom Font';
  const weight = Number(form.get('weight')) || 400;
  const style = form.get('style') === 'italic' ? 'italic' : 'normal';
  const font: Font = {
    id: newId(),
    family,
    weight,
    style,
    source: 'upload',
    file: { hash: stored.hash, bytes: stored.bytes, mime, path: stored.hash },
  };
  const doc = await loadGuestDoc();
  const next = await saveGuestDoc({ ...doc, fonts: upsert(doc.fonts, font) });
  upsertLocal('fonts', font);
  controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
  onProgress?.(1);
  return font;
}

async function handleDocumentImport(form: FormData, onProgress?: (frac: number) => void): Promise<Job> {
  const file = form.get('file');
  if (!(file instanceof File)) throw new ApiFailure(400, 'bad_request', 'Missing PowerPoint file.');
  if (!/\.(pptx|ppsx|potx|pptm)$/i.test(file.name)) {
    throw new ApiFailure(
      400,
      'guest_unsupported_format',
      'PDF and ProPresenter import require signing in to the hub. Guest Mode imports .pptx and .ordo files.',
    );
  }
  const sceneRaw = form.get('clientScene');
  if (typeof sceneRaw !== 'string' || !sceneRaw) {
    throw new ApiFailure(
      400,
      'missing_client_scene',
      'PowerPoint could not be parsed in this browser right now. End any active show and try again.',
    );
  }
  onProgress?.(0.35);
  const { assemblePptxScene, remapMediaIds } = await import('@ordo/importers');
  const parse = JSON.parse(sceneRaw);
  const doc = await loadGuestDoc();
  const parsed = await assemblePptxScene(parse, file, {
    fileName: file.name,
    libraryFamilies: doc.fonts.map((f) => f.family),
  });
  onProgress?.(0.7);

  const newMedia: Media[] = [];
  const mediaIdMap = new Map<string, string>();
  for (const [key, pic] of parsed.pictures) {
    const mime = mimeOf(pic.name, pic.mime);
    if (!isSafeGuestMime(mime)) continue;
    const stored = await putGuestFile(new Blob([new Uint8Array(pic.bytes)], { type: mime }), mime);
    const ref = { hash: stored.hash, bytes: stored.bytes, mime, path: stored.hash };
    const id = newId();
    mediaIdMap.set(key, id);
    newMedia.push({
      id,
      rev: 1,
      name: pic.name,
      kind: mediaKindOf(mime),
      state: 'ready',
      original: ref,
      delivery: ref,
      tags: [],
      loop: false,
      isBackground: false,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
  }

  const folderId = typeof form.get('folderId') === 'string' ? String(form.get('folderId')) : undefined;
  const remapped = remapMediaIds(parsed.presentation, mediaIdMap);
  const pres = PresentationSchema.parse({
    ...remapped,
    id: newId(),
    rev: 1,
    ...(folderId ? { folderId } : {}),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    archived: false,
  });

  const next = await saveGuestDoc({
    ...doc,
    media: [...doc.media, ...newMedia],
    presentations: upsert(doc.presentations, pres),
  });
  for (const m of newMedia) upsertLocal('media', m);
  upsertLocal('presentations', pres);
  controller()?.core.seedLibrary(guestSnapshotFromDoc(next));

  const job: Job = {
    id: newId(),
    kind: 'import.document',
    state: 'done',
    progress: 1,
    log: [],
    result: {
      presentationId: pres.id,
      title: pres.title,
      slides: pres.sections.reduce((n, s) => n + s.slides.length, 0),
      approximated: 0,
      missingFonts: [],
    },
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  syntheticJobs.set(job.id, job);
  onProgress?.(1);
  return job;
}

/** Build the LocalTransport instance for browser-local Guest Decks. */
export async function createGuestTransport(): Promise<{
  transport: LocalTransport;
  snapshot: () => Promise<ReturnType<typeof guestSnapshotFromDoc>>;
}> {
  await hydrateGuestBlobUrls();
  const snapshot = async () => guestSnapshotFromDoc(await loadGuestDoc());

  const transport: LocalTransport = {
    fileUrl: (hash) => guestFileUrl(hash),
    upload: async <T>(path: string, form: FormData, onProgress?: (frac: number) => void): Promise<T> => {
      const { clean } = parseRoute(path);
      if (clean === '/media') return (await handleMediaUpload(form, onProgress)) as T;
      if (clean === '/fonts/upload') return (await handleFontUpload(form, onProgress)) as T;
      if (clean === '/import/document') return (await handleDocumentImport(form, onProgress)) as T;
      throw new ApiFailure(501, 'guest_unavailable', 'Sign in to use this feature.');
    },
    api: async <T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const { clean, query } = parseRoute(path);

      if (clean === '/library/snapshot' && method === 'GET') {
        return (await snapshot()) as T;
      }
      if (clean === '/capabilities' && method === 'GET') {
        return GUEST_CAPABILITIES as T;
      }
      if (clean === '/jobs' && method === 'GET') {
        return [...syntheticJobs.values()] as T;
      }
      const jobMatch = /^\/jobs\/([^/]+)$/.exec(clean);
      if (jobMatch && method === 'GET') {
        const j = syntheticJobs.get(decodeURIComponent(jobMatch[1]!));
        if (!j) throw new ApiFailure(404, 'not_found', 'Job not found.');
        return j as T;
      }

      // Presentations CRUD + single-slide save
      if (clean === '/presentations' && method === 'POST') {
        const raw = bodyJson(init) as Partial<Presentation>;
        const pres = PresentationSchema.parse({
          ...raw,
          id: raw?.id || newId(),
          rev: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
        const doc = await loadGuestDoc();
        const next = await saveGuestDoc({ ...doc, presentations: upsert(doc.presentations, pres) });
        controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
        return pres as T;
      }
      const slideMatch = /^\/presentations\/([^/]+)\/slides\/([^/]+)$/.exec(clean);
      if (slideMatch && method === 'PUT') {
        const id = decodeURIComponent(slideMatch[1]!);
        const slideId = decodeURIComponent(slideMatch[2]!);
        const body = bodyJson(init) as { slide?: Presentation['sections'][number]['slides'][number] };
        const doc = await loadGuestDoc();
        const cur = doc.presentations.find((p) => p.id === id);
        if (!cur) throw new ApiFailure(404, 'not_found', 'Deck not found.');
        if (!body?.slide) throw new ApiFailure(400, 'bad_request', 'Missing slide body.');
        const updated = PresentationSchema.parse({
          ...cur,
          rev: cur.rev + 1,
          updatedAt: nowIso(),
          sections: cur.sections.map((sec) => ({
            ...sec,
            slides: sec.slides.map((sl) => (sl.id === slideId ? body.slide! : sl)),
          })),
        });
        const next = await saveGuestDoc({ ...doc, presentations: upsert(doc.presentations, updated) });
        controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
        return updated as T;
      }
      const revMatch = /^\/presentations\/([^/]+)\/revisions$/.exec(clean);
      if (revMatch && method === 'GET') {
        return [] as T;
      }
      // Left as it was made (design/50 §4.1); there is no trash in a browser.
      const discardMatch = /^\/presentations\/([^/]+)\/discard$/.exec(clean);
      if (discardMatch && method === 'POST') {
        const id = decodeURIComponent(discardMatch[1]!);
        const doc = await loadGuestDoc();
        const found = doc.presentations.find((p) => p.id === id);
        if (!found) throw new ApiFailure(404, 'not_found', 'Deck not found.');
        if (found.rev !== 1) return { kept: true } as T;
        const next = await saveGuestDoc({
          ...doc,
          presentations: doc.presentations.filter((p) => p.id !== id),
        });
        controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
        return { kept: false } as T;
      }
      const presMatch = /^\/presentations\/([^/]+)$/.exec(clean);
      if (presMatch) {
        const id = decodeURIComponent(presMatch[1]!);
        const doc = await loadGuestDoc();
        if (method === 'GET') {
          const found = doc.presentations.find((p) => p.id === id);
          if (!found) throw new ApiFailure(404, 'not_found', 'Deck not found.');
          return found as T;
        }
        if (method === 'PUT') {
          const raw = bodyJson(init) as Partial<Presentation>;
          const cur = doc.presentations.find((p) => p.id === id);
          const updated = PresentationSchema.parse({
            ...cur,
            ...raw,
            id,
            rev: (cur?.rev ?? 0) + 1,
            createdAt: cur?.createdAt ?? nowIso(),
            updatedAt: nowIso(),
          });
          const next = await saveGuestDoc({ ...doc, presentations: upsert(doc.presentations, updated) });
          controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
          return updated as T;
        }
        if (method === 'DELETE') {
          const next = await saveGuestDoc({
            ...doc,
            presentations: doc.presentations.filter((p) => p.id !== id),
          });
          controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
          return undefined as T;
        }
      }

      // Folders CRUD
      if (clean === '/folders' && method === 'POST') {
        const body = bodyJson(init) as { name?: string; parentId?: string };
        const name = (body?.name ?? '').trim();
        if (!name) throw new ApiFailure(400, 'bad_request', 'Folder name is required.');
        const folder: Folder = {
          id: newId(),
          name,
          ...(body?.parentId ? { parentId: body.parentId } : {}),
        };
        const doc = await loadGuestDoc();
        const next = await saveGuestDoc({ ...doc, folders: upsert(doc.folders, folder) });
        controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
        return folder as T;
      }
      const folderMatch = /^\/folders\/([^/]+)$/.exec(clean);
      if (folderMatch) {
        const id = decodeURIComponent(folderMatch[1]!);
        const doc = await loadGuestDoc();
        if (method === 'PUT') {
          const body = bodyJson(init) as Partial<Folder>;
          const cur = doc.folders.find((f) => f.id === id);
          if (!cur) throw new ApiFailure(404, 'not_found', 'Folder not found.');
          const updated: Folder = { ...cur, ...body, id };
          const next = await saveGuestDoc({ ...doc, folders: upsert(doc.folders, updated) });
          controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
          return updated as T;
        }
        if (method === 'DELETE') {
          const next = await saveGuestDoc({
            ...doc,
            folders: doc.folders.filter((f) => f.id !== id),
            presentations: doc.presentations.map((p) =>
              p.folderId === id ? { ...p, folderId: undefined } : p,
            ),
          });
          controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
          return undefined as T;
        }
      }

      // Media update/delete
      const mediaMatch = /^\/media\/([^/]+)$/.exec(clean);
      if (mediaMatch) {
        const id = decodeURIComponent(mediaMatch[1]!);
        const doc = await loadGuestDoc();
        if (method === 'PUT') {
          const patch = bodyJson(init) as Partial<Media>;
          const cur = doc.media.find((m) => m.id === id);
          if (!cur) throw new ApiFailure(404, 'not_found', 'Media not found.');
          const updated: Media = { ...cur, ...patch, id, rev: cur.rev + 1, updatedAt: nowIso() };
          const next = await saveGuestDoc({ ...doc, media: upsert(doc.media, updated) });
          controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
          return updated as T;
        }
        if (method === 'DELETE') {
          const next = await saveGuestDoc({ ...doc, media: doc.media.filter((m) => m.id !== id) });
          controller()?.core.seedLibrary(guestSnapshotFromDoc(next));
          return undefined as T;
        }
      }

      // Offline WEB-P Bible lookup
      if (clean === '/bible' && method === 'GET') {
        const text = await loadWebProtestant();
        return {
          configured: { esv: false, apiBible: false },
          translations: text ? [{ id: WEB_PROTESTANT, name: WEB_PROTESTANT_NAME }] : [],
        } as T;
      }
      if (clean === '/bible/credits' && method === 'GET') {
        return {
          translations: [
            {
              id: WEB_PROTESTANT,
              name: WEB_PROTESTANT_NAME,
              copyright: 'Public Domain (World English Bible, Protestant Edition).',
            },
          ],
        } as T;
      }
      if (clean === '/bible/passage' && method === 'GET') {
        const text = await loadWebProtestant();
        if (!text) throw new ApiFailure(503, 'bible_unavailable', 'Bible text is not available offline.');
        const q = query.get('q') ?? '';
        const parsed = readTypedRef(q);
        if (!parsed) throw new ApiFailure(400, 'invalid_ref', 'Could not read that Bible reference.');
        const verses = webProtestantVerses(text, parsed.parts);
        if (!verses.length) throw new ApiFailure(404, 'not_found', 'Passage not found.');
        return {
          reference: typedRefText(parsed.parts),
          translation: WEB_PROTESTANT,
          verses,
        } as T;
      }

      throw new ApiFailure(501, 'guest_unavailable', 'Sign in to use this feature.');
    },
  };

  return { transport, snapshot };
}
