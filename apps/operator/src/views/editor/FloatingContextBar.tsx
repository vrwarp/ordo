import type { SlideObject, TextObject } from '@ordo/domain';
import { type ReactNode, useState } from 'react';
import { BoxAlignIcon } from '../../components/AlignIcons.tsx';
import { fmtShortcut } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import {
  alignSelection,
  copySelection,
  duplicateSelection,
  groupSelection,
  lockSelection,
  pictureToBackground,
  replacePictureWith,
} from './actions.ts';
import { groupCommandFor, ungroupSelection } from './actions/groups.ts';
import { useLibrary } from '../../state/library.ts';
import { LineBar } from './LineBar.tsx';
import { spreadable, spreadSelection } from './textCommands.ts';
import { MediaPickerDialog } from './BackgroundPicker.tsx';
import { BarGroup } from './BarGroup.tsx';
import { endCrop, startCrop, useCropMode } from './CropControl.tsx';
import { change, openChartGrid, slideInEdit, useEditor } from './editorStore.ts';
import { loops, replaceVideo, setPlay } from './mediaOps.ts';
import { ObjectActions } from './ObjectActions.tsx';
import { LOCKED_LABEL, objectName, shapeName } from './objectName.ts';
import { DASHES, DashSample, geomInfo, OutlinePill, ShapeFillPill, withDash } from './ObjectShapeFields.tsx';
import { getSlide, markOverride, updateObject, updateSlide } from './ops.ts';
import { hasGroup, isLocked } from './ops/group.ts';
import { pairSelected } from './ops/shapeText.ts';
import { useEditorTools } from './editorTools.ts';
import {
  barActionsFor,
  type ObjectBar,
  type ObjectBarContext,
  OBJECT_BAR_ORDER,
  objectBarFor,
} from './objectBars.ts';
import { coversSlide } from './ops/slides.ts';
import { type UserLock, userLockOf } from './ops/userLock.ts';
import type { AlignTo } from './placement.ts';
import { editQr } from './qrEdit.ts';
import { ShapeBarChangeShape } from './editorParts.tsx';
import { TextFloatingControls, textObjectStyle } from './TextControls.tsx';
// Tracks S, W and E register `Crop to shape ▾`, `Bend ▾` and `Effects ▾` on the bars (bar slot registry) in
// editorParts.tsx, imported above; each action's module loads on first use.

/** The multi-selection bar's Align menu: where, and what it says. */
const ALIGN_ITEMS: readonly [AlignTo, string][] = [
  ['left', 'Align left'],
  ['cx', 'Center horizontally'],
  ['right', 'Align right'],
  ['top', 'Align top'],
  ['cy', 'Center vertically'],
  ['bottom', 'Align bottom'],
];

export interface FloatingContextBarProps {
  readOnly: boolean;
  onToggleDrawer: () => void;
  /** In Decks' toolbar: arranging, duplicating and deleting are in its menus. */
  docked?: boolean;
}

/**
 * Proposal B ("Canvas-First") Floating Contextual Formatting & Action Bar:
 * Floats cleanly above the selected object on the stage so 90% of formatting happens in-context
 * without a permanent right sidebar, while `More…` opens the focused Slide-Over Tune Drawer.
 *
 * Every bar is built alike (design/15 "Object bars"): groups with a line between them (`BarGroup`), first what the object
 * is or holds, then how it looks, then the same tail; flat buttons of one height; a box only around what is typed or
 * picked in place (the font, the size); words where a picture would not do. A bar too long for its pane goes on in a
 * second row by whole groups.
 *
 * Which bar shows is the bar registry's choice (objectBars.ts, design/15 "Object bars"): the built-in bars
 * below (`BUILTIN_BARS`), the M9 tracks' (`OBJECT_BARS`) and any registered one, first by order among those
 * that apply to the primary object; every bar ends with the same tail actions.
 */
export function FloatingContextBar({ readOnly, onToggleDrawer, docked }: FloatingContextBarProps) {
  const draft = useEditor((s) => s.draft);
  const slideId = useEditor((s) => s.slideId);
  const objectId = useEditor((s) => s.objectId);
  const objectIds = useEditor((s) => s.objectIds);
  const range = useEditor((s) => s.textRange);
  const shapeWords = useEditor((s) => s.shapeWords);
  const tools = useEditorTools();

  if (!draft || !slideId || !objectId) return null;
  const slide = slideInEdit(draft, slideId, shapeWords);
  const pair = pairSelected(slide?.objects ?? [], objectIds);
  const o = pair?.shape ?? slide?.objects.find((x) => x.id === objectId);
  if (!o) return null;

  const locked = isLocked(o);
  const off = readOnly || locked;
  const selectedObjs = slide?.objects.filter((x) => objectIds.includes(x.id)) ?? [];
  const grouped = hasGroup(selectedObjs);
  const multi = objectIds.length > 1;
  // Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): the selection's lock when every selected object has one (Lock when
  // all are Locks); a mixed selection's actions act on its unlocked members. Off: undefined.
  const locks = (selectedObjs.length ? selectedObjs : [o]).map((x) => userLockOf(x, tools));
  const held: UserLock | undefined = locks.every((l) => l === 'all')
    ? 'all'
    : locks.every((l) => l)
      ? 'position'
      : undefined;
  if (held === 'all') return <LockedBar o={o} count={objectIds.length} readOnly={readOnly} />;

  const isSong = draft.kind === 'song';
  // A table, a chart or a picture is never the lyric box, whatever `lyricObjectId` names.
  const isLyric =
    isSong &&
    o.type === 'text' &&
    (slide?.lyricObjectId === o.id ||
      (!slide?.lyricObjectId && slide?.objects.find((x) => x.type === 'text')?.id === o.id));
  const themed = isLyric && !!draft.themeId;

  const setOn = (
    id: string,
    fn: (x: SlideObject) => SlideObject,
    key?: string,
    overridePath?: string | string[],
  ) => {
    const paths =
      overridePath === undefined ? [] : typeof overridePath === 'string' ? [overridePath] : overridePath;
    if (readOnly || (locked && !(paths.length === 1 && paths[0] === 'box'))) return;
    // Track I: the lock as it is when the write runs, not as it was rendered (§4.5).
    if (tools.insert && useEditor.getState().liveLocked) return;
    change((p) => {
      let q = updateObject(p, slideId, id, fn);
      if (themed && paths.length) q = updateSlide(q, slideId, (s) => paths.reduce(markOverride, s));
      return q;
    }, key);
  };
  const setObj: ObjectBarContext['setObj'] = (fn, key, path) => setOn(o.id, fn, key, path);

  // 0.18 ES2 (`GROUP_CMD_ON`): what the group command offers; a group of one offers nothing (off: 0.15.0's
  // Ungroup whenever a selected object carries a group number).
  const groupCmd = tools.groupCmd
    ? slide && groupCommandFor(slide.objects, objectIds)
    : grouped
      ? 'ungroup'
      : undefined;
  // Docked in Decks' toolbar, which has Format options of its own.
  const tailActions = docked ? null : (
    <>
      {groupCmd && !readOnly && (
        <BarGroup>
          <button
            type="button"
            className="small ghost"
            title={
              groupCmd === 'group'
                ? `Group the selected objects (${fmtShortcut('G')})`
                : groupCmd === 'takeOut'
                  ? `Take out of group (${fmtShortcut('G', { shift: true })})`
                  : `Ungroup (${fmtShortcut('G', { shift: true })})`
            }
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (groupCmd === 'group' ? groupSelection() : ungroupSelection())}
          >
            {groupCmd === 'group' ? 'Group' : groupCmd === 'takeOut' ? 'Take out of group' : 'Ungroup'}
          </button>
        </BarGroup>
      )}
      <BarGroup>
        {held && (
          <button
            type="button"
            className="small ghost"
            disabled={readOnly}
            data-action="unlock"
            title="Unlock"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => lockSelection('unlock')}
          >
            Unlock
          </button>
        )}
        <ObjectActions readOnly={readOnly} inBar held={held} />
      </BarGroup>
      <BarGroup>
        <button
          type="button"
          className="small ghost"
          aria-label="More object options"
          title="Every setting of this object, in the panel"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleDrawer}
        >
          More…
        </button>
      </BarGroup>
    </>
  );

  const base: ObjectBarContext = {
    o,
    off,
    held,
    readOnly,
    setObj,
    tailActions,
    range,
    slideId,
    draft,
    count: objectIds.length,
  };
  const ctx: ObjectBarContext = tools.insert
    ? {
        ...base,
        slotsFor: (kind, group) => {
          const acts = barActionsFor(kind, group);
          return acts.length ? acts.map((a) => <a.Component key={a.id} {...base} />) : null;
        },
      }
    : base;
  if (pair)
    return (
      <PairBar {...ctx} text={pair.text} setText={(fn, key, path) => setOn(pair.text.id, fn, key, path)} />
    );
  const Bar = objectBarFor(o, multi, BUILTIN_BARS)?.Component ?? NeutralBar;
  return <Bar {...ctx} />;
}

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): a Lock (or a selection of Locks) shows only Unlock, Copy and Duplicate.
 */
function LockedBar({ o, count, readOnly }: { o: SlideObject; count: number; readOnly: boolean }) {
  return (
    <div className="ed-floating-inner" data-locked-bar>
      <BarGroup>
        <span className="ed-fbar-name">{count > 1 ? `${count} locked` : `${objectName(o)} (locked)`}</span>
        <button
          type="button"
          className="small ghost"
          disabled={readOnly}
          data-action="unlock"
          title="Unlock"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => lockSelection('unlock')}
        >
          Unlock
        </button>
        <button
          type="button"
          className="small ghost"
          aria-label="Copy object"
          title={`Copy (${fmtShortcut('C')})`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void copySelection()}
        >
          Copy
        </button>
        <button
          type="button"
          className="small ghost ed-fbar-icon"
          disabled={readOnly}
          aria-label="Duplicate object"
          title={`Duplicate (${fmtShortcut('D')})`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => duplicateSelection()}
        >
          <Icon name="copy" size={14} />
        </button>
      </BarGroup>
    </div>
  );
}

/** A selection of several objects: aligned to the slide as one block (placement.ts), as the drawer's align bar does. */
function MultiBar({ readOnly, count, tailActions, held, draft, slideId }: ObjectBarContext) {
  const ids = useEditor((s) => s.objectIds);
  const tools = useEditorTools();
  const objects = getSlide(draft, slideId)?.objects ?? [];
  const canSpace = spreadable(
    objects,
    objects.filter((o) => ids.includes(o.id)),
    tools,
  );
  const grouping = tools.groupCmd ? groupCommandFor(objects, ids) : undefined;
  return (
    <div className="ed-floating-inner">
      <BarGroup>
        <span className="ed-fbar-name">{count} selected</span>
        <Menu
          label="Align"
          title="Move them together to an edge or the middle of the slide"
          disabled={readOnly || !!held}
          items={ALIGN_ITEMS.map(([to, label]) => ({
            label: (
              <>
                <BoxAlignIcon to={to} /> {label}
              </>
            ),
            name: label,
            onSelect: () => alignSelection(to),
          }))}
        />
        {canSpace && (
          <Menu
            label="Space evenly"
            disabled={readOnly || !!held}
            items={[
              { label: 'Left to right', onSelect: () => spreadSelection('x') },
              { label: 'Top to bottom', onSelect: () => spreadSelection('y') },
            ]}
          />
        )}
        {/* Booth's bar has Group among its last actions; docked in Decks' toolbar there are none. */}
        {!tailActions && grouping && (
          <button
            type="button"
            className="small ghost"
            disabled={readOnly}
            title={`${grouping === 'group' ? 'Group' : 'Ungroup'} (${fmtShortcut('G', { shift: grouping !== 'group' })})`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (grouping === 'group' ? groupSelection() : ungroupSelection())}
          >
            {grouping === 'group' ? 'Group' : 'Ungroup'}
          </button>
        )}
      </BarGroup>
      {tailActions}
    </div>
  );
}

function TextBar({ o, range, off, setObj, tailActions, slotsFor }: ObjectBarContext) {
  if (o.type !== 'text') return null;
  return (
    <TextFloatingControls
      o={o}
      range={range}
      off={off}
      setStyle={textObjectStyle(o.id, setObj)}
      look={slotsFor?.('text', 'look')}
      tailActions={tailActions}
    />
  );
}

/** A shape with its words: how each looks, in one bar. Another shape is in the panel and the right-click menu. */
function PairBar({
  o,
  off,
  setObj,
  text,
  setText,
  tailActions,
}: ObjectBarContext & { text: TextObject; setText: ObjectBarContext['setObj'] }): ReactNode {
  if (o.type !== 'shape') return null;
  return (
    <TextFloatingControls
      o={text}
      range={WHOLE}
      off={off}
      setStyle={textObjectStyle(text.id, setText)}
      lead={
        <BarGroup>
          <ShapeFillPill o={o} disabled={off} set={setObj} word="Fill" />
          <OutlinePill o={o} disabled={off} set={setObj} word="Outline" />
        </BarGroup>
      }
      tailActions={tailActions}
    />
  );
}
const WHOLE = { start: 0, end: 0 };

/** The opacities one pick away; the panel has every percent. */
const OPACITIES = [100, 75, 50, 25];

/** How see-through the object is. */
function OpacityMenu({ o, off, setObj }: ObjectBarContext) {
  const now = Math.round(o.opacity * 100);
  return (
    <Menu
      label="Opacity"
      title={`Opacity: ${now}%`}
      disabled={off}
      items={OPACITIES.map((pct) => ({
        label: `${pct}%`,
        checked: now === pct,
        onSelect: () => setObj((x) => ({ ...x, opacity: pct / 100 }), `opacity:${o.id}`),
      }))}
    />
  );
}

/** A plain shape (no table, chart or decoration, unlocked): its geometry, fill, outline and opacity. */
function ShapeBar(ctx: ObjectBarContext) {
  const { o, off, setObj, tailActions, slotsFor } = ctx;
  // Track S: one Change shape v for every plain shape, replacing the legacy select and the name pill (§3.2).
  const shapes = useEditorTools().shapes;
  if (o.type !== 'shape') return null;
  const info = geomInfo(o);
  const line = o.shape === 'line';
  return (
    <div className="ed-floating-inner">
      <BarGroup>
        {shapes ? (
          <ShapeBarChangeShape {...ctx} />
        ) : !info ? (
          <select
            aria-label="Shape geometry"
            value={o.shape}
            disabled={off}
            className="ed-fbar-select"
            onChange={(e) =>
              setObj((x) => (x.type === 'shape' ? { ...x, shape: e.target.value as typeof o.shape } : x))
            }
          >
            <option value="rect">Rectangle</option>
            <option value="ellipse">Oval</option>
            <option value="line">Line</option>
          </select>
        ) : (
          <span className="ed-fbar-name">{shapeName(o)}</span>
        )}
      </BarGroup>
      <BarGroup>
        {!line && <ShapeFillPill o={o} disabled={off} set={setObj} word="Fill" />}
        <OutlinePill o={o} disabled={off} set={setObj} word={line ? 'Color' : 'Outline'} />
        <Menu
          label="Dash"
          face={<DashSample dash={o.dash ?? 'solid'} />}
          title={o.stroke ? 'Dash' : 'Dash: give the shape an outline first'}
          disabled={off || !o.stroke}
          items={DASHES.map((d) => ({
            label: (
              <>
                <DashSample dash={d.value} /> {d.label}
              </>
            ),
            name: d.label,
            checked: (o.dash ?? 'solid') === d.value,
            onSelect: () => setObj((x) => (x.type === 'shape' ? withDash(x, d.value) : x)),
          }))}
        />
        {shapes && <LineBar o={o} disabled={off} set={setObj} />}
      </BarGroup>
      <BarGroup>
        <OpacityMenu {...ctx} />
        {slotsFor?.('shape', 'look')}
      </BarGroup>
      {tailActions}
    </div>
  );
}

/** A picture or a video: crop, replace, use as background, loop, opacity. */
function PictureBar(ctx: ObjectBarContext) {
  const { o, off, held, setObj, tailActions, draft, slotsFor } = ctx;
  const clipId = o.type === 'image' ? o.play?.mediaId : undefined;
  const clip = useLibrary((s) => (clipId ? s.data.media.find((m) => m.id === clipId) : undefined));
  const croppingId = useCropMode((s) => s.objectId);
  const [replacingMedia, setReplacingMedia] = useState(false);
  if (o.type !== 'image') return null;
  const isCropping = croppingId === o.id;
  const canBg = coversSlide(draft, o);
  const loop = !!o.play && loops(o.play, clip);

  return (
    <div className="ed-floating-inner">
      <BarGroup>
        <button
          type="button"
          className={`small ghost${isCropping ? ' on' : ''}`}
          disabled={off}
          aria-pressed={isCropping}
          title={isCropping ? 'Done cropping' : 'Crop on the slide'}
          onClick={() => (isCropping ? endCrop() : startCrop(o.id))}
        >
          Crop
        </button>
        {slotsFor?.('picture', 'main')}
        <button
          type="button"
          className="small ghost"
          disabled={off}
          title={o.play ? 'Replace the video' : 'Replace the image'}
          onClick={() => setReplacingMedia(true)}
        >
          Replace…
        </button>
        {canBg && (
          <button
            type="button"
            className="small ghost"
            disabled={off || !!held}
            onClick={() => pictureToBackground(o.id)}
            title="Move the image to the slide’s background"
          >
            Use as background
          </button>
        )}
      </BarGroup>
      <BarGroup>
        {o.play && (
          <button
            type="button"
            className={`small ghost${loop ? ' on' : ''}`}
            disabled={off}
            aria-pressed={loop}
            title={loop ? 'The video loops continuously' : 'The video plays once'}
            onClick={() => setObj((x) => setPlay(x, { loop: !loop }))}
          >
            Loop
          </button>
        )}
        <OpacityMenu {...ctx} />
        {slotsFor?.('picture', 'look')}
      </BarGroup>
      {tailActions}
      {replacingMedia && !off && (
        <MediaPickerDialog
          title={o.play ? 'Choose a video' : 'Choose an image'}
          kinds={[o.play ? 'video' : 'image']}
          needsSize={!o.play && o.fit !== 'contain' && o.fit !== 'cover'}
          onClose={() => setReplacingMedia(false)}
          onPick={(m) => {
            if (o.play) setObj((x) => replaceVideo(x, m));
            else replacePictureWith(o.id, m);
            setReplacingMedia(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * Every object no other bar claims (a chart, a decoration, anything PowerPoint drew that ordo cannot edit): what
 * it is, then the tail actions (Arrange, Duplicate, Delete, More…). Its fields are edited in the panel, or not at all.
 */
function NeutralBar({ o, off, tailActions }: ObjectBarContext) {
  const { charts } = useEditorTools();
  return (
    <div className="ed-floating-inner">
      <BarGroup>
        <span className="ed-fbar-name">{objectName(o)}</span>
        {isLocked(o) && <span className="muted small ed-fbar-note">{LOCKED_LABEL}</span>}
        {charts && !isLocked(o) && o.type === 'shape' && o.chart && (
          <button type="button" className="small ghost" disabled={off} onClick={() => openChartGrid(o.id)}>
            Edit data
          </button>
        )}
      </BarGroup>
      {tailActions}
    </div>
  );
}

/** A QR code: what it opens, and changing it. Its look is fixed, so that it scans. */
function QrBar({ o, off, tailActions }: ObjectBarContext) {
  if (o.type !== 'shape' || !o.qr) return null;
  return (
    <div className="ed-floating-inner">
      <BarGroup>
        <span className="ed-fbar-name qr-bar-link" title={o.qr}>
          {o.qr.replace(/^https?:\/\//i, '')}
        </span>
        <button
          type="button"
          className="small ghost"
          disabled={off}
          title="What a phone opens when it scans the code"
          onClick={() => editQr(o.id)}
        >
          Change link…
        </button>
      </BarGroup>
      {tailActions}
    </div>
  );
}

/** A plain shape: no table, chart or decoration (each draws instead of the shape's legacy fields), unlocked. */
const plainShape = (o: SlideObject) => o.type === 'shape' && !o.table && !o.chart && !o.decor && !isLocked(o);
const B = OBJECT_BAR_ORDER;

/** The floating bar's own bars; M9's are added by objectBars.ts. */
export const BUILTIN_BARS: readonly ObjectBar[] = [
  { id: 'multi', order: B.multi, selection: 'many', applies: () => true, Component: MultiBar },
  { id: 'text', order: B.text, applies: (o) => o.type === 'text' && !isLocked(o), Component: TextBar },
  { id: 'shape', order: B.shape, applies: plainShape, Component: ShapeBar },
  {
    id: 'qr',
    order: B.qr,
    applies: (o) => o.type === 'shape' && !!o.qr && !isLocked(o),
    Component: QrBar,
  },
  {
    id: 'picture',
    order: B.picture,
    applies: (o) => o.type === 'image' && !isLocked(o),
    Component: PictureBar,
  },
  { id: 'neutral', order: B.neutral, applies: () => true, Component: NeutralBar },
];
