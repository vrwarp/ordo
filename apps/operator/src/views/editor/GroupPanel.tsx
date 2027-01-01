import { type Box, type SlideObject, TEXT_OVERFLOW_LABEL } from '@ordo/domain';
import { type ReactNode, useRef, useState } from 'react';
import { BoxEditor, NumberField, Select } from '../../components/fields.tsx';
import { setSelectionBox } from './actions.ts';
import { ungroupSelection, setPairBox } from './actions/groups.ts';
import { selectObject, selectObjects, slideInEdit, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { LOCKED_LABEL, objectLabel } from './objectName.ts';
import { groupBox, groupMembers, hasGroup, isLocked, keepsAspect } from './ops/group.ts';
import { pairOf, pairSelected } from './ops/shapeText.ts';

/*
 * The Object panel's parts for the selection (M4 item B; design/27 §11 item 5 and "Locked objects"): the
 * locked note, the group note, and the box editor, which edits the group box when several objects are
 * selected. Each store-bound part has a props-only `…View` rendered by the tests.
 */

/** Whether an object turns: the canvas has no rotate handle for a locked object, nor for a table. */
const turns = (o: SlideObject) => !isLocked(o) && !(o.type === 'shape' && o.table);

/** A fieldset that only groups (no border), so `disabled` reaches every control inside it. */
const BARE = { border: 0, margin: 0, padding: 0, minWidth: 0 } as const;

/**
 * 'From PowerPoint (not editable)': a locked object (PowerPoint art for a chart, SmartArt or WordArt, table
 * grids) can be moved, resized, deleted and put in front or behind; its text, style and geometry fields are
 * read-only.
 */
export function LockedNote({ o }: { o: SlideObject }) {
  if (!isLocked(o)) return null;
  return (
    <div className="col" style={{ gap: 4 }} data-locked-note>
      <span>
        <span className="tag amber">{LOCKED_LABEL}</span>
      </span>
      <span className="muted small">
        PowerPoint drew this{keepsAspect(o) ? ' picture' : ''}: move it, resize it
        {keepsAspect(o) ? ' (it keeps its shape)' : ''}, delete it or put it in front or behind. To change
        what it shows, edit it in PowerPoint and re-import.
      </span>
    </div>
  );
}

/** The group note for the open slide's selection (store-bound). */
export function GroupNote({ o, readOnly }: { o: SlideObject; readOnly: boolean }) {
  const slide = useEditor((s) => slideInEdit(s.draft, s.slideId, s.shapeWords));
  const ids = useEditor((s) => s.objectIds);
  const groupCmd = useEditorTools().groupCmd;
  if (!slide) return null;
  const selected = slide.objects.filter((x) => ids.includes(x.id));
  const groupIds = groupMembers(slide, o.id);
  const group = slide.objects.filter((x) => groupIds.includes(x.id));
  // A shape with its words: the panel's switch says which of the two it edits.
  const pair = pairOf(slide.objects, o.id);
  if (pair && group.length === 2) return null;
  return (
    <GroupNoteView
      primary={o}
      selected={pair && selected.length === 2 ? [o] : selected}
      group={group}
      readOnly={readOnly}
      onSelectOne={(id) => selectObject(id)}
      onSelectGroup={() => selectObjects(groupIds, o.id)}
      onUngroup={ungroupSelection}
      groupCmd={groupCmd}
    />
  );
}

/** Whether `objects` are exactly the members of one group (`origin.group`), two or more of them. */
function isOneGroup(objects: readonly SlideObject[]): boolean {
  const g = objects[0]?.origin?.group;
  return objects.length > 1 && g !== undefined && objects.every((o) => o.origin?.group === g);
}

/**
 * What the selection is and what the fields below edit: several objects selected together (a PowerPoint
 * group, a shape with its text, or gathered with Shift-click) move, resize and delete as one, and the fields
 * edit the primary one; a member selected alone (Alt-click, a long press on touch) can take its group back.
 * Every canvas gesture has its control here: 'Select one' for Alt-click, 'Select the group', 'Ungroup'.
 */
export function GroupNoteView(props: {
  primary: SlideObject;
  selected: readonly SlideObject[];
  /** The primary's group (itself alone when it has none). */
  group: readonly SlideObject[];
  readOnly: boolean;
  onSelectOne: (id: string) => void;
  onSelectGroup: () => void;
  onUngroup: () => void;
  /** 0.18 ES2 (`GROUP_CMD_ON`): the reworded notes ("Group of N", "Inside a group of N"). */
  groupCmd?: boolean;
}) {
  const { primary, selected, group } = props;
  const grouped = hasGroup(selected);
  // Both states draw the same container, so focus can stay on it when a button here changes the selection.
  const note = useRef<HTMLDivElement>(null);
  const then = (fn: () => void) => () => {
    fn();
    setTimeout(() => note.current?.focus(), 0);
  };
  const box = { ref: note, tabIndex: -1, role: 'group', 'aria-label': 'Selection', 'data-group-note': '' };
  if (selected.length > 1)
    return (
      <div className="banner blue small col" style={{ gap: 6 }} {...box}>
        <span title="They move, resize, delete and duplicate together. Alt-click an object (a long press on touch) to select it alone.">
          {props.groupCmd && isOneGroup(selected)
            ? `Group of ${selected.length}${selected.every((o) => o.origin?.src === 'pptx') ? ' (from PowerPoint)' : ''}`
            : `${selected.length} objects selected${!props.groupCmd && grouped ? ', a group from PowerPoint' : ''}`}
          . The fields below change the {objectLabel(primary, { inSentence: true })} only.
          {primary.type === 'text' &&
            selected.filter((o) => o.type === 'text' && !isLocked(o)).length > 1 &&
            ` ${TEXT_OVERFLOW_LABEL} sets every selected text box.`}
        </span>
        <div className="row wrap">
          <Select
            label="Select one"
            value={primary.id}
            options={selected.map((o) => ({ value: o.id, label: objectLabel(o) }))}
            onChange={props.onSelectOne}
          />
          {grouped && (
            <button type="button" className="small" disabled={props.readOnly} onClick={then(props.onUngroup)}>
              Ungroup
            </button>
          )}
        </div>
      </div>
    );
  if (group.length > 1)
    return (
      <div className="banner blue small col" style={{ gap: 6 }} {...box}>
        {props.groupCmd ? (
          <span>
            Inside a group of {group.length}: moving or resizing it now leaves the others where they are.
          </span>
        ) : (
          <span>
            Selected alone: one of a group of {group.length} objects. Moving or resizing it now leaves the
            others where they are.
          </span>
        )}
        <div className="row wrap">
          <button type="button" className="small" onClick={then(props.onSelectGroup)}>
            Select the group ({group.length})
          </button>
          <button type="button" className="small" disabled={props.readOnly} onClick={props.onUngroup}>
            Take out of group
          </button>
        </div>
      </div>
    );
  return null;
}

/**
 * The Object panel's box editor (store-bound): the primary object's box, or the group box when several
 * objects are selected (`setSelectionBox`: every member scaled and moved with it).
 */
export function SelectionBox(props: {
  o: SlideObject;
  readOnly: boolean;
  onChange: (box: Box) => void;
  /** ed1 EO-1: the rotation slider field for one object (absent: the number field, 0.15.0). */
  rotationSlider?: ReactNode;
  /** ed1 EO-2/EO-6: the box without Rotation (the quick row holds it, or a table never turns). */
  noRotation?: boolean;
}) {
  const slide = useEditor((s) => slideInEdit(s.draft, s.slideId, s.shapeWords));
  const ids = useEditor((s) => s.objectIds);
  const selected = slide?.objects.filter((x) => ids.includes(x.id)) ?? [];
  const pair = pairSelected(slide?.objects ?? [], ids);
  const box = selected.length > 1 && !pair ? groupBox(selected) : undefined;
  // 0.18 ES4 (GROUP_SCALE_ON): a whole group's W/H keep its aspect and scale its content, as its corner resize.
  const whole = useEditorTools().groupScale && !!slide && wholeGroupSelected(selected, slide.objects);
  if (box)
    return (
      <GroupBoxView
        box={box}
        canTurn={selected.every(turns)}
        readOnly={props.readOnly}
        keepsAspect={whole}
        onChange={(next) => {
          const w = selectionBoxWrite(box, next, whole);
          setSelectionBox(w.to, { scaleContent: w.scaleContent, contentScale: w.contentScale });
        }}
      />
    );
  return (
    <ObjectBoxView
      o={pair?.shape ?? props.o}
      readOnly={props.readOnly}
      onChange={pair ? (b) => setPairBox(pair.shape.id, b) : props.onChange}
      rotationSlider={props.rotationSlider}
      noRotation={props.noRotation}
    />
  );
}

/**
 * One object's box: X, Y, W, H and Rotation. A locked object and a table do not turn (no Rotation), and a locked art
 * picture keeps its aspect: changing W sets H to match, and the other way round.
 */
export function ObjectBoxView(props: {
  o: SlideObject;
  readOnly: boolean;
  onChange: (box: Box) => void;
  rotationSlider?: ReactNode;
  noRotation?: boolean;
}) {
  const { o } = props;
  return (
    <fieldset disabled={props.readOnly} style={BARE}>
      <BoxEditor
        value={o.box}
        rotation={turns(o) && !props.noRotation}
        rotationSlider={props.rotationSlider}
        onChange={(b) => props.onChange(keepsAspect(o) ? withAspect(o.box, b) : b)}
      />
    </fieldset>
  );
}

/**
 * 0.18 ES4: whether `selected` is one whole group (two or more members of one `origin.group`, all of them and
 * nothing else), as the canvas's corner resize decides (SlideCanvas.tsx `wholeGroup`).
 */
export function wholeGroupSelected(
  selected: readonly SlideObject[],
  objects: readonly SlideObject[],
): boolean {
  const g = selected[0]?.origin?.group;
  if (selected.length < 2 || g === undefined) return false;
  if (!selected.every((o) => o.origin?.group === g)) return false;
  return groupMembers({ objects: [...objects] }, selected[0]!.id).length === selected.length;
}

/**
 * What the panel's group box writes for the fields' `next` box: a whole group (`whole`) keeps the aspect of `from`
 * (the side typed leads) and scales its content; any other selection takes `next` as typed, boxes only (0.15.0).
 * `contentScale` is the typed side's factor: `withAspect` rounds the other side to a whole pixel, which can move
 * its factor past `uniformScale`'s tolerance (400x300 to W 250 gives H 188), so the content factor is not
 * worked out again from the rounded box.
 */
export function selectionBoxWrite(
  from: Box,
  next: Box,
  whole: boolean,
): { to: Box; scaleContent: boolean; contentScale?: number } {
  if (!whole) return { to: next, scaleContent: false };
  const to = withAspect(from, next);
  if (!(from.w > 0 && from.h > 0)) return { to, scaleContent: true };
  // The side typed leads, as in `withAspect`.
  const contentScale = next.w !== from.w ? next.w / from.w : next.h !== from.h ? next.h / from.h : 1;
  return { to, scaleContent: true, contentScale };
}

/** `next` with the aspect of `prev` kept: the side that changed leads. */
export function withAspect(prev: Box, next: Box): Box {
  if (!(prev.w > 0 && prev.h > 0)) return next;
  if (next.w !== prev.w) return { ...next, h: Math.max(1, Math.round((next.w * prev.h) / prev.w)) };
  if (next.h !== prev.h) return { ...next, w: Math.max(1, Math.round((next.h * prev.w) / prev.h)) };
  return next;
}

/**
 * The group box of a multi-object selection: X, Y, W and H of the members' bounding box (setting them scales
 * and moves every member; font sizes do not scale), and 'Rotate by', which turns the members about the group
 * centre (the canvas's rotate handle), left out when one of them does not turn.
 */
export function GroupBoxView(props: {
  box: Box;
  canTurn: boolean;
  readOnly: boolean;
  onChange: (to: Box) => void;
  /** 0.18 ES4: a whole group: W and H keep its aspect (said under the fields). */
  keepsAspect?: boolean;
}) {
  const { box } = props;
  // 'Rotate by' is an action, not a value: it shows 0 again after each turn.
  const [turned, setTurned] = useState(0);
  return (
    <fieldset disabled={props.readOnly} className="col" style={{ ...BARE, gap: 8 }} data-group-box>
      <BoxEditor value={box} rotation={false} onChange={props.onChange} />
      {props.keepsAspect && (
        <span className="muted small" data-group-aspect>
          Width and height keep the group’s proportions; its text and lines scale with it.
        </span>
      )}
      {props.canTurn && (
        <NumberField
          key={turned}
          label="Rotate by"
          value={0}
          min={-360}
          max={360}
          suffix="°"
          width={70}
          onChange={(deg) => {
            setTurned((n) => n + 1);
            if (deg) props.onChange({ ...box, rotation: deg });
          }}
        />
      )}
    </fieldset>
  );
}
