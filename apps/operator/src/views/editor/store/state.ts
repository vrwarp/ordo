import type { Zoom } from '../../../state/draftJournal.ts';
import type { Presentation, Slide, SlideObject, TextObject } from '@ordo/domain';
import type { MergeConflict } from '../merge.ts';
import type { Guides } from '../snapping.ts';
import type { TableRange } from '../ops/table.ts';
import type { Refused } from '../deckAccess.ts';
import { create } from 'zustand';
import { getSlide, updateSlide } from '../ops.ts';
import { withWords } from '../ops/withWords.ts';

/*
 * The editor's state and what is read from it (part of the editor's store, editorStore.ts).
 */

export type CanvasTextSelection = {
  start: number;
  end: number;
  caret: number;
  /** Set in the panel's text field, with nothing typed in on the slide: this caret still says a paragraph. */
  panel?: boolean;
};

/**
 * What a text edit goes to (design/15 "Table editing"): a text object, or one cell of a table (`cell`, its
 * index in `TableData.cells`), edited as the cell's text object view and written back through `setCell`.
 */
export type TextTarget = { objectId: string; cell?: number };

export type EditorUiState = {
  tab: 'object' | 'slide' | 'motion' | 'presentation';
  drawerOpen: boolean;
  stageLens: 'canvas' | string;
  songMode: 'reflow' | 'canvas' | null;
  deckMode: 'canvas' | 'notes';
  notesDockOpen: boolean | null;
  zoom: Zoom;
};

export const DEFAULT_EDITOR_UI: EditorUiState = {
  tab: 'slide',
  drawerOpen: false,
  stageLens: 'canvas',
  songMode: null,
  deckMode: 'canvas',
  notesDockOpen: null,
  zoom: 'fit',
};

export type EditorState = {
  id?: string;
  /** Last saved (or loaded) version. */
  base?: Presentation;
  draft?: Presentation;
  slideId?: string;
  /** The primary selected object: the one the Object panel edits (M4 item B: `Selection.primary`). */
  objectId?: string;
  /**
   * Every selected object, in the slide's z order (a group selected by a click, members added with Shift):
   * empty with no selection, `[objectId]` for one object. Always contains `objectId` when it is set.
   */
  objectIds: string[];
  dirty: boolean;
  saving: boolean;
  /** The hub refused the save with 409 (changed elsewhere). */
  conflict: boolean;
  /**
   * What the last 409's three-way merge could not combine (M4 item H; the conflict dialog lists it): empty when
   * there was nothing to merge (no version in the answer, or 'Save mine anyway').
   */
  mergeConflicts: MergeConflict[];
  guides: Guides;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * The selected cell of the primary object when it is a table (its index in `TableData.cells`): the cell the
   * table bar and panel edit. Undefined: the whole table (or no table).
   */
  cell?: number;
  /**
   * Optional multi-cell rectangular selection range of the primary table (`r0..r1`, `c0..c1`, inclusive).
   * When set, formatting, cell fill, borders, merge, and Delete apply to all cells in this range.
   */
  cellRange?: TableRange;
  inlineEditingId?: string;
  /**
   * With `inlineEditingId` a table's id: the cell edited on the canvas. The inline target is
   * `{ objectId: inlineEditingId, cell: inlineEditingCell }` (`inlineTarget`).
   */
  inlineEditingCell?: number;
  textRange: CanvasTextSelection;
  /**
   * The box for the words of a shape that has none, while nothing is typed in it: drawn and typed in like any, and no
   * part of the deck until an edit gives it something (`change`). Dropped when it is left empty (store/shapeWords.ts).
   */
  shapeWords?: ShapeWords;
  loadError?: string;
  ui: EditorUiState;
  /**
   * Track I (design-editor-tools §4.5): the live lock as it is now, set by the editor from its lock source
   * (`setLiveLocked`, lockedWrite.ts), so a write that runs later (a throttled slider, a drag, a gallery or
   * palette callback) reads it when it runs, not when it was rendered.
   */
  liveLocked: boolean;
  /**
   * Track I (§4.3): what a desktop hover over a style tile shows on the canvas instead of the object, without
   * changing the draft (`setPreviewOverride`). Cleared by any edit, undo, redo, slide or selection change and the
   * lock.
   */
  previewOverride?: PreviewOverride;
  /**
   * Track K, review finding ux-5: the chart whose data grid (the dock) is open, on the slide it was opened on. Editor
   * session state only (never parked, stored or journalled): closed on a slide change, when the chart leaves the
   * slide (undo, delete), when the editor is left and when a presentation is opened (`openChartGrid`).
   */
  chartGrid?: { readonly slideId: string; readonly id: string };
  /** By deck: what the hub said about whether it may be changed, ahead of the library (design/34 §4.2). */
  refused: Readonly<Record<string, Refused>>;
  /** The draft the hub would not save because it names something that is not this person's to use. */
  notYours?: Presentation;
  /** The edit under way changes every repeat of a song's section (design/31 W14), or was kept to one of them. */
  songEdit?: SongEdit;
};

export type ShapeWords = { readonly slideId: string; readonly shapeId: string; readonly text: TextObject };

export type SongEdit = {
  use: string;
  part: string;
  /** The deck before the edit, which gives the other repeats back what they had. */
  before: Presentation;
  /** "Only this one" was chosen. */
  alone?: true;
};

/** A hover preview: object `id` on slide `slideId` drawn as `object` (canvasContent.ts). */
export interface PreviewOverride {
  readonly slideId: string;
  readonly id: string;
  readonly object: SlideObject;
}

export const EMPTY_TEXT_RANGE: CanvasTextSelection = { start: 0, end: 0, caret: 0 };

export const EMPTY_GUIDES: Guides = { x: [], y: [] };

export const useEditor = create<EditorState>(() => ({
  objectIds: [],
  dirty: false,
  saving: false,
  conflict: false,
  mergeConflicts: [],
  guides: EMPTY_GUIDES,
  canUndo: false,
  canRedo: false,
  inlineEditingId: undefined,
  textRange: EMPTY_TEXT_RANGE,
  ui: { ...DEFAULT_EDITOR_UI },
  liveLocked: false,
  refused: {},
}));

export function firstSlideId(p: Presentation): string | undefined {
  for (const s of p.sections) if (s.slides[0]) return s.slides[0].id;
  return undefined;
}

/**
 * Clears a hover preview (track I) when one is set; with none set (always, with track I off) it adds no key, so
 * the state written is 0.14.0's.
 */
export const NO_PREVIEW = (s: EditorState): { previewOverride?: undefined } =>
  s.previewOverride ? { previewOverride: undefined } : {};

const begun = new WeakMap<Slide, { words: ShapeWords; slide: Slide }>();

/** Slide `slideId` as it is edited: with the empty words being typed in one of its shapes (`EditorState.shapeWords`). */
export function slideInEdit(
  draft: Presentation | undefined,
  slideId: string | undefined,
  words: ShapeWords | undefined,
): Slide | undefined {
  const slide = draft && getSlide(draft, slideId);
  if (!slide || !words || words.slideId !== slideId) return slide;
  const was = begun.get(slide);
  if (was && was.words === words) return was.slide;
  const made = withWords(draft, slide, words.shapeId, words.text);
  begun.set(slide, { words, slide: made });
  return made;
}

/** `p` with the words begun in a shape. */
export const withBegun = (p: Presentation, words: ShapeWords | undefined): Presentation =>
  words ? updateSlide(p, words.slideId, (s) => withWords(p, s, words.shapeId, words.text)) : p;

export function currentSlide() {
  const s = useEditor.getState();
  return slideInEdit(s.draft, s.slideId, s.shapeWords);
}

export function currentObject(): SlideObject | undefined {
  const s = useEditor.getState();
  return currentSlide()?.objects.find((o) => o.id === s.objectId);
}

/** Every selected object of the open slide, in z order. */
export function currentObjects(): SlideObject[] {
  const s = useEditor.getState();
  const ids = new Set(s.objectIds);
  return currentSlide()?.objects.filter((o) => ids.has(o.id)) ?? [];
}
