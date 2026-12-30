/** PowerPoint and PDF files, imported in the browser. */
import {
  type Font,
  isSvgMime,
  type Media,
  newId,
  type Presentation,
  Presentation as PresentationSchema,
  MISSING_LIMITS,
} from '@ordo/domain';
import {
  assemblePptxScene,
  BoundedZip,
  CONVERTER_VERSION,
  M9_WRITES,
  type PptxClientScene,
  parsePptxScene,
  PRO7_MEDIA_PREFIX,
  remapMediaIds,
  zipSource,
} from '@ordo/importers';
import { importDigest } from '@ordo/importers/pptx-core.ts';
import { ClipError, type ClipSource, type ClipTry } from '@ordo/importers/pptx-clips.ts';
import { PPTX_CLIENT_LIMITS, sniffMediaKind } from '@ordo/importers/pptx-client.ts';
import { clipKey } from '@ordo/pptx-scene/media.ts';
import type { Job } from '@ordo/protocol';
import { ensureDemoFallbackMedia } from './answerDecks.ts';
import { NeedsHub, env, job, library, nowIso, putFile, save, saveJob, sha256, upsert } from './env.ts';
import { mediaFromBlob, mimeOf } from './mediaFiles.ts';

/** Media references whose file was not in the import stay as placeholders: drop them, as the hub does. */
export function stripPlaceholders(p: Presentation): void {
  const bad = (id?: string) => !!id && id.startsWith(PRO7_MEDIA_PREFIX);
  if (bad(p.backgroundMediaId)) delete p.backgroundMediaId;
  for (const s of p.sections)
    for (const sl of s.slides) {
      if (bad(sl.backgroundMediaId)) delete sl.backgroundMediaId;
      sl.objects = sl.objects.filter((o) => o.type !== 'image' || !bad(o.mediaId));
    }
}

/** Import PowerPoint or PDF in the browser demo. */
export async function importDocumentUpload(file: File, form: FormData): Promise<Job> {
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
export async function storedFont(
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
