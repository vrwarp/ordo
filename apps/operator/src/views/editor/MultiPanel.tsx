import type { SlideObject } from '@ordo/domain';
import { useState } from 'react';
import { BoxAlignIcon } from '../../components/AlignIcons.tsx';
import { Select, SliderNumberField } from '../../components/fields.tsx';
import { moveSelectionUnits, placeSelection, setSelectionOpacity } from './actions.ts';
import { selectObject, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { SelectionBox } from './GroupPanel.tsx';
import { objectLabel } from './objectName.ts';
import { gestureKey } from './history.ts';
import { LockControl } from './LockControl.tsx';
import { userLockOf } from './ops/userLock.ts';
import { selectionActionsList } from './objectSections.ts';
import {
  type AlignTo,
  alignedBox,
  alignToSelection,
  distribute,
  placementArea,
  selectionUnits,
} from './placement.ts';

/*
 * ed1 EO-5 (`MULTI_PANEL_ON`): the panel for 2+ selected objects. A heading "N objects"; Arrange: align to each
 * other (the selection's bounds), align to the slide (as the one-object bar), distribute horizontally / vertically
 * (3+ units: a group counts as one), the selection's box; Opacity applied to all, showing "Mixed" until moved; and
 * the actions other tracks register (`registerSelectionAction`: d/ed2's Group). Each action is one undo step.
 * Follow-up 0.17.0 item 3 (`MULTI_SELECT_ONE_ON`): under the heading, "Select one" (the group note's control).
 */

const ALIGNS: readonly [AlignTo, string][] = [
  ['left', 'left'],
  ['cx', 'center'],
  ['right', 'right'],
  ['top', 'top'],
  ['cy', 'middle'],
  ['bottom', 'bottom'],
];

let drags = 0;

/**
 * Follow-up 0.17.0 item 3 (`MULTI_SELECT_ONE_ON`): the selected objects in z order by their labels; picking one
 * selects it alone (a group member then opens inside its group, as Alt-click does). Locked objects are listed and
 * can be picked; a fixed background is never in a selection. On a touch screen it is the native Select (44 px).
 */
export function MultiSelectOne({ objects }: { objects: readonly SlideObject[] }) {
  const primary = objects[objects.length - 1]!;
  return (
    <Select
      label="Select one"
      value={primary.id}
      options={objects.map((o) => ({ value: o.id, label: objectLabel(o) }))}
      onChange={(id) => selectObject(id)}
    />
  );
}

export function MultiPanel({
  objects,
  liveLocked,
}: {
  objects: readonly SlideObject[];
  liveLocked: boolean;
}) {
  const draft = useEditor((s) => s.draft);
  const area = placementArea(draft);
  const units = selectionUnits(objects);
  const ids = objects.map((o) => o.id);
  const tools = useEditorTools();
  // Review editor-7: Opacity applies to the unlocked objects only (a locked one keeps its own, and so does a Lock,
  // follow-up 0.17.0 item 2).
  const free = objects.filter(
    (o) => o.locked !== true && userLockOf(o, tools) !== 'all' && !(o.type === 'shape' && o.qr),
  );
  const ops = new Set(free.map((o) => o.opacity));
  const mixed = ops.size > 1;
  const [drag, setDrag] = useState<number | undefined>(undefined);
  const primary = objects[objects.length - 1]!;
  const shown = free[free.length - 1] ?? primary;
  const selectOne = tools.options?.multiSelectOne === true;
  return (
    <div className="col multi-panel" style={{ gap: 10 }} data-multi-panel>
      <b>{objects.length} objects</b>
      {selectOne && <MultiSelectOne objects={objects} />}
      {/* Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): Lock for every selected object; Unlock when all are locked. */}
      {tools.objectLock && <LockControl objects={objects} disabled={liveLocked} />}
      <section className="col" style={{ gap: 8 }}>
        <h4>Arrange</h4>
        <span className="muted small">Align to each other</span>
        <div className="ed-align-bar" role="group" aria-label="Align to each other">
          {ALIGNS.map(([k, word]) => (
            <button
              key={k}
              type="button"
              className="small"
              disabled={liveLocked}
              title={
                word === 'center' || word === 'middle'
                  ? `Align ${word}s to each other`
                  : `Align ${word} edges to each other`
              }
              aria-label={`Align ${word} to each other`}
              onClick={() => moveSelectionUnits(alignToSelection(objects, k))}
            >
              <BoxAlignIcon to={k} />
            </button>
          ))}
        </div>
        <span className="muted small">Align to slide</span>
        <div className="ed-align-bar" role="group" aria-label="Align to slide">
          {ALIGNS.map(([k, word]) => (
            <button
              key={k}
              type="button"
              className="small"
              disabled={liveLocked}
              title={`Align ${word} to slide`}
              aria-label={`Align ${word} to slide`}
              onClick={() => placeSelection((from) => alignedBox(from, area, k))}
            >
              <BoxAlignIcon to={k} />
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 6 }}>
          {(
            [
              ['x', 'Space evenly horizontally'],
              ['y', 'Space evenly vertically'],
            ] as const
          ).map(([axis, label]) => (
            <button
              key={axis}
              type="button"
              className="small"
              disabled={liveLocked || units.length < 3}
              aria-label={label}
              title={units.length < 3 ? 'Select three or more objects to space evenly' : label}
              onClick={() => moveSelectionUnits(distribute(objects, axis))}
            >
              {label}
            </button>
          ))}
        </div>
        <SelectionBox o={primary} readOnly={liveLocked} onChange={() => {}} />
      </section>
      <SliderNumberField
        label={mixed && drag === undefined ? 'Opacity (mixed)' : 'Opacity'}
        name="Opacity"
        value={mixed ? 100 : Math.round(shown.opacity * 100)}
        min={0}
        max={100}
        sliderMin={0}
        sliderMax={100}
        suffix="%"
        disabled={liveLocked || !free.length}
        field="opacity"
        onDragStart={() => setDrag(++drags)}
        onDragEnd={() => setDrag(undefined)}
        onValue={(v) =>
          setSelectionOpacity(
            ids,
            v / 100,
            drag === undefined ? 'opacity:sel' : gestureKey('opacity:sel', drag),
          )
        }
        onCommit={(v) => setSelectionOpacity(ids, v / 100, 'opacity:sel')}
      />
      {selectionActionsList().map((a) => (
        <a.Component key={a.id} ids={ids} readOnly={liveLocked} />
      ))}
    </div>
  );
}
