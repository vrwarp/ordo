/**
 * The layouts and themes a PowerPoint file brings for new slides (design/31 §4.7), the import core's part: read after the
 * slides (`readLayouts`, on the hub's pool and in the browser alike) and put into the assembled presentation
 * (`placeLayouts`). They are extra: a layout is left out before a slide loses anything, and whatever fails here leaves
 * the import as it is without them.
 */
import {
  DECK_LAYOUTS_MAX,
  DECK_THEMES_BYTES,
  DECK_THEMES_MAX,
  DeckLayout,
  DeckTheme,
  drawnShapeFileRefs,
  fitSlideBudget,
  IMPORT_RESERVE_BYTES,
  jsonBytes,
  newId,
  type Presentation,
  presentationBytes,
  SIZE_BUDGETS,
  type Slide,
} from '@ordo/domain';
import { convertLayouts, type FileLayouts, type LayoutOptions } from '@ordo/pptx-scene';
import type { PartSource } from '@ordo/pptx-scene/opc.ts';
import { emittedShapeFiles, nameGeoms, type NamedShapeFile, nameShapeFiles } from './pptx-geoms.ts';
import { withoutFiles } from './pptx-ladder.ts';
import { PPTX_IMPORT_LIMITS } from './pptx-scan.ts';
import { remapMediaIds } from './remap.ts';
import { clipText, sanitizePresentation } from './sanitize.ts';

/** The layouts as they are handed on: their shape files named, `media` placeholders numbered apart from the slides'. */
export type SceneLayouts = Pick<FileLayouts, 'themes' | 'layouts' | 'slides' | 'media'>;

/** A deck's layouts and the shape files they name; undefined when it has none or they cannot be read. */
export function readLayouts(
  parts: PartSource,
  opts: LayoutOptions,
): { layouts: SceneLayouts; files: NamedShapeFile[] } | undefined {
  let r: FileLayouts;
  try {
    r = convertLayouts(parts, opts);
  } catch {
    return undefined;
  }
  if (!r.themes.length) return undefined;
  const named = nameShapeFiles(
    r.layouts.map((l, index) => ({ index, slide: l.slide })),
    emittedShapeFiles(r),
    PPTX_IMPORT_LIMITS.layoutGeomBytes,
  );
  const names = new Map(named.files.map((f) => [f.id, f.hash]));
  // What names a file that was not kept is left out, not drawn as its box.
  const layouts = r.layouts.map((l) => ({
    ...l,
    slide: nameGeoms(withoutFiles(l.slide, (ref) => names.has(ref)).slide, names),
  }));
  return { layouts: { themes: r.themes, layouts, slides: r.slides, media: r.media }, files: named.files };
}

/** The slides that show their number: their masters' layouts keep a number box. */
export function numberedSlides(slides: Iterable<{ index: number; slide: Slide }>): number[] {
  const out: number[] = [];
  for (const { index, slide } of slides)
    if (slide.objects.some((o) => o.type === 'text' && o.origin?.ph?.startsWith('sldNum'))) out.push(index);
  return out;
}

/** The layouts an import places (`ImportCore.layouts`): `media` is placeholder → the key its picture is stored under. */
export type PlacedLayouts = Omit<SceneLayouts, 'media'> & { media: Map<string, string> };

/** `readLayouts`' answer for the import core, its placeholders mapped by `key`. */
export function placed(
  l: SceneLayouts,
  key: (m: SceneLayouts['media'][number]) => string = (m) => m.part,
): PlacedLayouts {
  return { ...l, media: new Map(l.media.map((m) => [m.id, key(m)])) };
}

/** The shape files the layouts name. */
export function layoutFileRefs(l: PlacedLayouts): string[] {
  return [...new Set(l.layouts.flatMap((x) => drawnShapeFileRefs(x.slide)))];
}

/** `l` without the objects that name a shape file `keep` refuses. */
export function withoutLayoutFiles(l: PlacedLayouts, keep: (ref: string) => boolean): PlacedLayouts {
  return { ...l, layouts: l.layouts.map((x) => ({ ...x, slide: withoutFiles(x.slide, keep).slide })) };
}

/** The most layouts a file brings: its deck has room for "Every slide" and the seven ready-made ones beside them. */
export const FILE_LAYOUTS_MAX = DECK_LAYOUTS_MAX - 8;

/** The layouts in the order they are kept in: those most slides use first, else the file's. */
const byUse = (l: Pick<SceneLayouts, 'layouts'>): number[] =>
  l.layouts.map((_, i) => i).sort((x, y) => l.layouts[y]!.used - l.layouts[x]!.used || x - y);

/** `l` with about the layouts that `placeLayouts` can keep: no picture is stored for the others. */
export function keptLayouts(l: PlacedLayouts): PlacedLayouts {
  const keep = new Set<number>();
  let room = DECK_THEMES_BYTES;
  for (const i of byUse(l)) {
    const n = jsonBytes(l.layouts[i]!.slide);
    if (keep.size >= FILE_LAYOUTS_MAX || n > room) continue;
    room -= n;
    keep.add(i);
  }
  return keep.size === l.layouts.length ? l : { ...l, layouts: l.layouts.filter((_, i) => keep.has(i)) };
}

/** What `placeLayouts` makes of a file's layouts. */
export type Placed = {
  themes: DeckTheme[];
  layouts: DeckLayout[];
  /** `SlideRef.index` → the slide's theme (`DeckTheme.id`). */
  of: Map<number, string>;
};

/**
 * The layouts and themes for `p` (already assembled and parsed; not changed): pictures as `stored`, everything within an
 * importer's bounds, each entry checked by itself, since the schema drops a list with one bad entry whole. At most
 * `DECK_THEMES_BYTES`, and what `p` leaves of its own budget; past it the layouts no slide uses go first.
 */
export function placeLayouts(
  p: Presentation,
  l: PlacedLayouts,
  stored: ReadonlyMap<string, string>,
  a: {
    hasAlpha(mediaId: string): boolean;
    /** A background picture with alpha, on white (`backgroundOnWhite`). */
    onWhite(mediaId: string): Slide['objects'];
    /** Bytes another part of the presentation keeps for itself. */
    reserve?: number;
  },
): Placed | undefined {
  const map = new Map<string, string>();
  for (const [ph, key] of l.media) {
    const id = stored.get(key);
    if (id) map.set(ph, id);
  }
  let room = Math.min(
    DECK_THEMES_BYTES,
    SIZE_BUDGETS.presentationMax -
      IMPORT_RESERVE_BYTES -
      (a.reserve ?? 0) -
      presentationBytes(p) -
      // the slides' own `theme`
      64 * l.slides.length,
  );
  const take = (v: unknown) => {
    const n = jsonBytes(v) + 1;
    if (n > room) return false;
    room -= n;
    return true;
  };
  const themes = new Map<number, DeckTheme>();
  for (const [i, t] of l.themes.entries()) {
    if (themes.size >= DECK_THEMES_MAX) break;
    const r = DeckTheme.safeParse({ ...t, id: newId(), name: clipText(t.name, 200) || `Theme ${i + 1}` });
    if (r.success && take(r.data)) themes.set(i, r.data);
  }
  if (!themes.size) return undefined;
  // Slides made by an importer are bounded where a presentation's are: on one of their own.
  const made = l.layouts.map((x) => {
    const slide = remapMediaIds(x.slide, map);
    const bg = slide.backgroundMediaId;
    if (bg && a.hasAlpha(bg)) {
      delete slide.backgroundMediaId;
      slide.objects = [...a.onWhite(bg), ...slide.objects];
    }
    return {
      id: newId(),
      objects: slide.objects.map((o) => ({ ...o, id: newId() })),
      ...(slide.backgroundMediaId ? { backgroundMediaId: slide.backgroundMediaId } : {}),
    };
  });
  sanitizePresentation({
    id: 'layouts',
    rev: 1,
    title: '',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 'layouts', label: '', short: '', slides: made }],
    arrangements: [],
    archived: false,
  });
  const kept = new Map<number, DeckLayout>();
  for (const i of byUse(l)) {
    if (kept.size >= FILE_LAYOUTS_MAX) break;
    const x = l.layouts[i]!;
    const theme = themes.get(x.theme);
    if (!theme) continue;
    const r = DeckLayout.safeParse({
      id: newId(),
      name: clipText(x.name, 200) || `Layout ${i + 1}`,
      slide: fitSlideBudget(made[i]!, SIZE_BUDGETS.slideMax).slide,
      plain: true,
      theme: theme.id,
    });
    if (r.success && take(r.data)) kept.set(i, r.data);
  }
  const of = new Map<number, string>();
  for (const [index, at] of l.slides) {
    const theme = themes.get(at);
    if (theme) of.set(index, theme.id);
  }
  return {
    themes: [...themes.values()],
    layouts: [...kept].sort((x, y) => x[0] - y[0]).map(([, v]) => v),
    of,
  };
}
