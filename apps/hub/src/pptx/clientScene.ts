/**
 * The check of a scene parsed in the uploading browser (design/27 §2, §12; the regroup's import core): an
 * edit-role client controls every byte of `clientScene`, so the hub uses it only after this module accepted
 * it, and builds version 1 from it with the import core's steps (`nativeImport.ts`, `pptx-core.ts`) as for its
 * own parse. Any doubt means the hub parses the deck itself: a refusal is never an error of the import.
 *
 * - **Where**: the stored scene file is read, parsed and checked in the CPU pool (`pptx-client-scene`,
 *   `clientSceneTask`), never on the library's event loop, within `CLIENT_SCENE_LIMITS.bytes` (the route drops a
 *   larger `clientScene` part before it is stored, `routes-imports.ts`) and the pool's heap and timeout.
 * - **What**: a zod schema with a bound on every list and string (`PptxClientSceneSchema`): the converter's
 *   version and stored M9 fields must be the hub's (`CONVERTER_VERSION`, `M9_WRITES`), and its LibreOffice
 *   state what the hub has; part names are at most `PPTX_LIMITS.partName` characters before any reaches the
 *   `pptx-lo` payload (`art`, `metafiles`, `listed`, the scan); each slide passes the domain's `Slide` schema
 *   and the hub builds from what that parse returns, never the raw object (it is sanitised and parsed again
 *   when version 1 is assembled); bake recipes, clips and art plans are
 *   checked field by field. Fields the hub does not use are dropped (`sheets`, `plate`).
 * - **Shape files**: every one is checked again as the pool's own are named, by its kind (`storedShapeFileOf`:
 *   a geometry file's paths re-tokenised and checked by `GeomFile`, a decoration file's parts by `DecorFile`
 *   and `DECOR_LIMITS`, both within `GEOM_FILE_MAX_BYTES`) and re-hashed; a file whose name is not the hash of
 *   what it holds, or that is not storable, is dropped and the slides' refs to it removed (their shapes draw
 *   their geometry beside it, else their legacy form; a decoration its inline parts, none for a filed one: it
 *   draws nothing, as an older build), as a batch's unusable file. At most `PPTX_LIMITS.geomFileBytes` of them
 *   in all.
 * - **A script face only this computer has** (sub-wave 1c, rule H, `systemFaces.ts`): a browser cannot ask the
 *   hub's computer for its fonts, so where the hub measures a script with a face its library lacks
 *   (`systemOnlyScripts`, computed on the main thread from the faces resolved at start and the library's list,
 *   no deck read), a scene whose TABLE cells hold a character of such a script is refused here, in the pool,
 *   after it parsed ('its tables need a script face only this computer has'): the hub parses the deck itself,
 *   so the two parses store the same (equivalence by construction). Exact: text boxes are not measured, so a
 *   deck with such text only in boxes keeps the browser's scene.
 */
import { readFileSync, statSync } from 'node:fs';
import {
  DECK_LAYOUTS_MAX,
  DECK_THEMES_MAX,
  DeckColors,
  DeckLook,
  GEOM_FILE_MAX_BYTES,
  ImageObject,
  MISSING_LIMITS,
  Slide,
  TransitionStyle,
} from '@ordo/domain';
import { textScripts } from '@ordo/domain/readable.ts';
import type { PptxClientScene } from '@ordo/importers';
import { embeddedFaceKey, sameEmbeddedFaces } from '@ordo/importers/fonts/keys.ts';
import { type NamedGeomFile, storedShapeFileOf } from '@ordo/importers/pptx-geoms.ts';
import type { SceneLayouts } from '@ordo/importers/pptx-layouts.ts';
import { z } from 'zod';
import { METAFILE_DECK_LIMITS } from '@ordo/importers/pptx-metafiles.ts';
import { CONVERTER_VERSION, M9_WRITES, PPTX_LIMITS } from './shared.ts';

const MiB = 1024 * 1024;

/**
 * The largest `clientScene` the hub takes (`bytes`): a larger part is dropped by the route, and the hub
 * parses the deck itself. An object so tests can lower it; read at each use.
 *
 * 32 MiB: the largest scene of 370 real decks (E, the 30 table decks and the suite's decks over 3 MB) is
 * 2.4 MB, 3.8 KB a slide at the median, so a 2,000-slide sermon series needs about 8 MB. The checked scene
 * comes back from the pool in one structured-clone message, deserialized on the library's event loop: about
 * 7 ms a MB (a 124 MB scene stalled the receiving thread 912 ms, the 2026-11-13 review), so at most about a
 * quarter of a second here, off-service only (imports are refused while a playlist is live, and GO runs in the
 * live process).
 */
export const CLIENT_SCENE_LIMITS = { bytes: 32 * MiB };

/** A checked scene: its shape files re-validated and re-hashed (their JSON as the store keeps it). */
export type CheckedScene = Omit<PptxClientScene, 'geomFiles'> & { geomFiles: NamedGeomFile[] };

export type ClientSceneTaskInput = {
  /** The stored scene file (absolute path). */
  file: string;
  /** Whether the hub has LibreOffice for this import (`nativeImport.ts` decides it first). */
  libreoffice: boolean;
  /** Q24.b: whether this hub keeps heavy slides whole (`wholeSlidesFor`, decided once by the job); absent: no. */
  wholeSlides?: boolean;
  /**
   * B2: whether this hub's whole-slide parse lifts the anchors (`ORDO_PRERENDER_MOVING` with `wholeSlides`, decided once
   * by the job): a scene parsed with the other answer is refused (`ANCHORED_REFUSAL`). Absent: no.
   */
  wholeAnchored?: boolean;
  /**
   * Q53: whether this hub draws the pictures of many-point shapes itself (`rastersFor` is not 'off', decided once by the job): a scene
   * that holds such shapes (`rasterCandidates`) is then refused, and the hub parses the deck itself and plans the pictures. A hub that
   * cannot draw them takes the scene (today's output). Absent: no.
   */
  rasters?: boolean;
  /**
   * Rule H (sub-wave 1c): the scripts the hub measures table cells in with a face only its computer has
   * (`systemFaces.ts` `systemOnlyScripts`); a scene with a table cell in one of them is refused. Absent: none.
   */
  systemOnlyScripts?: string[];
  /**
   * C4 (ORDO_BROWSER_FONTS): the keys (`embeddedFaceKey`) of the embedded faces this hub decoded for the deck; a scene
   * whose `embeddedFaces` are not exactly these is refused (`EMBEDDED_REFUSAL`). Absent (the switch off): a scene that
   * names any face is refused, so a stale tab's faces are never trusted.
   */
  embedded?: string[];
  /** Tests set less. */
  maxBytes?: number;
};

/**
 * Why a scene parsed for the other answer of the moving-slide switch is not used (B2, plan 4.2.2): a cached operator tab or
 * a hub restarted with the other `ORDO_PRERENDER_MOVING` would otherwise store slides with clips cut or whole against the
 * hub's own answer.
 */
export const ANCHORED_REFUSAL = 'parsed with another moving-slide option';

/** Why a scene parsed for the other answer of the whole-slide switch is not used (Q24.b, D7). */
export const WHOLE_REFUSAL = 'parsed with another whole-slide option';

/** Why a scene that holds many-point shapes is not used by a hub that draws their pictures (Q53, C-SR10). */
export const RASTER_REFUSAL = 'it holds shapes this hub draws as images';

/** Why a scene whose table cells need a script face only the hub's computer has is not used (rule H). */
export const SCRIPT_FACE_REFUSAL = 'its tables need a script face only this computer has';

/** Why a scene measured with other embedded faces than the hub decoded is not used (C4, track B). */
export const EMBEDDED_REFUSAL = 'its embedded faces are not the ones this hub decoded';

/** Objects a scan looks into at most (groups included), and nesting it follows. */
const SCAN_OBJECTS = 200_000;
const SCAN_DEPTH = 16;

/**
 * Whether a table cell of the scene's slides holds a character of one of `scripts` (ISO 15924 codes, the
 * domain's `FALLBACK_SCRIPTS`, as the converter's `scriptOf` reads them): the cells' text only, in groups
 * too; text boxes never. Bounded; never throws.
 */
export function tablesNeedScripts(
  slides: readonly { slide: { objects: readonly unknown[] } }[],
  scripts: readonly string[],
): boolean {
  if (!scripts.length) return false;
  const want = new Set(scripts);
  let seen = 0;
  const walk = (objects: readonly unknown[], depth: number): boolean => {
    if (depth > SCAN_DEPTH || !Array.isArray(objects)) return false;
    for (const o of objects) {
      if (++seen > SCAN_OBJECTS) return false;
      if (!o || typeof o !== 'object') continue;
      const x = o as { table?: { cells?: readonly { text?: unknown }[] }; objects?: readonly unknown[] };
      for (const c of Array.isArray(x.table?.cells) ? x.table.cells : [])
        if (typeof c?.text === 'string' && c.text)
          for (const code of textScripts(c.text)) if (want.has(code)) return true;
      if (Array.isArray(x.objects) && walk(x.objects, depth + 1)) return true;
    }
    return false;
  };
  return slides.some((s) => walk(s.slide?.objects ?? [], 0));
}
export type ClientSceneTaskOutput = { scene: CheckedScene } | { refused: string };

const L = PPTX_LIMITS;
const MAX_SLIDES = L.slides;
const int = (max: number) => z.number().int().min(0).max(max);
const num = z.number().finite();
const str = (max: number) => z.string().max(max);
const part = z.string().min(1).max(L.partName);
const id = z.string().min(1).max(100);
const box = z.object({ x: num, y: num, w: num, h: num });
const rgba = z.object({ r: num, g: num, b: num, a: num });

const SlideRefS = z.object({
  index: int(MAX_SLIDES - 1),
  part,
  hidden: z.boolean(),
  shown: int(MAX_SLIDES).optional(),
});

const ScanS = z.object({
  pictures: z.array(part).max(L.pictures),
  picturesOver: int(1e9),
  metafiles: z.array(z.tuple([int(MAX_SLIDES), z.array(part).max(50)])).max(MAX_SLIDES),
  notes: z.array(z.tuple([int(MAX_SLIDES), z.string().max(1_000_000)])).max(MAX_SLIDES),
  loop: z.boolean(),
  clips: z.array(part).max(L.clips).optional(),
  clipsOver: int(1e9).optional(),
  layoutPictures: z.array(part).max(L.layoutPictures).optional(),
});

const ArtS = z.object({
  elements: z
    .array(z.object({ from: z.enum(['slide', 'layout', 'master']), shapeId: int(1e9), nth: int(1e6) }))
    .max(10_000),
  box,
  at: int(100_000),
  replaces: z.array(id).max(10_000),
  text: str(20_000),
  before: id.optional(),
});

const ClipS = z.object({
  role: z.enum(['play', 'sound', 'background', 'linked', 'missing']),
  kind: z.enum(['video', 'audio']),
  id: id.optional(),
  part: part.optional(),
  external: str(2_048).optional(),
  trim: z.object({ startMs: num.min(0), endCutMs: num.min(0) }).optional(),
  objectId: id.optional(),
  poster: ImageObject.optional(),
});

const EmittedSlideS = z.object({
  index: int(MAX_SLIDES - 1),
  shown: int(MAX_SLIDES).optional(),
  hidden: z.boolean(),
  slide: z.unknown(),
  classification: z
    .object({
      tier: str(16),
      class: z.enum(['native', 'hybrid', 'picture']),
      reasons: z.array(str(400)).max(500),
    })
    .passthrough(),
  digest: str(128),
  notes: z.array(str(1_000)).max(64),
  ms: num,
  art: ArtS.optional(),
  metafiles: z
    .array(z.object({ part, object: ImageObject, before: id.optional() }))
    .max(50)
    .optional(),
  overBudget: z.literal(true).optional(),
  clips: z
    .array(ClipS)
    .max(L.clips * 4)
    .optional(),
  missing: z
    .array(str(MISSING_LIMITS.chars + 20))
    .max(MISSING_LIMITS.entries * 4)
    .optional(),
  artText: str(20_000).optional(),
  // M9: no `tableGroupBytes` (the interim table rule is gone): z.object drops it from an older operator's scene.
});

const RecolorS = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('grayscale') }),
  z.object({ kind: z.literal('biLevel'), threshold: num }),
  z.object({ kind: z.literal('duotone'), dark: rgba, light: rgba }),
  z.object({ kind: z.literal('clrChange'), from: rgba, to: rgba }),
  z.object({ kind: z.literal('lum'), bright: num, contrast: num }),
]);
const BakeS = z.object({
  recolor: z.array(RecolorS).max(16).optional(),
  tile: z
    .object({
      aspect: num.positive().max(1e4),
      w: num.positive().max(1e4),
      h: num.positive().max(1e4),
      x: num,
      y: num,
      flip: z.enum(['none', 'x', 'y', 'xy']),
      crop: z.object({ l: num, t: num, r: num, b: num }).optional(),
    })
    .optional(),
});

const LayoutsS = z.object({
  themes: z
    .array(z.object({ name: str(500), colors: DeckColors, look: DeckLook }))
    .min(1)
    .max(DECK_THEMES_MAX),
  layouts: z
    .array(
      z.object({
        name: str(500),
        theme: int(DECK_THEMES_MAX - 1),
        used: int(MAX_SLIDES),
        slide: z.unknown(),
      }),
    )
    .max(DECK_LAYOUTS_MAX),
  slides: z.array(z.tuple([int(MAX_SLIDES - 1), int(DECK_THEMES_MAX - 1)])).max(MAX_SLIDES),
  media: z.array(z.object({ id: id, part, bake: BakeS.optional() })).max(L.pictures),
});

/** The scene's layouts as the hub takes them: a layout that is not a slide is left out, a malformed list whole. */
function layoutsOf(raw: unknown): SceneLayouts | undefined {
  const r = LayoutsS.safeParse(raw);
  if (!r.success) return undefined;
  const layouts = r.data.layouts.flatMap((l) => {
    const slide = Slide.safeParse(l.slide);
    return slide.success ? [{ ...l, slide: slide.data }] : [];
  });
  return { ...r.data, layouts } as SceneLayouts;
}

/** The scene as the hub takes it (see the module comment). */
export const PptxClientSceneSchema = z.object({
  version: z.number(),
  m9Writes: z.array(str(64)).max(64),
  oversized: z.array(part).max(1_000),
  fonts: int(1e6),
  scan: ScanS,
  listed: z.array(SlideRefS).min(1).max(MAX_SLIDES),
  sections: z
    .array(z.object({ name: str(1_000), slides: z.array(int(MAX_SLIDES)).max(MAX_SLIDES) }))
    .max(MAX_SLIDES),
  slideRect: box,
  notes: z.array(str(1_000)).max(1_000),
  slides: z.array(EmittedSlideS).max(MAX_SLIDES),
  media: z.array(z.object({ id: id, part, bake: BakeS.optional() })).max(L.pictures * 4),
  extras: z
    .array(
      z.object({
        index: int(MAX_SLIDES - 1),
        transition: z
          .union([
            z.object({ kind: z.literal('cut') }),
            z.object({
              kind: z.literal('crossfade'),
              ms: num.min(0).max(60_000),
              style: TransitionStyle.optional().catch(undefined),
            }),
          ])
          .optional(),
        advanceMs: num.min(0).max(1e9).optional(),
        note: str(1_000).optional(),
      }),
    )
    .max(MAX_SLIDES),
  geomFiles: z.array(z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/), json: z.string() })).max(100_000),
  // Metafiles the browser drew: compared with the hub's own (`nativeImport.ts`).
  metafiles: z.array(part).max(METAFILE_DECK_LIMITS.files).optional(),
  geomOver: z.array(int(MAX_SLIDES)).max(MAX_SLIDES).optional(),
  // Checked entry by entry (`layoutsOf`): what is wrong with a layout never refuses the slides.
  layouts: z.unknown().optional(),
  libreoffice: z.literal(false).optional(),
  wholeSlides: z.literal(true).optional(),
  wholeAnchored: z.literal(true).optional(),
  // Q53 (C-SR10): the many-point shapes the browser's parse found (a count, never a recipe: the schema has no such field).
  rasterCandidates: int(100_000).min(1).optional(),
  // C4: the embedded faces the browser decoded and measured with, by sha256 (never their bytes); compared with the hub's.
  embeddedFaces: z
    .array(
      z.object({
        family: str(100),
        weight: z.union([z.literal(400), z.literal(700)]),
        style: z.enum(['normal', 'italic']),
        hash: z.string().regex(/^[0-9a-f]{64}$/),
        bytes: int(64 * MiB),
        fsType: int(65_535),
        subset: z.boolean(),
      }),
    )
    .max(64)
    .optional(),
});

/** The first problem of a refused parse, in a few words for the job log (no deck string in it). */
function why(e: z.ZodError): string {
  const i = e.issues[0];
  return i ? `${i.path.slice(0, 6).join('.') || 'scene'}: ${i.code}` : 'malformed';
}

/**
 * A scene as the hub takes it, or why not (see the module comment). Pure: the pool task reads the file and
 * calls it; tests and the fuzz call it directly. Never throws.
 */
export function checkClientScene(
  raw: unknown,
  o: {
    libreoffice: boolean;
    wholeSlides?: boolean;
    wholeAnchored?: boolean;
    rasters?: boolean;
    embedded?: readonly string[];
  },
): ClientSceneTaskOutput {
  try {
    return check(raw, o);
  } catch {
    return { refused: 'malformed' };
  }
}

function check(
  raw: unknown,
  o: {
    libreoffice: boolean;
    wholeSlides?: boolean;
    wholeAnchored?: boolean;
    rasters?: boolean;
    embedded?: readonly string[];
  },
): ClientSceneTaskOutput {
  if (!raw || typeof raw !== 'object') return { refused: 'not a scene' };
  const head = raw as {
    version?: unknown;
    m9Writes?: unknown;
    libreoffice?: unknown;
    wholeSlides?: unknown;
    wholeAnchored?: unknown;
    rasterCandidates?: unknown;
  };
  if (head.version !== CONVERTER_VERSION) return { refused: 'parsed by another converter version' };
  const fields = Array.isArray(head.m9Writes) ? new Set(head.m9Writes) : undefined;
  if (!fields || fields.size !== M9_WRITES.size || [...M9_WRITES].some((f) => !fields.has(f)))
    return { refused: 'parsed with other stored fields' };
  // M9: the converter's plan (art, metafile conversions, the notes, what is listed as missing) depends on
  // whether LibreOffice is there (`EmitOptions.libreoffice`), so a scene parsed for the other case is not used.
  const sceneLo = head.libreoffice !== false;
  if (sceneLo !== o.libreoffice)
    return { refused: `parsed for a hub ${sceneLo ? 'with' : 'without'} LibreOffice` };
  // Q24.b: so is the plan of heavy slides (kept whole, or cut by the ladder): a scene parsed for the other answer is
  // not used, either way (D7). Only `true` is the scene's answer; the schema refuses any other value of the field.
  if ((head.wholeSlides === true) !== (o.wholeSlides === true)) return { refused: WHOLE_REFUSAL };
  // B2: so is the anchor rule of that plan (a heavy slide with a clip or step text kept whole, or cut): only `true` is
  // the scene's answer, and it must be the hub's (a scene that says anything else is malformed below).
  if ((head.wholeAnchored === true) !== (o.wholeSlides === true && o.wholeAnchored === true))
    return { refused: ANCHORED_REFUSAL };
  // Q53: a scene with many-point shapes is not used by a hub that draws their pictures (it would store them as today's boxes);
  // it parses the deck itself. A hub that cannot draw them takes the scene as it is. A recipe-like field never passes: the schema
  // has none, and the parse below drops any field it does not name.
  if (o.rasters === true && typeof head.rasterCandidates === 'number' && head.rasterCandidates > 0)
    return { refused: RASTER_REFUSAL };
  const parsed = PptxClientSceneSchema.safeParse(raw);
  if (!parsed.success) return { refused: why(parsed.error) };
  const s = parsed.data;
  // C4: the faces the browser measured with must be exactly the hub's (a missing field is none); with the switch off
  // (`embedded` absent) a scene that names any face is not used.
  const faces = (s.embeddedFaces ?? []).map((f) => embeddedFaceKey(f));
  if (o.embedded ? !sameEmbeddedFaces(faces, o.embedded) : faces.length > 0)
    return { refused: EMBEDDED_REFUSAL };
  const n = s.listed.length;
  // Places and parts agree with the listing (as the hub's batches must, `batch`).
  if (s.listed.some((r, i) => r.index !== i)) return { refused: 'listed: out of order' };
  const seen = new Set<number>();
  // Each slide as the domain's schema parsed it, not the raw object: the schema fills defaults (`objects`)
  // and replaces bad values (`.catch`), so a raw slide it accepts can still be malformed for the steps that
  // build from it (`nameGeoms`, the budgets), which would then fail the import instead of falling back.
  const parsedSlides = new Map<number, Slide>();
  for (const sl of s.slides) {
    if (sl.index >= n || seen.has(sl.index)) return { refused: 'slides: index' };
    seen.add(sl.index);
    const ps = Slide.safeParse(sl.slide);
    // The converter writes every slide's objects: a slide without them is not one it wrote.
    const objects = (sl.slide as { objects?: unknown } | null)?.objects;
    if (!ps.success || !Array.isArray(objects) || objects.length !== ps.data.objects.length)
      return { refused: `slides.${sl.index}: not a slide` };
    parsedSlides.set(sl.index, ps.data);
  }
  for (const x of [...s.extras.map((e) => e.index), ...(s.geomOver ?? [])])
    if (x >= n) return { refused: 'index past the listing' };
  // Shape files: re-checked and re-hashed; at most the import's budget of them.
  const files: NamedGeomFile[] = [];
  let bytes = 0;
  const kept = new Set<string>();
  for (const g of s.geomFiles) {
    if (kept.has(g.hash) || g.json.length > 2 * GEOM_FILE_MAX_BYTES) continue;
    let json: unknown;
    try {
      json = JSON.parse(g.json);
    } catch {
      continue;
    }
    const f = storedShapeFileOf(json);
    if (!f || f.hash !== g.hash || bytes + f.bytes.length > L.geomFileBytes) continue;
    bytes += f.bytes.length;
    kept.add(f.hash);
    files.push(f);
  }
  const { slides, layouts: rawLayouts, ...rest } = s;
  const layouts = rawLayouts === undefined ? undefined : layoutsOf(rawLayouts);
  const scene: CheckedScene = {
    ...rest,
    // Only what the hub reads of each slide: `sheets` and `plate` (M9 fields this hub does not use) dropped.
    slides: slides.map((sl) => ({
      ...sl,
      slide: parsedSlides.get(sl.index) as Slide,
    })) as PptxClientScene['slides'],
    geomFiles: files,
    ...(layouts ? { layouts } : {}),
  };
  return { scene };
}

/** The pool task (`pptx-client-scene`): the stored scene read, parsed and checked off the event loop. */
export function clientSceneTask(input: ClientSceneTaskInput): ClientSceneTaskOutput {
  const max = input.maxBytes ?? CLIENT_SCENE_LIMITS.bytes;
  let text: string;
  try {
    if (statSync(input.file).size > max) return { refused: 'larger than a scene may be' };
    text = readFileSync(input.file, 'utf8');
  } catch {
    return { refused: 'the scene file could not be read' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { refused: 'not JSON' };
  }
  const checked = checkClientScene(raw, {
    libreoffice: input.libreoffice,
    wholeSlides: input.wholeSlides === true,
    wholeAnchored: input.wholeAnchored === true,
    rasters: input.rasters === true,
    ...(input.embedded ? { embedded: input.embedded } : {}),
  });
  // Rule H: decided on the parsed scene, here in the pool (the deck is not read for it).
  if ('scene' in checked && tablesNeedScripts(checked.scene.slides, input.systemOnlyScripts ?? []))
    return { refused: SCRIPT_FACE_REFUSAL };
  return checked;
}
