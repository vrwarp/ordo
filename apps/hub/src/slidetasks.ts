/**
 * The two CPU-pool tasks of slide files (design/29 §1.3; run in `cpu.worker.ts`, never on an event loop):
 *
 * - `slide-file`: the check of a page or a head that a writer PUT. A page is parsed against the domain's schema,
 *   named by the SHA-256 of its canonical JSON and returned as the bytes the hub stores; a head is assembled
 *   from the pages the library read from its store (`slideFromFile` re-hashes each and checks their order and
 *   the count), its `uses` read from the objects, its bytes summed. A refusal is a message with the status the
 *   route answers, never a stack.
 * - `prerender-keys`: the key and stand-by id of each pre-rendered slide of a presentation, computed with the
 *   domain's own functions and nothing else (`slideFromFile`, `pictureSource`, `prerenderKey`, `standbyId`), so a
 *   key can never depend on drawing code (design/29 §1.2).
 */
import { canonicalJson } from '@ordo/domain/palette.ts';
import {
  liveSetHolds,
  type PictureInputs,
  pictureSource,
  prerenderKey,
  standbyId,
} from '@ordo/domain/prerender.ts';
import type { PresentationKind, Slide } from '@ordo/domain/schemas.ts';
import { sha256Text } from '@ordo/domain/sha256.ts';
import {
  SLIDE_FILE_LIMITS,
  SlideFileHead,
  SlideFilePage,
  SlideFileRefusal,
  slideFileName,
  slideFromFile,
  slideUsesAll,
  usesTooMany,
} from '@ordo/domain/slidefile.ts';

/** What a slide file draws (the head row's `uses`, whole: `slideUsesAll`): media ids, shape files, font families. */
export type SlideUses = ReturnType<typeof slideUsesAll>;

export type SlideFileTaskInput =
  | { kind: 'page'; name: string; body: unknown }
  | { kind: 'head'; name: string; body: unknown; pages: Uint8Array[] };

export type SlideFileTaskOutput =
  | { ok: true; kind: 'page'; name: string; bytes: Uint8Array; objects: number }
  | {
      ok: true;
      kind: 'head';
      name: string;
      /** The head's canonical JSON, as stored. */
      bytes: Uint8Array;
      /** Bytes of the head and the pages together (`Slide.prerender.file.bytes`). */
      total: number;
      objects: number;
      uses: SlideUses;
    }
  | { ok: false; status: number; code: string; message: string };

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const refuse = (status: number, code: string, message: string) => ({
  ok: false as const,
  status,
  code,
  message,
});
const issue = (e: { issues: { path: PropertyKey[]; message: string }[] }): string => {
  const i = e.issues[0];
  return i ? `${i.path.map(String).join('.') || 'value'}: ${i.message}`.slice(0, 200) : 'invalid';
};

export function slideFileTask(input: SlideFileTaskInput): SlideFileTaskOutput {
  if (input.kind === 'page') {
    const parsed = SlideFilePage.safeParse(input.body);
    if (!parsed.success) return refuse(400, 'bad_page', `not a slide page (${issue(parsed.error)})`);
    const canonical = canonicalJson(parsed.data);
    const name = sha256Text(canonical);
    if (name !== input.name)
      return refuse(400, 'bad_name', 'the name is not the SHA-256 of the page as the hub stores it');
    return {
      ok: true,
      kind: 'page',
      name,
      bytes: enc.encode(canonical),
      objects: parsed.data.objects.length,
    };
  }
  const head = SlideFileHead.safeParse(input.body);
  if (!head.success) return refuse(400, 'bad_head', `not a slide file head (${issue(head.error)})`);
  const canonical = canonicalJson(head.data);
  const name = sha256Text(canonical);
  if (name !== input.name)
    return refuse(400, 'bad_name', 'the name is not the SHA-256 of the head as the hub stores it');
  if (input.pages.length !== head.data.pages.length)
    return refuse(400, 'bad_head', 'The pages provided do not match the head.');
  const pages: SlideFilePage[] = [];
  let total = 0;
  for (let i = 0; i < input.pages.length; i++) {
    const bytes = input.pages[i]!;
    total += bytes.length;
    let json: unknown;
    try {
      json = JSON.parse(dec.decode(bytes));
    } catch {
      return refuse(400, 'bad_head', `page ${i + 1} is not JSON`);
    }
    const p = SlideFilePage.safeParse(json);
    if (!p.success) return refuse(400, 'bad_head', `page ${i + 1} is not a slide page (${issue(p.error)})`);
    pages.push(p.data);
  }
  if (total > SLIDE_FILE_LIMITS.bytes)
    return refuse(413, 'slide_too_large', "A slide's file can be at most 16 MB of pages.");
  let full: Slide;
  try {
    full = slideFromFile({ id: 'file', objects: [] }, head.data, pages);
  } catch (e) {
    if (e instanceof SlideFileRefusal) return refuse(400, 'bad_head', e.message);
    throw e;
  }
  const headBytes = enc.encode(canonical);
  // The head row keeps the whole lists (the collector, the keys job and goLive read them); past what a slide file may name
  // the head is refused, never cut.
  const uses = slideUsesAll(full);
  const many = usesTooMany(uses);
  if (many) return refuse(413, 'slide_uses_too_many', many);
  return {
    ok: true,
    kind: 'head',
    name,
    bytes: headBytes,
    total: total + headBytes.length,
    objects: head.data.count,
    uses,
  };
}

// ── keys ──────────────────────────────────────────────────────────────────────────────────────────────────

export type PrerenderKeysTaskInput = {
  slides: {
    slideId: string;
    /** The stand-in as stored. */
    standIn: Slide;
    /** The slide file's head and its pages' bytes in order (JSON as stored); absent for a slide stored inline. */
    head?: Uint8Array;
    pages?: Uint8Array[];
    /** The file each drawn picture decodes, by media id; null when the library lacks it. */
    media: Record<string, string | null>;
    /** B2: the presentation's kind, for the lyric rule of `liveSetHolds` (Q25.a). */
    kind?: PresentationKind;
    /** The slide's presentation (B3: its deck-embedded faces count in its key, `PictureInputs.scope`). */
    scope?: string;
  }[];
  /** The library's faces, bundled ones included, and deck-embedded ones while ORDO_EMBEDDED_FONTS is on. */
  fonts: { family: string; hash: string; scope?: string; scale?: number }[];
  /**
   * B2 (`movingOn`): true keys a slide whose inline record has a live set only while that set still fits it
   * (`liveSetHolds`), else none (`skipped`). Absent or false: keyed as before B2 (the screens draw such a slide live
   * whatever its rows: goLive lists none of them with the switch off, and an output before B2 refuses them).
   */
  moving?: boolean;
  /**
   * B3 WordArt and B5 Part B (plan §4.2 fix 6): false keys the warp drawn flat, or the picture drawn plain, as
   * `drawnPart` does with the switch off. Absent: the build's switch (`WORDART_ON`, `PICTURE_FX_ON`).
   */
  wordart?: false;
  pictureFx?: false;
  /**
   * 0.15.0: false keys a chart as its legacy rect, an `adjWide` geometry at its clamped angle (`drawnPart` with
   * `CHART_ON`, `ADJ_WIDE_ON` off); true keys a warp drawn from outlines (`WARP_OUTLINE_ON` on). Absent: the build's.
   */
  charts?: false;
  adjWide?: false;
  warpOutline?: true;
  /**
   * 0.16.0 BT1/BT2: false keys bent text drawn without its letter spacing / Boxed look (`WARP_SPACING_ON`,
   * `WARP_BOX_ON` off; both on in 0.16.0). Absent: the build's.
   */
  warpSpacing?: false;
  warpBox?: false;
  /** Judge-40 B: false keys a glow cast from the fill alone (`GLOW_AROUND_OUTLINE_ON` off). Absent: the build's. */
  glowOutline?: false;
  /** Judge-40 D: false keys bent text's outline as 0.16.0 stroked it (`EVEN_BENT_OUTLINE_ON` off). Absent: the build's. */
  evenOutline?: false;
  /** Judge-40 check gochk-2: false keys a glow blurred at full resolution (`GLOW_REDUCED_BLUR_ON` off). Absent: the build's. */
  glowBlur?: false;
  /** 0.18 ET6: false keys a chart without its own shadow (`PROGRESS_LOOK_ON` off). Absent: the build's. */
  progressLook?: false;
  /** 0.16.0 HD-2: false keys turned table cells drawn flat (`TABLE_VERT_ON` off; on in 0.16.0). Absent: the build's. */
  tableVert?: false;
  /**
   * 0.16.0 N4, N8 and the fit floor: false keys a text as 0.16.0 drew it before them (`STORED_FIT_HOLD_ON`,
   * `INSET_ANCHOR_ON`, `FIT_LINE_FLOOR_ON` off). Absent: the build's.
   */
  fitHold?: false;
  /**
   * Owner answer "Keep stored scale": true keys a held box at its stored scale on a substituted face too
   * (`FIT_HOLD_SUBSTITUTES_ON` on; off in 0.16.0, owner answer "Turn it off"). Absent: the build's.
   */
  fitHoldSubstitutes?: true;
  insetAnchor?: false;
  fitFloor?: false;
  /** N7: false keys a chart laid out as before PowerPoint's look (`CHART_LOOK_ON` off). Absent: the build's. */
  chartLook?: false;
  chartPpt?: false;
  /** False keys raised text and blank bullets as before `TEXT_PPT_ON`. Absent: the build's. */
  textPpt?: false;
  /** The drawing version of the keys (tests write an older build's rows). Absent: the build's `PRERENDER_VERSION`. */
  version?: number;
};

export type PrerenderKeysTaskOutput = {
  keys: (
    | { slideId: string; key: string; standbyId: string }
    | { slideId: string; error: string }
    /** B2: a live-set record left without a key on purpose (a stale set, switch on): not a failure. */
    | { slideId: string; skipped: 'moving' }
  )[];
};

export function prerenderKeysTask(input: PrerenderKeysTaskInput): PrerenderKeysTaskOutput {
  const fonts = input.fonts.map((f) => ({
    family: f.family,
    file: { hash: f.hash },
    ...(f.scope ? { scope: f.scope } : {}),
    ...(f.scale ? { scale: f.scale } : {}),
  }));
  const out: PrerenderKeysTaskOutput['keys'] = [];
  for (const s of input.slides) {
    try {
      let full: Slide = s.standIn;
      if (s.head !== undefined) {
        const head = SlideFileHead.parse(JSON.parse(dec.decode(s.head)));
        const pages = (s.pages ?? []).map((b) => SlideFilePage.parse(JSON.parse(dec.decode(b))));
        full = slideFromFile(s.standIn, head, pages);
      }
      const live = s.standIn.prerender?.live ?? [];
      // B2: with the switch on, a live-set record is keyed only while the set fits the slide (an edit the editor did
      // not re-plan can leave it stale; a slide file's set is `liveSet`'s, which may leave an anchor out): otherwise
      // no key, so no row and no picture, never an error. A slide file is checked on the whole slide its pages hold,
      // here in the pool, within the check's bound (FILE_OBJECTS_MAX objects, at most 200 live).
      if (live.length && input.moving === true && !liveSetHolds(full, live, { kind: s.kind })) {
        out.push({ slideId: s.slideId, skipped: 'moving' });
        continue;
      }
      const inputs: PictureInputs = {
        mediaFile: (id) => s.media[id] ?? undefined,
        fonts,
        ...(s.scope ? { scope: s.scope } : {}),
        ...(input.wordart === false ? { wordart: false } : {}),
        ...(input.pictureFx === false ? { pictureFx: false } : {}),
        ...(input.charts === false ? { charts: false } : {}),
        ...(input.adjWide === false ? { adjWide: false } : {}),
        ...(input.warpOutline === true ? { warpOutline: true } : {}),
        ...(input.warpSpacing === false ? { warpSpacing: false } : {}),
        ...(input.warpBox === false ? { warpBox: false } : {}),
        ...(input.glowOutline === false ? { glowOutline: false } : {}),
        ...(input.evenOutline === false ? { evenOutline: false } : {}),
        ...(input.glowBlur === false ? { glowBlur: false } : {}),
        ...(input.progressLook === false ? { progressLook: false } : {}),
        ...(input.tableVert === false ? { tableVert: false } : {}),
        ...(input.fitHold === false ? { fitHold: false } : {}),
        ...(input.fitHoldSubstitutes === true ? { fitHoldSubstitutes: true } : {}),
        ...(input.insetAnchor === false ? { insetAnchor: false } : {}),
        ...(input.fitFloor === false ? { fitFloor: false } : {}),
        ...(input.chartLook === false ? { chartLook: false } : {}),
        ...(input.chartPpt === false ? { chartPpt: false } : {}),
        ...(input.textPpt === false ? { textPpt: false } : {}),
      };
      const src = pictureSource(full, live, inputs);
      out.push({ slideId: s.slideId, key: prerenderKey(src, input.version), standbyId: standbyId(src) });
    } catch (e) {
      out.push({ slideId: s.slideId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { keys: out };
}

export { slideFileName };
