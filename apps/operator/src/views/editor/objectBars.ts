import type { Presentation, SlideObject } from '@ordo/domain';
import type { ReactNode } from 'react';
import { TableBar } from './TableTools.tsx';

/*
 * The floating bar's bars (design/15 "Object bars"; the floating bar's counterpart of the Object panel's
 * sections, objectSections.ts): FloatingContextBar.tsx shows, over the selection, the one bar that is first by
 * `order` among those that apply to the primary object. Its built-in bars
 * (`BUILTIN_BARS` there) are a multi-object selection's, a text box's, a plain shape's (not a table, a chart or a
 * decoration: the shape bar writes the legacy fields only an older build draws for those), a picture's and the
 * neutral bar (what the object is, Arrange, Duplicate, Delete, More…), which takes every object no other bar
 * claims, every locked one among them. M9's editor tracks add theirs with one line in `OBJECT_BARS` (the table's here;
 * a chart's and a decoration's when their tracks add them).
 */

/** What every bar is given, built once per render of the floating bar. */
export interface ObjectBarContext {
  /** The primary selected object. */
  readonly o: SlideObject;
  /** The live lock or a locked object: the bar's fields are disabled (its tail actions follow the lock). */
  readonly off: boolean;
  /** The live lock alone. */
  readonly readOnly: boolean;
  /**
   * Changes the object as one step of the editor's history (`key` merges repeated edits into one step);
   * nothing under the live lock, and only the box (`overridePath` 'box') of a locked object. `overridePath`
   * marks a theme override on a themed lyric box.
   */
  setObj(fn: (x: SlideObject) => SlideObject, key?: string, overridePath?: string | string[]): void;
  /** Arrange (with Ungroup), Duplicate, Delete and More…: every bar ends with them. */
  readonly tailActions: ReactNode;
  /** The text selection of the box (or table cell) being edited (`EditorState.textRange`). */
  readonly range: { start: number; end: number };
  readonly slideId: string;
  readonly draft: Presentation;
  /** How many objects are selected (the multi-object bar's count). */
  readonly count: number;
  /**
   * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): Lock position only on every selected object (the position tools are
   * left out; a Lock shows its own bar). Undefined otherwise and with the switch off.
   */
  readonly held?: 'all' | 'position';
  /**
   * The registered actions of one group of a kind of bar (track I's slot registry, `registerBarAction`); nothing
   * with track I off. Optional so a bar rendered on its own (a test) needs none.
   */
  readonly slotsFor?: (kind: BarAction['kind'], group: BarAction['group']) => ReactNode;
}

export interface ObjectBar {
  /** Unique; the built-ins' are the keys of `OBJECT_BAR_ORDER`. */
  readonly id: string;
  /** Where it ranks: the first applying bar by order shows; equal orders keep their listing order. */
  readonly order: number;
  /** Which selections it is for: one object (the default) or several. */
  readonly selection?: 'one' | 'many';
  /** Whether it shows for `o`, the primary selected object. */
  applies(o: SlideObject): boolean;
  /** The bar, rendered as a component (it may hold state of its own). */
  readonly Component: (c: ObjectBarContext) => ReactNode;
}

/** The built-in bars' ranks (FloatingContextBar.tsx). The neutral bar is last: it applies to everything. */
export const OBJECT_BAR_ORDER = {
  multi: 100,
  text: 200,
  shape: 300,
  qr: 350,
  picture: 400,
  neutral: 10_000,
} as const;

/** Bars the M9 editor tracks add, one line each (a table's, design/15 "Table editing"). */
export const OBJECT_BARS: readonly ObjectBar[] = [
  {
    id: 'table',
    order: OBJECT_BAR_ORDER.shape,
    applies: (o) => o.type === 'shape' && !!o.table && !o.locked,
    Component: TableBar,
  },
];

/**
 * The bar the floating bar shows for primary object `o` (`many`: several objects are selected): among the
 * built-ins and `OBJECT_BARS` for that kind of selection that apply to `o`, the first by order (stable).
 * Undefined only when no bar applies, which the built-ins' neutral bar rules out.
 */
export function objectBarFor(
  o: SlideObject,
  many: boolean,
  builtins: readonly ObjectBar[],
): ObjectBar | undefined {
  const want = many ? 'many' : 'one';
  return [...builtins, ...OBJECT_BARS]
    .filter((b) => (b.selection ?? 'one') === want && b.applies(o))
    .sort((p, q) => p.order - q.order)[0];
}

/**
 * Track I's bar slot registry (design-editor-tools §5 "Bar slot registry"): the tail actions end every bar and
 * the first applying bar wins, so neither can place an action of one kind. A track registers its action for a
 * kind of built-in bar (W: Bend on text; S: Change shape on shapes, Crop to shape on pictures; E: Effects on
 * shapes and pictures); the text, shape and picture bars render the registered actions by order, in the group each
 * names, with INSERT_SURFACE_ON (`ObjectBarContext.slotsFor`).
 */
export interface BarAction {
  readonly id: string;
  readonly kind: 'text' | 'shape' | 'picture';
  /** Where in the bar: with what the object is (Crop to shape), or with how it looks (Bend, Effects). */
  readonly group: 'main' | 'look';
  readonly order: number;
  readonly Component: (c: ObjectBarContext) => ReactNode;
}

const barActions: BarAction[] = [];

/** Add an action to a kind of bar; returns its removal. */
export function registerBarAction(a: BarAction): () => void {
  barActions.push(a);
  return () => {
    const i = barActions.indexOf(a);
    if (i >= 0) barActions.splice(i, 1);
  };
}

/** The actions registered for `group` of `kind`'s bar, by order (stable). */
export function barActionsFor(kind: BarAction['kind'], group: BarAction['group']): BarAction[] {
  return barActions
    .filter((a) => a.kind === kind && a.group === group)
    .map((a, i) => ({ a, i }))
    .sort((p, q) => p.a.order - q.a.order || p.i - q.i)
    .map((x) => x.a);
}
