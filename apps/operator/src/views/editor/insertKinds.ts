import type { Slide, SlideObject } from '@ordo/domain';
import type { IconName } from '../../components/Icons.tsx';
import type { EditorTools } from './editorTools.ts';

/*
 * Every Insert entry, once (design-editor-tools §2.1). The desktop island, the coarse Insert panel and the
 * Command Palette's Insert group are all generated from this list, so a laptop and an iPad show the same
 * entries in the same order. An entry either acts at once (`action`) or opens its gallery (`gallery`, the
 * components in InsertGalleries.tsx). A kind that does not ship (its track's switch off) is not listed: no entry
 * is ever shown disabled for that reason. W and S add their gallery in InsertGalleries.tsx; K adds 'chart'
 * (ChartTools.tsx), last, with `CHART_ON`.
 */

export type InsertKindId =
  | 'text'
  | 'image'
  | 'video'
  | 'shape'
  | 'line'
  | 'table'
  | 'wordart'
  | 'progress'
  | 'chart'
  | 'countdown'
  | 'qr'
  | 'sound';

export interface InsertKind {
  readonly id: InsertKindId;
  /** The island's label (`+ Text`; a gallery's label is followed by its caret). */
  readonly label: string;
  /** The Insert panel's tile label. */
  readonly tile: string;
  /** The palette's title ("Insert: Text", "Insert: Shape…"). */
  readonly paletteTitle: string;
  readonly icon: IconName;
  readonly act: 'action' | 'gallery';
  /** The island's tooltip. */
  readonly title: string;
  /** More words the palette's search finds it by. */
  readonly keywords?: string;
  /** Whether it ships with these switches. */
  ships(t: EditorTools): boolean;
}

const always = () => true;

type KindSpec = Omit<InsertKind, 'label' | 'paletteTitle'>;
/**
 * One word per entry on every surface (P8): the island's label is the tile's word (`+ Text` for an action), the
 * palette's title is "Insert: <word>", with an ellipsis when something opens first (a gallery or a file picker).
 */
const kind = (k: KindSpec): InsertKind => ({
  ...k,
  label: k.act === 'action' ? `+ ${k.tile}` : k.tile,
  paletteTitle: `Insert: ${k.tile}${k.id === 'text' ? '' : '…'}`,
});

/** In volunteer frequency order: text, pictures, video first [C §3]; WordArt after Table [C §4]. */
export const INSERT_KINDS: readonly InsertKind[] = [
  kind({
    id: 'text',
    tile: 'Text',
    icon: 'fileText',
    act: 'action',
    title: 'Add a text box',
    ships: always,
  }),
  kind({
    id: 'image',
    tile: 'Image',
    icon: 'image',
    act: 'action',
    title: 'Add an image',
    ships: always,
  }),
  kind({
    id: 'video',
    tile: 'Video',
    icon: 'video',
    act: 'action',
    title: 'Add a video that plays in the slide',
    ships: always,
  }),
  kind({
    id: 'shape',
    tile: 'Shape',
    icon: 'shapes',
    act: 'gallery',
    title: 'Insert a shape',
    ships: always,
  }),
  kind({
    id: 'line',
    tile: 'Line',
    icon: 'line',
    act: 'gallery',
    title: 'Insert a line or an arrow',
    keywords: 'line or arrow',
    ships: (t) => t.shapes,
  }),
  kind({
    id: 'table',
    tile: 'Table',
    icon: 'grid',
    act: 'gallery',
    title: 'Insert a table',
    ships: always,
  }),
  kind({
    id: 'wordart',
    tile: 'WordArt',
    icon: 'font',
    act: 'gallery',
    title: 'Insert WordArt',
    // ed1 EO-8 (TEXT_EFFECTS_MENU_ON): WordArt is a text box with effects; searching "WordArt" finds Text.
    ships: (t) => t.wordart && !t.options?.textEffectsMenu,
  }),
  kind({
    id: 'progress',
    tile: 'Progress',
    icon: 'activity',
    act: 'gallery',
    title: 'Insert a progress bar',
    keywords: 'progress bar goal thermometer',
    // 0.18 ET7 (`PROGRESS_CHART_ONLY_ON`, owner 2026-12-19 evening): Progress is the chart's; the shape bar leaves
    // Insert (bars on slides stay as they are).
    ships: (t) => t.shapes && !t.progressChartOnly,
  }),
  kind({
    id: 'chart',
    tile: 'Chart',
    icon: 'chart',
    act: 'gallery',
    title: 'Insert a chart',
    // Its Progress tile is the progress-to-goal concept's second path (ux-6): "goal" and "progress" find both.
    keywords: 'progress goal',
    ships: (t) => t.charts,
  }),
  kind({
    id: 'countdown',
    tile: 'Countdown',
    icon: 'timer',
    act: 'gallery',
    title: 'Insert a countdown that fills the slide',
    keywords: 'timer clock minutes starting soon welcome',
    ships: always,
  }),
  kind({
    id: 'qr',
    tile: 'QR code',
    icon: 'qr',
    act: 'gallery',
    title: 'Insert a QR code that opens a link',
    keywords: 'link scan phone website url address',
    ships: always,
  }),
  // No object: it is the slide's (`Slide.audio`), chosen here and set in the Slide panel. Last, so that it is the
  // first to fold into More… on Booth's toolbar, where a playlist has music of its own.
  kind({
    id: 'sound',
    tile: 'Sound',
    icon: 'audio',
    act: 'action',
    title: 'Add a sound that plays with this slide',
    keywords: 'audio music song mp3 wav play',
    ships: always,
  }),
];

/** The words the Ctrl/Cmd+K palette finds entry `k` by, besides its title. */
export function paletteKeywords(k: InsertKind, t?: EditorTools): string {
  const base = `add new ${k.tile.toLowerCase()}${k.keywords ? ` ${k.keywords}` : ''}`;
  return t && k.id === 'text' && textEffectsInsert(t) ? `${base} ${TEXT_EFFECT_WORDS}` : base;
}

/** ed1 EO-8: the words that find Text as WordArt (with TEXT_EFFECTS_MENU_ON). */
export const TEXT_EFFECT_WORDS = 'wordart word art curved bend effects';
const textEffectsInsert = (t: EditorTools) => !!t.options?.textEffectsMenu && t.wordart;

/**
 * ed1 EO-8: whether choosing Text from the palette with `query` means "WordArt": every word of the query is found
 * only in the effect words (not in Text's own title and words). Such an insert gets the default look and opens the
 * Effects menu on it.
 */
export function wantsTextEffects(query: string, t: EditorTools): boolean {
  if (!textEffectsInsert(t)) return false;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const own = `add new text add text box insert: text`.split(/\s+/);
  const fx = TEXT_EFFECT_WORDS.split(' ');
  const hit = (pool: string[], w: string) => pool.some((p) => p.startsWith(w));
  return words.every((w) => hit(fx, w) && !hit(own, w));
}

/** The entries that ship with `t`, in order: what every surface lists. */
export function insertEntries(t: EditorTools): InsertKind[] {
  const out = INSERT_KINDS.filter((k) => k.ships(t));
  // 0.18 ET7: with Progress only the chart's, the chart entry is found by the shape bar's words too.
  return t.progressChartOnly
    ? out.map((k) => (k.id === 'chart' ? { ...k, keywords: CHART_PROGRESS_KEYWORDS } : k))
    : out;
}

/** The chart entry's palette words while Progress is the chart's (0.18 ET7). */
export const CHART_PROGRESS_KEYWORDS = 'progress bar goal thermometer fundraising';
/** The coarse Insert panel's tiles. */
export const panelEntries = insertEntries;
/** The palette's Insert group. */
export const paletteEntries = insertEntries;

/** How many leading island entries never fold into More (`+ Text`, `+ Picture`). */
export const ISLAND_PINNED = 2;

/**
 * The island's priority+ fold: given each entry's width (px), the width available, More's width and the gap
 * between buttons, how many leading entries show and whether More shows. Everything fits: no More. Else the
 * entries fold from the right, one at a time, into More; the first `ISLAND_PINNED` never fold.
 */
export function islandFold(
  widths: readonly number[],
  available: number,
  moreWidth: number,
  gap: number,
): { shown: number; more: boolean } {
  const n = Math.min(widths.length, 64);
  if (n === 0) return { shown: 0, more: false };
  const w = widths.slice(0, n).map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const avail = Number.isFinite(available) ? available : 0;
  const g = Number.isFinite(gap) && gap > 0 ? gap : 0;
  const span = (k: number) => w.slice(0, k).reduce((a, b) => a + b, 0) + g * Math.max(0, k - 1);
  if (span(n) <= avail) return { shown: n, more: false };
  const pinned = Math.min(ISLAND_PINNED, n);
  const m = Number.isFinite(moreWidth) && moreWidth > 0 ? moreWidth : 0;
  let k = n - 1;
  while (k > pinned && span(k) + g + m > avail) k--;
  return { shown: Math.max(pinned, k), more: true };
}

/**
 * The one line shown on a slide kept as a file (§2.5), in the editor's words for it (fileForm.ts, owner E4: a
 * "detailed slide", never "slide file").
 */
export const FILE_FORM_INSERT_REASON = 'This detailed slide is kept whole: add a slide to place objects.';

/** Why the insert entries are disabled now (shown as their reason), or undefined. */
export function insertBlocked(at: {
  readOnly: boolean;
  /** Why, when it is not the live service. */
  why?: string;
  slide: Pick<Slide, 'prerender'> | undefined;
}): string | undefined {
  if (at.readOnly) return at.why ?? 'Editing is locked while this presentation is live.';
  if (!at.slide) return 'Choose a slide first.';
  if (at.slide.prerender?.file) return FILE_FORM_INSERT_REASON;
  return undefined;
}

/**
 * The Object panel section the focus goes to after inserting `o` on a coarse pointer (§2.5): the kind's first
 * section. W and S point text and shapes at their new sections (Text look, Shape) when they land. With the options
 * panel (`panel`, ed1 OPTIONS_PANEL_ON) those are its own sections: the Text look's `textLook` (in Look) and a plain
 * shape's `shapeContent`.
 */
export function insertFocusSection(o: SlideObject, panel = false): string {
  if (o.type === 'text') return panel ? 'textLook' : 'textStyle';
  if (o.type === 'image') return 'picture';
  if (o.type === 'shape' && o.chart) return 'chart';
  if (o.type === 'shape' && o.table) return 'table';
  if (o.type === 'shape' && o.qr) return 'qr';
  return panel ? 'shapeContent' : 'shape';
}

/** ed1: the options panel group holding `insertFocusSection(o, true)`, opened before the focus moves; none off. */
export function insertFocusGroup(o: SlideObject, panel: boolean): 'content' | 'look' | undefined {
  if (!panel) return undefined;
  return o.type === 'text' ? 'look' : 'content';
}
