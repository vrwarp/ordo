import { type MissingKind, SIZE_BUDGETS, type Slide } from '@ordo/domain';
import { MAX_DRAWN_OBJECTS, MAX_DRAWN_PICTURES } from '@ordo/pptx-scene/budget.ts';
import { quickBytes, storedWithin, trimToCounts } from '../pptx-ladder.ts';
import { easyPlan } from '@ordo/domain/prerender.ts';
import { CLIP_PREFIX } from '@ordo/pptx-scene';

/*
 * Which heavy slides are kept whole.
 */

/**
 * Q27 (default b, chosen while the owner has not answered): a hub WITH LibreOffice follows today's
 * plan exactly (the guard's cut and LibreOffice's art and page for what ordo cuts), and slides are kept whole only on
 * hubs without LibreOffice. True (Q27.a): such a hub keeps a heavy slide whole as ordo's own editable shapes and shows a
 * picture instead (`wholeSlidesFor`). It matters only when the hub's pre-render switch is on.
 */
export const WHOLE_WITH_LIBREOFFICE = false;

/**
 * Q28.a (default): how much heavy slide one presentation keeps whole, in bytes as `quickBytes` counts them. The
 * next heavy slides are cut to the screens' counts (`trimToCounts`) and named in the report.
 */
export const WHOLE_SHARE_BYTES = 2 * 1024 * 1024;

/**
 * Which backgrounds keep a slide out of this release (Q25.c.b, decided 2026-11-21): 'motion', only a video. The one
 * switch of the importer's side: read by the converter's option (`ParseOptions.wholeAnchors`) and by every caller of
 * `planRecord` (`isMotion`); 'own' (any picture background is an anchor) is built and tested, not the default.
 */
export const WHOLE_BACKGROUND_ANCHORS: 'own' | 'motion' = 'motion';

/**
 * Whether an import keeps heavy slides whole: the hub's switch (`ORDO_PRERENDER`: `prerender`) and, on a hub with
 * LibreOffice, Q27. The one answer the hub's job, the operator's parse, the demo and the harness all ask.
 */
export function wholeSlidesFor(o: { prerender: boolean; lo: boolean }): boolean {
  return o.prerender === true && (!o.lo || WHOLE_WITH_LIBREOFFICE);
}

/**
 * One slide as `selectWhole` reads it: the slide to cut, and the slide as the hub stores it (its provenance included),
 * with its bytes as `storedWithin` counts them when the caller measured it already.
 */
export type WholeItem = { picture: boolean; slide: Slide; rec: Slide; size?: number };

/** A slide `selectWhole` cut to the screens' counts: what is left, and the kinds of what was left out. */
export type WholeCut = { slide: Slide; kinds: MissingKind[] };

/** How far under the slide budget a light slide stays: room for the ids and refs the hub writes longer than the quick count pads. */
const LIGHT_HEADROOM_BYTES = 8 * 1024;

/**
 * A slide that no bound of the record can reach (Q24.b, M4): at most `MAX_DRAWN_OBJECTS` objects and `MAX_DRAWN_PICTURES`
 * distinct pictures, and `size` (its bytes as `storedWithin` counts them) at least 8 KiB under the slide budget. `easyPlan`
 * gives such a slide no record whatever else is in it (anchors, kind, motion: all only decide who may have one), so
 * neither `selectWhole` nor `assemble` plans it: the common slide is measured once, by the ladder. Pure; never throws;
 * what is not a slide is not light.
 */
export function isLight(rec: Slide, size: number, max: number = SIZE_BUDGETS.slideMax): boolean {
  try {
    if (!rec || typeof rec !== 'object' || !Array.isArray(rec.objects)) return false;
    if (!(size + LIGHT_HEADROOM_BYTES <= max)) return false;
    if (rec.objects.length > MAX_DRAWN_OBJECTS) return false;
    const pictures = new Set<string>();
    for (const o of rec.objects) {
      if (o && o.type === 'image' && typeof o.mediaId === 'string') {
        pictures.add(o.mediaId);
        if (pictures.size > MAX_DRAWN_PICTURES) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Q24.b: which slides stay whole and which are cut to the counts (the rule of `ImportCore.keepWhole`, one function so
 * the census models what the hub does), with the slides that cannot be heavy (`isLight`) and the bytes it measured.
 * Pure.
 */
export function selectWhole(
  items: readonly WholeItem[],
  heavyReserve = 0,
  opts: { anchored?: boolean } = {},
): { kept: Set<number>; cut: Map<number, WholeCut>; light: Set<number>; sizes: Map<number, number> } {
  const kept = new Set<number>();
  const cut = new Map<number, WholeCut>();
  const light = new Set<number>();
  const sizes = new Map<number, number>();
  const max = SIZE_BUDGETS.slideMax;
  let used = Number.isFinite(heavyReserve) && heavyReserve > 0 ? heavyReserve : 0;
  items.forEach((it, i) => {
    if (it.picture) return;
    let size: number;
    try {
      size = it.size ?? storedWithin(it.rec, max);
    } catch {
      // A slide that cannot be measured (a cycle, a BigInt) is not planned, as `easyPlan` leaves it.
      return;
    }
    sizes.set(i, size);
    if (isLight(it.rec, size, max)) {
      light.add(i);
      return;
    }
    const heavy = easyPlan(it.rec, {
      // B2 (Q24.a): the gate the hub decided for this import (`ImportCoreOptions.anchored`); absent: the constant.
      ...(opts.anchored !== undefined ? { anchored: opts.anchored } : {}),
      isMotion: (id) => id.startsWith(CLIP_PREFIX),
      size: (s) => (s === it.rec ? size : storedWithin(s, max)),
    });
    if (!heavy.record) return;
    const bytes = quickBytes(it.rec);
    if (used + bytes <= WHOLE_SHARE_BYTES) {
      kept.add(i);
      used += bytes;
      return;
    }
    const t = trimToCounts(it.slide);
    if (t.left) cut.set(i, { slide: t.slide, kinds: t.kinds });
  });
  return { kept, cut, light, sizes };
}

/**
 * The converter's options for a parse that keeps heavy slides whole (`ParseOptions`): the option itself, the arm of
 * the anchor rule (`WHOLE_BACKGROUND_ANCHORS`) and Q24.a's gate as the hub answers it (B2: `ORDO_PRERENDER_MOVING`,
 * `moving`; the converter is pure and imports no domain constant). With it on, a heavy slide with a clip or step text
 * is kept whole instead of cut by the guard. The hub's pool task and the browser parse both spread it with the same
 * hub answer, so the two parse alike (D7); the client scene says which it was parsed with (`wholeAnchored`).
 */
export function wholeParse(moving: boolean): {
  wholeSlides: true;
  wholeAnchors: 'own' | 'motion';
  wholeAnchored: boolean;
} {
  return { wholeSlides: true, wholeAnchors: WHOLE_BACKGROUND_ANCHORS, wholeAnchored: moving === true };
}

/**
 * The report's line for the slides an import keeps whole (design 29 W1, W4; W2 for a device that cannot make pictures):
 * one line in the import log, counted from the slides that carry a pre-render record. Empty for none. `deviceCanBake`
 * false says where the pictures will be made instead of 'on this computer' (the operator's phone or iPad).
 */
export function keptWholeLine(n: number, o: { deviceCanBake?: boolean } = {}): string {
  if (!Number.isFinite(n) || n < 1) return '';
  const one = n === 1;
  const head = `${n} ${one ? 'slide is' : 'slides are'} very detailed and ${one ? 'was' : 'were'} kept whole`;
  if (o.deviceCanBake === false)
    return `${head}; ${one ? 'its image is' : 'their images are'} created on a computer with Chrome or Edge`;
  return `${head}; the screens show an image of ${one ? 'it' : 'each'}, created on this computer`;
}
