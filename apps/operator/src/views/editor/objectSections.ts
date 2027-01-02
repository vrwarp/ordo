import type { Presentation, Slide, SlideObject } from '@ordo/domain';
import type { ReactNode } from 'react';
import { ChartSection, EffectsSection, QrSection } from './editorParts.tsx';
import { effectsSummary, effectsTarget } from './effects.ts';
import type { EditorTools } from './editorTools.ts';
import type { UserLock } from './ops/userLock.ts';
import { PictureLook } from './PictureLook.tsx';
import { TableSection } from './TableTools.tsx';

/*
 * The Object panel's sections (design/27 M9 render-seams; design/15): the panel (ObjectPanel.tsx) renders its
 * built-in sections and every section listed here, by `order`, each only for the objects it
 * applies to. M9's editor tracks add theirs (a table's cells, a chart's titles, a decoration's paints, a warp's
 * preset, a 3-D look's line, the locked OLE, ink and maths label) with one line in `OBJECT_SECTIONS`, and a
 * section may stand in for built-in ones (`replaces`) for the objects it applies to.
 */

/** What every section is given, built once per render of the panel. */
export interface ObjectSectionContext {
  readonly o: SlideObject;
  /** The live lock or a locked object (design/27 §11 "Locked objects"): every field but the box read-only. */
  readonly readOnly: boolean;
  /** The live lock alone: a locked object's box stays editable. */
  readonly liveLocked: boolean;
  readonly locked: boolean;
  /**
   * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): the object's user lock. With one, `liveLocked` is set too (the box,
   * rotation, flips and placement are read-only), and with Lock (`'all'`) `readOnly` as well.
   */
  readonly userLock?: UserLock;
  /** The live lock itself (a presentation on air), when `liveLocked` also stands for a user lock. */
  readonly onAir?: boolean;
  readonly slideId: string;
  readonly slide: Slide | undefined;
  readonly draft: Presentation;
  /** The slide's lyric box (its `lyricObjectId`, else its first text object). */
  readonly isLyric: boolean;
  /** The lyric box of a themed presentation: style and box edits mark theme overrides. */
  readonly themed: boolean;
  /** The slide's theme overrides (`Slide.overrides`). */
  readonly marks: ReadonlySet<string>;
  /**
   * Changes the object as one step of the editor's history (`key` merges typing into one step); nothing
   * under the live lock, and only the box (`overridePath` 'box') of a locked object. `overridePath` marks
   * a theme override on a themed lyric box (several for a choice that sets several fields: a contrast
   * choice sets both `style.outline` and `style.shadow`).
   */
  set(fn: (x: SlideObject) => SlideObject, key?: string, overridePath?: string | readonly string[]): void;
}

export interface ObjectSection {
  /** Unique; the built-ins' are the keys of `OBJECT_SECTION_ORDER`. */
  readonly id: string;
  /** Where it goes: the built-ins sit at `OBJECT_SECTION_ORDER`; equal orders keep their listing order. */
  readonly order: number;
  /** Whether it shows for `o`. */
  applies(o: SlideObject): boolean;
  /**
   * Whether it has anything to show for this object on this slide (absent: always). A group of the options panel whose
   * sections all have nothing is left out, rather than a header over an empty space.
   */
  readonly filled?: (c: ObjectSectionContext) => boolean;
  /** Built-in sections it stands in for, for the objects it applies to. */
  readonly replaces?: readonly string[];
  /** The section, rendered as a component (it may hold state of its own). */
  readonly Component: (c: ObjectSectionContext) => ReactNode;
  /** Whether the editor-tools switches show it at all (absent: always); the panel leaves it out otherwise. */
  readonly when?: (t: EditorTools) => boolean;
  /**
   * ed1 EO-2 (`OPTIONS_PANEL_ON`): the panel group it sits in (absent: Advanced, so a section registered later
   * still shows). `frame` and `quick` are the heading/notes and the quick row above the groups.
   */
  readonly group?: SectionGroup | 'frame' | 'quick';
  /** ed1 EO-2: the non-default values inside it, in words, for its group's header ("Shadow", "Glow 18 px"). */
  readonly summary?: (o: SlideObject) => readonly string[];
  /**
   * ed1 EO-2: the stored path the whole section writes (`data-field` on its anchor in the options panel), for a
   * section whose own controls are not tagged one by one (a table's cells, a chart's data: track ed2's).
   */
  readonly home?: string;
}

/** ed1 EO-2: the four foldable groups of the options panel, in order. */
export type SectionGroup = 'content' | 'look' | 'arrange' | 'advanced';
export const GROUP_ORDER: readonly SectionGroup[] = ['content', 'look', 'arrange', 'advanced'];
export const GROUP_LABEL: Record<SectionGroup, string> = {
  content: 'Content',
  look: 'Look',
  arrange: 'Arrange',
  advanced: 'Advanced',
};

/** The built-in sections, in the panel's order (ObjectPanel.tsx). */
export const OBJECT_SECTION_ORDER = {
  heading: 100,
  notes: 200,
  text: 300,
  textStyle: 320,
  placement: 350,
  box: 400,
  opacity: 500,
  video: 690,
  picture: 700,
  slideOps: 900,
  shape: 1000,
} as const;

/** Sections the M9 editor tracks add, one line each (a table's cells in place of the shape fields). */
export const OBJECT_SECTIONS: readonly ObjectSection[] = [
  {
    id: 'table',
    order: OBJECT_SECTION_ORDER.shape,
    applies: (o) => o.type === 'shape' && !!o.table,
    replaces: ['shape'],
    Component: TableSection,
    group: 'content',
    home: 'table',
  },
  // Track K (design-editor-tools §3.6): a chart's type, elements, title and data in place of the shape fields.
  {
    id: 'chart',
    order: OBJECT_SECTION_ORDER.shape,
    applies: (o) => o.type === 'shape' && !!o.chart && !o.table,
    replaces: ['shape'],
    when: (t) => t.charts,
    Component: ChartSection,
    group: 'content',
    home: 'chart',
  },
  // A QR code: what it opens, in place of the shape fields and of an opacity that would make it hard to scan.
  {
    id: 'qr',
    order: OBJECT_SECTION_ORDER.opacity,
    applies: (o) => o.type === 'shape' && !!o.qr,
    replaces: ['shape', 'shapeContent', 'shapeLook', 'opacity'],
    Component: QrSection,
    group: 'content',
    home: 'qr',
  },
  // Track E (design-editor-tools §3.3): Effects after Picture and after Shape, with EFFECTS_EDIT_ON.
  {
    id: 'picture-effects',
    order: 750,
    applies: (o) => effectsTarget(o) === 'picture',
    when: (t) => t.effects,
    Component: EffectsSection,
    group: 'look',
    summary: effectsSummary,
  },
  {
    id: 'shape-effects',
    order: 1050,
    applies: (o) => effectsTarget(o) === 'shape',
    when: (t) => t.effects,
    Component: EffectsSection,
    group: 'look',
    summary: effectsSummary,
  },
  // Decks: brightness and contrast, and the description.
  {
    id: 'picture-look',
    order: 760,
    applies: (o) => o.type !== 'text',
    Component: PictureLook,
    group: 'content',
  },
];

/**
 * The sections the panel renders for `o`: the built-ins and `OBJECT_SECTIONS` that apply
 * to it (and that the switches `tools` show, for a section with `when`), without those an applying section
 * replaces, by order (stable).
 */
export function objectSectionsFor(
  o: SlideObject,
  builtins: readonly ObjectSection[],
  tools?: EditorTools,
): ObjectSection[] {
  const all = [...builtins, ...OBJECT_SECTIONS].filter(
    (s) => s.applies(o) && (!s.when || (!!tools && s.when(tools))),
  );
  const replaced = new Set(all.flatMap((s) => s.replaces ?? []));
  return all
    .filter((s) => !replaced.has(s.id))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.order - b.s.order || a.i - b.i)
    .map((x) => x.s);
}

/** ed1 EO-2: the sections of `o` by panel place (`objectSectionsFor`'s list, each in exactly one). */
export type GroupedSections = Record<SectionGroup | 'frame' | 'quick', ObjectSection[]>;

export function groupedSectionsFor(
  o: SlideObject,
  builtins: readonly ObjectSection[],
  tools?: EditorTools,
): GroupedSections {
  const out: GroupedSections = { frame: [], quick: [], content: [], look: [], arrange: [], advanced: [] };
  for (const s of objectSectionsFor(o, builtins, tools)) out[s.group ?? 'advanced'].push(s);
  return out;
}

/** A group's header summary: its sections' non-default values, in order, each once. */
export function groupSummary(sections: readonly ObjectSection[], o: SlideObject): string[] {
  const out: string[] = [];
  for (const s of sections) for (const w of s.summary?.(o) ?? []) if (!out.includes(w)) out.push(w);
  return out;
}

/**
 * ed1 EO-5 (`MULTI_PANEL_ON`): an action of the multi-selection panel another track provides (d/ed2's Group),
 * rendered by order; nothing renders when none is registered.
 */
export interface SelectionAction {
  readonly id: string;
  readonly order: number;
  readonly Component: (p: { ids: readonly string[]; readOnly: boolean }) => ReactNode;
}

const selectionActions: SelectionAction[] = [];

/** Add a selection action (like objectBars.ts `registerBarAction`); returns its removal. */
export function registerSelectionAction(a: SelectionAction): () => void {
  selectionActions.push(a);
  return () => {
    const i = selectionActions.indexOf(a);
    if (i >= 0) selectionActions.splice(i, 1);
  };
}

/** The registered selection actions, by order (stable). */
export function selectionActionsList(): SelectionAction[] {
  return selectionActions
    .map((a, i) => ({ a, i }))
    .sort((x, y) => x.a.order - y.a.order || x.i - y.i)
    .map((x) => x.a);
}
