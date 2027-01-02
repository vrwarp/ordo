import { hasOwnPoints, lineEnds } from './lineCurve.ts';
import { LinePlace } from './LinePlace.tsx';
import { slideNumberNote } from './numberNote.ts';
import { useAppMode } from '../../components/appMode.ts';
import { type Box, nearColor, type SlideObject, type TextStyle } from '@ordo/domain';
import { useState } from 'react';
import { BoxAlignIcon } from '../../components/AlignIcons.tsx';
import { Disclosure } from '../../components/Disclosure.tsx';
import { NumberField, Select } from '../../components/fields.tsx';
import { useFieldTag } from '../../components/fieldTag.ts';
import { OverrideMark } from '../../components/OverrideMark.tsx';
import { TextStyleEditor } from '../../components/TextStyleEditor.tsx';
import { ObjectSlideOps } from './ObjectSlideOps.tsx';
import { useLibrary } from '../../state/library.ts';
import {
  armPlainPaste,
  consumePlainPaste,
  copyTextSelection,
  cutTextSelection,
  handleTextPaste,
  maskPicture,
  placeSelection,
  refit,
  replacePictureWith,
  setTextOverflow,
  typeText,
} from './actions.ts';
import { MediaPickerDialog } from './BackgroundPicker.tsx';
import { CropControl, PictureCornerField } from './CropControl.tsx';
import {
  change,
  redo,
  selectObjects,
  paragraphRange,
  setTextRange,
  slideInEdit,
  stopInlineEditing,
  undo,
  useEditor,
} from './editorStore.ts';
import { useEditorOptions, useEditorTools } from './editorTools.ts';
import { SliderField } from './SliderField.tsx';
import { composing, historyKey } from './editorKeys.ts';
import { restoreFieldSelection } from './fieldSelection.ts';
import { GroupNote, LockedNote, SelectionBox } from './GroupPanel.tsx';
import { VideoPanel } from './MediaPanels.tsx';
import { ObjectActions } from './ObjectActions.tsx';
import { objectName } from './objectName.ts';
import {
  ShapeFillFields,
  ShapeGeometryField,
  ShapeOutlineFields,
  ShapeShadowUnlessEffects,
} from './ObjectShapeFields.tsx';
import {
  groupedSectionsFor,
  OBJECT_SECTION_ORDER,
  type ObjectSection,
  type ObjectSectionContext,
  objectSectionsFor,
  type SectionGroup,
} from './objectSections.ts';
import { GroupedPanel } from './PanelFrame.tsx';
import {
  markOverride,
  resetPathsToTheme,
  THEME_GROUP_PATHS,
  themeOf,
  updateObject,
  updateSlide,
} from './ops.ts';
import { groupBox, isLocked } from './ops/group.ts';
import { pairOf, pairSelected } from './ops/shapeText.ts';
import { FITS } from './ops/pictures.ts';
import { coversSlide } from './ops/slides.ts';
import { userLockOf } from './ops/userLock.ts';
import { UserLockNote } from './LockControl.tsx';
import type { TextRange } from './ops/text.ts';
import { ParagraphStrip } from './ParagraphStrip.tsx';
import { RasterPictureNote } from './RasterPictureNote.tsx';
import { type AlignTo, alignedBox, placementArea, presetIn } from './placement.ts';
import { PanelHint } from './PanelHint.tsx';
import { fitMessage } from './textFit.ts';
import { bendName } from './bends.ts';
import { FlipButtons, ShapeGeometryEditor, TextLookSection } from './editorParts.tsx';
import { nearBox, PLACEMENTS } from '../../lib/placements.ts';
import { textObjectStyle } from './TextControls.tsx';
import { UnifiedTypography } from './UnifiedTypography.tsx';
import { WholeNote } from './WholeNote.tsx';
import { MultiPanel } from './MultiPanel.tsx';
import {
  overflowBoxes,
  TextAdvancedSection,
  TextLookPanelSection,
  TextSpacingSection,
} from './TextPanelSections.tsx';

/**
 * Property panel for the selected object: every TextStyle, ImageObject and ShapeObject field (prd/03), as
 * sections (objectSections.ts): the built-in ones below, then those M9's editor tracks add, by order.
 */
export function ObjectPanel({ o, readOnly }: { o: SlideObject; readOnly: boolean }) {
  const objects = useEditor((s) => slideInEdit(s.draft, s.slideId, s.shapeWords)?.objects) ?? [];
  const ids = useEditor((s) => s.objectIds);
  const [words, setWords] = useState(false);
  const pair = pairOf(objects, o.id);
  if (!pair || !ids.every((id) => id === pair.shape.id || id === pair.text.id))
    return <OnePanel o={o} readOnly={readOnly} />;
  // A shape with its words: which of the two the panel is about.
  const both = ids.length > 1;
  const text = both ? words : o === pair.text;
  return (
    <>
      <div className="ed-seg-bar pair-switch" role="group" aria-label="Settings of">
        {([false, true] as const).map((w) => (
          <button
            key={String(w)}
            type="button"
            className={`small${text === w ? ' on' : ''}`}
            aria-pressed={text === w}
            onClick={() => {
              setWords(w);
              if (!both && text !== w) selectObjects([pair.shape.id, pair.text.id], pair.shape.id);
            }}
          >
            {w ? 'Text' : 'Shape'}
          </button>
        ))}
      </div>
      <OnePanel key={String(text)} o={text ? pair.text : pair.shape} readOnly={readOnly} />
    </>
  );
}

function OnePanel({ o, readOnly: liveLocked }: { o: SlideObject; readOnly: boolean }) {
  // A locked object (PowerPoint art, SmartArt, table grids): its box only; every other field is read-only
  // (design/27 §11 "Locked objects"). `readOnly` below covers both.
  const locked = isLocked(o);
  const tools = useEditorTools();
  // Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): a Lock reads read-only throughout; Lock position only keeps its box,
  // rotation, flips and placement (the box group's `liveLocked`). Off: no `lock` is read.
  const userLock = userLockOf(o, tools);
  const readOnly = liveLocked || locked || userLock === 'all';
  const slideId = useEditor((s) => s.slideId)!;
  const draft = useEditor((s) => s.draft)!;
  const shapeWords = useEditor((s) => s.shapeWords);
  const slide = slideInEdit(draft, slideId, shapeWords);
  const isSong = draft?.kind === 'song';
  // A table, a chart or a picture is never the lyric box, whatever `lyricObjectId` names.
  const isLyric =
    isSong &&
    o.type === 'text' &&
    (slide?.lyricObjectId === o.id ||
      (!slide?.lyricObjectId && slide?.objects.find((x) => x.type === 'text')?.id === o.id));
  const themed = isLyric && !!draft?.themeId;
  const set = (
    fn: (x: SlideObject) => SlideObject,
    key?: string,
    overridePath?: string | readonly string[],
  ) => {
    const paths =
      overridePath === undefined ? [] : typeof overridePath === 'string' ? [overridePath] : overridePath;
    if (liveLocked || (locked && !(paths.length === 1 && paths[0] === 'box'))) return;
    if (userLock === 'all' || (userLock === 'position' && paths.includes('box'))) return;
    // Track I: the lock as it is when the write runs, not as it was rendered (§4.5).
    if (tools.insert && useEditor.getState().liveLocked) return;
    change((p) => {
      let q = updateObject(p, slideId, o.id, fn);
      if (themed && paths.length) q = updateSlide(q, slideId, (s) => paths.reduce(markOverride, s));
      return q;
    }, key);
  };
  const marks = new Set(slide?.overrides ?? []);
  const selectedIds = useEditor((s) => s.objectIds);
  const selected = slide?.objects.filter((x) => selectedIds.includes(x.id)) ?? [];
  const ctx: ObjectSectionContext = {
    o,
    readOnly,
    liveLocked: liveLocked || !!userLock,
    locked,
    userLock,
    onAir: liveLocked,
    slideId,
    slide,
    draft,
    isLyric,
    themed,
    marks,
    set,
  };
  // ed1 EO-5 (MULTI_PANEL_ON): 2+ selected objects get the multi-selection panel.
  if (tools.options?.multiPanel && selected.length > 1 && !pairSelected(slide?.objects ?? [], selectedIds))
    return <MultiPanel objects={selected} liveLocked={liveLocked} />;
  // ed1 EO-6 (KIND_RULES_ON): a locked object is its heading, its note, a one-line summary and its box.
  if (tools.options?.kindRules && locked)
    return (
      <div className="col" style={{ gap: 10 }} data-locked-panel>
        <HeadingSection {...ctx} />
        <NotesSection {...ctx} />
        <div className="muted small" data-locked-summary>
          {o.type === 'image' ? 'PowerPoint art' : 'PowerPoint shape'}, locked: position and size only
        </div>
        <BoxSection {...ctx} />
      </div>
    );
  // ed1 EO-2: the options panel (four foldable groups) with OPTIONS_PANEL_ON.
  if (tools.options?.panel)
    return (
      <GroupedPanel
        ctx={ctx}
        groups={groupedSectionsFor(o, [...BUILTIN_SECTIONS, ...PANEL_SECTIONS], tools)}
        actionFor={
          themed && tools.options.themeReset
            ? (g) => <ThemeResetButton group={g} ctx={ctx} wordart={tools.wordart} />
            : undefined
        }
      />
    );
  return (
    <div className="col" style={{ gap: 10 }}>
      {objectSectionsFor(o, BUILTIN_SECTIONS, tools).map((s) =>
        // Track I: each section findable for the focus after an insert on a coarse pointer (§2.5).
        tools.insert ? (
          <div key={s.id} className="ed-section-anchor" data-ed-section={s.id}>
            <s.Component {...ctx} />
          </div>
        ) : (
          <s.Component key={s.id} {...ctx} />
        ),
      )}
    </div>
  );
}

/**
 * ed1 EO-4 (`THEME_RESET_ON`): a group's "Reset to theme" on a themed lyric box, shown when the group holds an
 * override; one undo step that removes only the group's paths (`resetPathsToTheme`).
 */
function ThemeResetButton({
  group,
  ctx,
  wordart,
}: {
  group: SectionGroup;
  ctx: ObjectSectionContext;
  wordart: boolean;
}) {
  const themes = useLibrary((s) => s.data.themes);
  const paths = THEME_GROUP_PATHS[group];
  if (!paths.some((p) => ctx.marks.has(p))) return null;
  return (
    <button
      type="button"
      className="small ghost"
      data-theme-reset={group}
      data-action="reset-to-theme"
      disabled={(ctx.onAir ?? ctx.liveLocked) || ctx.userLock === 'all'}
      onClick={() => {
        const theme = themeOf(ctx.draft, themes, useLibrary.getState().data.settings.general);
        change((p) => updateSlide(p, ctx.slideId, (s) => resetPathsToTheme(s, theme, paths, { wordart })));
      }}
    >
      Reset to theme
    </button>
  );
}

/** The title row: what the object is, its order, Duplicate and Delete, and 'Make lyric box' for another text box of a song. */
function HeadingSection({
  o,
  readOnly,
  liveLocked,
  onAir,
  userLock,
  isLyric,
  slideId,
  draft,
}: ObjectSectionContext) {
  const tag = useFieldTag();
  const tools = useEditorTools();
  return (
    <>
      <div className="row ed-object-title" data-action={tag('object')}>
        <b className="grow">{isLyric ? 'Lyric text box' : objectName(o)}</b>
        {/* Follow-up 0.17.0 item 2: the live lock alone; a user lock leaves out what it refuses (`held`). Lock and
            Lock position only are Arrange's items (owner, 2026-12-25: no control of their own in the panel). */}
        <ObjectActions
          readOnly={onAir ?? liveLocked}
          held={userLock}
          lockIds={
            tools.objectLock && (tools.options?.panel || tools.options?.kindRules) ? [o.id] : undefined
          }
        />
      </div>
      {o.type === 'text' && draft?.kind === 'song' && !isLyric && (
        <div data-action={tag('make-lyric-box')}>
          <button
            type="button"
            className="small"
            disabled={readOnly}
            onClick={() => change((p) => updateSlide(p, slideId, (s) => ({ ...s, lyricObjectId: o.id })))}
          >
            Make lyric box
          </button>
        </div>
      )}
    </>
  );
}

/** Whether the object is locked, the group it belongs to, and whether the editor draws it as a lighter copy. */
function NotesSection({ o, liveLocked: held, onAir, userLock, slideId, draft }: ObjectSectionContext) {
  // The live lock alone (a user lock keeps Ungroup and the picture note free).
  const liveLocked = onAir ?? held;
  return (
    <>
      {userLock && <UserLockNote o={o} disabled={liveLocked} />}
      <LockedNote o={o} />
      <RasterPictureNote o={o} draft={draft} slideId={slideId} readOnly={liveLocked} />
      <GroupNote o={o} readOnly={liveLocked} />
      <WholeNote o={o} slideId={slideId} />
    </>
  );
}

/**
 * A text object's text: its typography (UnifiedTypography: the whole box, or the selected characters), the
 * text field (its selection shared with the canvas's inline editor, `textRange`) and the paragraph strip under
 * 'Lists, indents & paragraph spacing' (M4 item C).
 */
function TextSection({ o: obj, readOnly, themed, marks, set, draft, slideId }: ObjectSectionContext) {
  const o = obj as Extract<SlideObject, { type: 'text' }>;
  const numberNote = slideNumberNote(o, draft, slideId);
  const looks = useLibrary((s) => s.data.settings.looks);
  // The text field's selection, for the text controls, the paragraph strip and the canvas's inline editing (M4 item C).
  const range = useEditor((s) => s.textRange);
  const inlineEditingId = useEditor((s) => s.inlineEditingId);
  const paras = paragraphRange({ textRange: range, inlineEditingId }, o.text);
  // A caret set here, with nothing typed in on the slide, still says which paragraph is meant.
  const setRange = (r: Parameters<typeof setTextRange>[0]) =>
    setTextRange({ ...r, panel: !useEditor.getState().inlineEditingId });
  const keyLooks = looks.filter(
    (l) => l.kind === 'stream' || (l.clearColor.g > 200 && l.clearColor.r < 60 && l.clearColor.b < 60),
  );
  const keyClash = keyLooks.some((l) => nearColor(o.style.color, l.clearColor));
  const tag = useFieldTag();
  return (
    <>
      <UnifiedTypography
        o={o}
        range={clampRange(range, o.text.length)}
        readOnly={readOnly}
        marks={themed ? marks : undefined}
        setStyle={textObjectStyle(o.id, set)}
      />
      <div className="col" style={{ gap: 4 }}>
        <span className="muted small">Text content</span>
        <textarea
          rows={2}
          value={o.text}
          disabled={readOnly}
          id="ordo-text-editor"
          aria-label="Text"
          data-field={tag('text')}
          onSelect={(e) => {
            const el = e.currentTarget;
            const start = el.selectionStart;
            const end = el.selectionEnd;
            const caret = el.selectionDirection === 'backward' ? start : end;
            setRange({ start, end, caret });
          }}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') {
              armPlainPaste();
              return;
            }
            if (e.key === 'Escape' && useEditor.getState().inlineEditingId) {
              e.preventDefault();
              stopInlineEditing();
              e.currentTarget.blur();
              return;
            }
            const step = historyKey(e);
            if (!step) return;
            e.preventDefault();
            e.stopPropagation();
            if (readOnly) return;
            const el = e.currentTarget;
            const at = { start: el.selectionStart, end: el.selectionEnd };
            (step === 'undo' ? undo : redo)();
            // At once, not a frame later over a newer selection (`restoreFieldSelection`).
            const r = restoreFieldSelection(at);
            if (r) setRange(r);
          }}
          onChange={(e) => {
            const next = e.target.value;
            const caret = e.target.selectionEnd;
            setRange({ start: e.target.selectionStart, end: caret, caret });
            if (!readOnly) typeText(o.id, next, caret);
          }}
          onCopy={(e) => {
            const el = e.currentTarget;
            if (copyTextSelection(o, el.selectionStart, el.selectionEnd, e.clipboardData)) {
              e.preventDefault();
            }
          }}
          onCut={(e) => {
            if (readOnly) return;
            const el = e.currentTarget;
            const caret = cutTextSelection(o, el.selectionStart, el.selectionEnd, e.clipboardData);
            if (caret !== null) {
              e.preventDefault();
              setRange({ start: caret, end: caret, caret });
              restoreFieldSelection({ start: caret, end: caret });
            }
          }}
          onPaste={(e) => {
            if (readOnly) return;
            const plainOnly = consumePlainPaste();
            const el = e.currentTarget;
            const caret = handleTextPaste(
              o,
              el.selectionStart,
              el.selectionEnd,
              e.clipboardData,
              o.id,
              plainOnly,
            );
            if (caret !== null) {
              e.preventDefault();
              setRange({ start: caret, end: caret, caret });
              restoreFieldSelection({ start: caret, end: caret });
            }
          }}
        />
        {numberNote && (
          <span className="small muted" data-number-note>
            {numberNote}
          </span>
        )}
      </div>
      {keyClash && (
        <div className="banner small">
          The livestream may cut this text out: its color is too close to the stream’s key color.
        </div>
      )}
      <Disclosure
        key={o.id}
        title="Lists, indents, and paragraph spacing"
        initial={o.paras?.some(
          (p) => p && (p.bullet || p.indentPx || p.level || p.spaceBeforePx || p.spaceAfterPx),
        )}
      >
        <div style={{ paddingTop: 8 }}>
          <ParagraphStrip o={o} range={paras} readOnly={readOnly} />
        </div>
      </Disclosure>
    </>
  );
}

/**
 * The selection as one block, and how to place it (`placeSelection`): every selected object of the open
 * slide (a group from PowerPoint, a shape with its text, what Shift-click gathered), the primary alone when
 * nothing else is selected. Nothing moves under the live lock; a locked object's box may.
 */
function useSelectionPlacement({ o, liveLocked, slide, draft }: ObjectSectionContext) {
  const ids = useEditor((s) => s.objectIds);
  const objects = slide?.objects.filter((x) => ids.includes(x.id)) ?? [];
  const block = objects.length > 1 ? objects : [o];
  return {
    area: placementArea(draft),
    bounds: groupBox(block),
    place(target: (from: Box) => Box) {
      if (!liveLocked) placeSelection(target);
    },
  };
}

/**
 * A text object's screen placement presets (`PLACEMENTS`, in the deck's own area on a 4:3 deck): the
 * whole selection goes there as one block, keeping its turn.
 */
function PlacementSection(ctx: ObjectSectionContext) {
  // Follow-up 0.17.0 item 2: Lock position only places nothing (`liveLocked` stands for it).
  const readOnly = ctx.readOnly || ctx.liveLocked;
  const { area, bounds, place } = useSelectionPlacement(ctx);
  const tag = useFieldTag();
  // Places on a church's screens: Booth's business.
  if (useAppMode().decks) return null;
  return (
    <div className="col" style={{ gap: 6 }} data-action={tag('screen-placement')}>
      <h4>Screen placement</h4>
      <div className="grid2" style={{ gap: 6 }}>
        {PLACEMENTS.map((p) => {
          const box = presetIn(p.box, area);
          const active = nearBox(bounds, box);
          return (
            <button
              key={p.id}
              type="button"
              className={active ? 'active' : ''}
              aria-pressed={active}
              disabled={readOnly}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                padding: '6px 8px',
                borderRadius: 8,
                background: active ? 'rgba(59, 130, 246, 0.15)' : 'var(--bg3)',
                border: active ? '1.5px solid var(--accent)' : '1px solid var(--line)',
                cursor: 'pointer',
                textAlign: 'left',
              }}
              onClick={() => place(() => box)}
            >
              <span style={{ fontSize: 12, fontWeight: 600, color: active ? 'var(--accent)' : 'var(--fg)' }}>
                {p.label}
              </span>
              <span className="muted" style={{ fontSize: 10 }}>
                {p.desc}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The align bar's buttons: where, and what each says ('Align left' alone is the text's alignment). */
const ALIGNS: readonly [AlignTo, string][] = [
  ['left', 'Align to slide: left'],
  ['cx', 'Align to slide: center'],
  ['right', 'Align to slide: right'],
  ['top', 'Align to slide: top'],
  ['cy', 'Align to slide: middle'],
  ['bottom', 'Align to slide: bottom'],
];

/**
 * The box and the align bar, editable on a locked object (not under the live lock). The bar aligns the whole
 * selection by its bounds as drawn, inside the deck's area on a 4:3 deck.
 */
function BoxSection(ctx: ObjectSectionContext) {
  const { o, liveLocked, themed, marks, set } = ctx;
  const shapes = useEditorTools().shapes;
  const options = useEditorOptions();
  // Decks has the slider here, with the rest of the box, in place of the panel's quick row.
  const { decks } = useAppMode();
  const { area, place } = useSelectionPlacement(ctx);
  const tag = useFieldTag();
  const several = useEditor((s) => s.objectIds.length > 1);
  const line = decks && !several && o.type === 'shape' && lineEnds(o) ? o : undefined;
  return (
    <section>
      {/* Decks' section is called this already. */}
      {(!decks || (themed && marks.has('box'))) && (
        <h4>Position and size{themed && marks.has('box') && <OverrideMark />}</h4>
      )}
      <div
        className="ed-align-bar"
        role="group"
        aria-label="Align to slide"
        data-action={tag('align-to-slide')}
      >
        {ALIGNS.map(([k, title]) => (
          <button
            key={k}
            type="button"
            className="small"
            disabled={liveLocked}
            title={title}
            aria-label={title}
            onClick={() => place((from) => alignedBox(from, area, k))}
          >
            <BoxAlignIcon to={k} />
          </button>
        ))}
      </div>
      {line ? (
        <LinePlace o={line} disabled={liveLocked} onChange={(next) => set(() => next, undefined, 'box')} />
      ) : (
        <SelectionBox
          o={o}
          readOnly={liveLocked}
          onChange={(box) => set((x) => ({ ...x, box }), undefined, 'box')}
          rotationSlider={
            options.sliders && (decks || !options.panel) ? <RotationField {...ctx} /> : undefined
          }
          noRotation={(options.panel && !decks) || (options.kindRules && isTable(o))}
        />
      )}
      {/* Track S: Arrange's flips for shapes and pictures (§3.2); a locked object keeps its box only. */}
      {shapes && !ctx.locked && <FlipButtons o={o} disabled={liveLocked} set={(fn) => set(fn)} />}
    </section>
  );
}

/** ed1 EO-1: the rotation as a slider field (−180..180 on the slider; the field takes any value, as 0.15.0). */
export function RotationField({ o, slideId, liveLocked, set }: ObjectSectionContext) {
  // ed1 EO-6: a table never turns (its stored rotation is kept).
  if (useEditorOptions().kindRules && isTable(o)) return null;
  return (
    <SliderField
      id={o.id}
      slideId={slideId}
      label="Rotation"
      value={o.box.rotation ?? 0}
      sliderMin={-180}
      sliderMax={180}
      suffix="°"
      disabled={liveLocked}
      undoKey={`box:${o.id}:rotation`}
      field="box.rotation"
      write={(rotation, key) => set((x) => ({ ...x, box: { ...x.box, rotation } }), key, 'box')}
    />
  );
}

function QuickRotation(ctx: ObjectSectionContext) {
  return useAppMode().decks ? null : <RotationField {...ctx} />;
}

/** ed1 EO-1: the opacity as a slider field (0..100 %). */
export function OpacityField({ o, slideId, readOnly, set }: ObjectSectionContext) {
  return (
    <SliderField
      id={o.id}
      slideId={slideId}
      label="Opacity"
      value={Math.round(o.opacity * 100)}
      min={0}
      max={100}
      sliderMin={0}
      sliderMax={100}
      suffix="%"
      disabled={readOnly}
      undoKey={`opacity:${o.id}`}
      field="opacity"
      write={(pct, key) => set((x) => ({ ...x, opacity: Math.max(0, Math.min(1, pct / 100)) }), key)}
    />
  );
}

function OpacitySection(ctx: ObjectSectionContext) {
  const { o, readOnly, set } = ctx;
  const opts = useEditorOptions();
  if (opts.sliders || opts.panel) return <OpacityField {...ctx} />;
  return (
    <NumberField
      label="Opacity"
      value={Math.round(o.opacity * 100)}
      min={0}
      max={100}
      step={5}
      suffix="%"
      width={76}
      disabled={readOnly}
      onChange={(pct) => set((x) => ({ ...x, opacity: Math.max(0, Math.min(1, pct / 100)) }))}
    />
  );
}

/** A text object's look and its text box options, with the theme's override marks on a themed lyric box. */
function TextStyleSection(ctx: ObjectSectionContext) {
  const { o: obj, readOnly, themed, marks, set } = ctx;
  const o = obj as Extract<SlideObject, { type: 'text' }>;
  // Track W: the Text look section in place of the contrast cards.
  const tools = useEditorTools();
  // 'Text overflow' is the one field here that goes to every selected text box.
  const ids = useEditor((s) => s.objectIds);
  const boxes = overflowBoxes(ctx.slide?.objects ?? [], ids, o);
  const boxIds = boxes.map((b) => b.id);
  return (
    <fieldset className="ed-panel-fields" disabled={readOnly}>
      <TextStyleEditor
        value={o.style}
        mode="fineTune"
        box
        selected={boxes.map((b) => b.style)}
        onOverflow={(v) => !readOnly && setTextOverflow(boxIds, v)}
        overflowHint={<PanelHint short="Does not fit" text={fitMessage(o)} />}
        onRefit={readOnly ? undefined : () => refit(...boxIds)}
        marks={themed ? marks : undefined}
        look={tools.wordart ? <TextLookSection {...ctx} /> : undefined}
        onChange={(style: TextStyle, key, also) =>
          set(
            (x) => ({ ...x, style }) as SlideObject,
            `style:${o.id}:${String(key)}`,
            [key, ...(also ?? [])].map((k) => `style.${String(k)}`),
          )
        }
      />
    </fieldset>
  );
}

/** ed1 EO-2b: a picture's corner radius in the options panel (Look group). */
function PictureLookSection({ o: obj, readOnly, set, slideId }: ObjectSectionContext) {
  const o = obj as Extract<SlideObject, { type: 'image' }>;
  return (
    <PictureCornerField
      o={o}
      disabled={readOnly}
      slider={{ slideId }}
      onRadius={(radius, key) => set((x) => ({ ...x, radius }) as SlideObject, key)}
      onMask={(mask) => maskPicture(o.id, mask)}
    />
  );
}

/** A picture (a video's poster): its media, fit, corner radius and crop, and 'Replace'. */
function PictureSection({ o: obj, readOnly, set, slideId }: ObjectSectionContext) {
  const o = obj as Extract<SlideObject, { type: 'image' }>;
  const options = useEditorOptions();
  const media = useLibrary((s) => s.data.media);
  const [picking, setPicking] = useState(false);
  const tag = useFieldTag();
  return (
    <fieldset className="col ed-panel-fields" disabled={readOnly}>
      {o.play && <h4>Poster</h4>}
      <div className="row" data-field={tag('mediaId')}>
        <span className="grow ellipsis small">
          {media.find((m) => m.id === o.mediaId)?.name ?? 'Missing media'}
        </span>
        <button type="button" className="small" disabled={readOnly} onClick={() => setPicking(true)}>
          {o.play ? 'Replace poster…' : 'Replace…'}
        </button>
      </div>
      <Select
        label="Fit"
        value={o.fit}
        options={FITS}
        disabled={readOnly}
        field={tag('fit')}
        onChange={(fit) => set((x) => ({ ...x, fit }) as SlideObject)}
      />
      {/* ed1 EO-2b: in the options panel the corner radius is in Look (PictureLookSection). */}
      {!options.panel && (
        <PictureCornerField
          o={o}
          disabled={readOnly}
          slider={options.sliders ? { slideId } : undefined}
          onRadius={(radius, key) => set((x) => ({ ...x, radius }) as SlideObject, key)}
          onMask={(mask) => maskPicture(o.id, mask)}
        />
      )}
      <CropControl o={o} readOnly={readOnly} />
      {picking && !readOnly && (
        <MediaPickerDialog
          title={o.play ? 'Choose a poster image' : 'Choose an image'}
          kinds={['image']}
          needsSize={o.fit !== 'contain' && o.fit !== 'cover'}
          onClose={() => setPicking(false)}
          onPick={(m) => {
            // Re-cropped to the box, never distorted; the mask, flips and the rest stay (design/27 §11).
            if (!readOnly) replacePictureWith(o.id, m);
            setPicking(false);
          }}
        />
      )}
    </fieldset>
  );
}

/** A picture's video, on a slide (MediaPanels.tsx). */
function VideoSection({ o, slide, readOnly }: ObjectSectionContext) {
  const media = useLibrary((s) => s.data.media);
  if (!slide || o.type !== 'image') return null;
  return (
    <VideoPanel o={o} slide={slide} media={(id) => media.find((m) => m.id === id)} readOnly={readOnly} />
  );
}

function SlideOpsSection({ o, readOnly }: ObjectSectionContext) {
  return <ObjectSlideOps o={o} readOnly={readOnly} />;
}

/** ed1 EO-2b: a shape's geometry (Content group). */
function ShapeContentSection(ctx: ObjectSectionContext) {
  return <ShapeSection {...ctx} part="geometry" />;
}
/** ed1 EO-2b: a shape's fill, outline and corner radius (Look group). */
function ShapeLookSection(ctx: ObjectSectionContext) {
  return <ShapeSection {...ctx} part="look" />;
}

/** A shape: its geometry, fill, outline, shadow and corner radius (ObjectShapeFields.tsx). */
function ShapeSection({
  o: obj,
  readOnly,
  set,
  slideId,
  part = 'all',
}: ObjectSectionContext & { part?: 'all' | 'geometry' | 'look' }) {
  const o = obj as Extract<SlideObject, { type: 'shape' }>;
  const geometry = part !== 'look';
  const look = part !== 'geometry';
  // Track S: the geometry is editable (Change shape, Adjust) instead of read-only (§3.2).
  const shapes = useEditorTools().shapes;
  const sliders = useEditorOptions().sliders;
  const { decks } = useAppMode();
  const tag = useFieldTag();
  return (
    <fieldset className="col ed-panel-fields" disabled={readOnly} style={{ gap: 10 }}>
      {part === 'all' && <h4>Shape</h4>}
      {geometry &&
        (shapes ? (
          <ShapeGeometryEditor o={o} disabled={readOnly} set={set} />
        ) : (
          <ShapeGeometryField o={o} disabled={readOnly} set={set} tag={tag} />
        ))}
      {look && o.shape !== 'line' && <ShapeFillFields o={o} disabled={readOnly} set={set} tag={tag} />}
      {look && (
        <ShapeOutlineFields
          word={decks && hasOwnPoints(o) ? 'Line' : undefined}
          o={o}
          disabled={readOnly}
          set={set}
          tag={tag}
          slider={sliders || part === 'look' ? { slideId } : undefined}
        />
      )}
      {/* Track E: with EFFECTS_EDIT_ON the Effects section's Shadow row stands in for the toggle (§3.3). */}
      {look && <ShapeShadowUnlessEffects o={o} disabled={readOnly} set={set} tag={tag} />}
      {look && o.shape === 'rect' && !o.geom && (sliders || part === 'look') && (
        <SliderField
          id={o.id}
          slideId={slideId}
          label="Corner radius"
          value={o.radius}
          min={0}
          sliderMin={0}
          sliderMax={200}
          suffix="px"
          disabled={readOnly}
          undoKey={`shape:${o.id}:radius`}
          field={tag('radius')}
          write={(radius, key) => set((x) => ({ ...x, radius }) as SlideObject, key)}
        />
      )}
      {look && o.shape === 'rect' && !o.geom && !sliders && part !== 'look' && (
        <div className="row" style={{ alignItems: 'flex-end', gap: 8 }}>
          <input
            type="range"
            aria-label="Corner radius slider"
            min={0}
            max={200}
            value={Math.min(200, o.radius)}
            disabled={readOnly}
            style={{ flex: 1, minHeight: 28 }}
            onChange={(e) =>
              set((x) => ({ ...x, radius: Number(e.target.value) }) as SlideObject, `shape:${o.id}:radius`)
            }
          />
          <NumberField
            label="Corner radius"
            value={o.radius}
            min={0}
            width={76}
            suffix="px"
            disabled={readOnly}
            onChange={(radius) => set((x) => ({ ...x, radius }) as SlideObject)}
          />
        </div>
      )}
    </fieldset>
  );
}

const any = () => true;
const isTable = (o: SlideObject) => o.type === 'shape' && !!o.table;
const isText = (o: SlideObject) => o.type === 'text';
const isImage = (o: SlideObject) => o.type === 'image';
const isShape = (o: SlideObject) => o.type === 'shape';
/** ed1 EO-2b: a plain shape (a table's or a chart's own section stands in for the shape fields, as in 0.15.0). */
const isPlainShape = (o: SlideObject) => o.type === 'shape' && !o.table && !o.chart;
const O = OBJECT_SECTION_ORDER;

/** The panel's own sections; M9's are added by objectSections.ts. */
export const BUILTIN_SECTIONS: readonly ObjectSection[] = [
  { id: 'heading', order: O.heading, applies: any, Component: HeadingSection, group: 'frame' },
  { id: 'notes', order: O.notes, applies: any, Component: NotesSection, group: 'frame' },
  { id: 'text', order: O.text, applies: isText, Component: TextSection, group: 'content' },
  { id: 'placement', order: O.placement, applies: isText, Component: PlacementSection, group: 'arrange' },
  { id: 'box', order: O.box, applies: any, Component: BoxSection, group: 'arrange', summary: boxSummary },
  { id: 'opacity', order: O.opacity, applies: any, Component: OpacitySection, group: 'quick' },
  {
    id: 'textStyle',
    order: O.textStyle,
    applies: isText,
    Component: TextStyleSection,
    group: 'look',
    summary: textLookSummary,
  },
  { id: 'picture', order: O.picture, applies: isImage, Component: PictureSection, group: 'content' },
  { id: 'video', order: O.video, applies: isImage, Component: VideoSection, group: 'content', home: 'play' },
  {
    id: 'slideOps',
    order: O.slideOps,
    applies: any,
    // A text box always has Advanced settings of its own beside it.
    filled: ({ o, draft }) => o.type === 'text' || coversSlide(draft, o),
    Component: SlideOpsSection,
    group: 'advanced',
  },
  { id: 'shape', order: O.shape, applies: isShape, Component: ShapeSection, group: 'content' },
];

/**
 * ed1 EO-2: the options panel's own sections (only with `OPTIONS_PANEL_ON`): the quick row's Rotation (not on a
 * locked object).
 */
const onPanel = (t: { options?: { panel: boolean } }) => !!t.options?.panel;

export const PANEL_SECTIONS: readonly ObjectSection[] = [
  {
    id: 'rotation',
    order: O.box + 50,
    applies: (o) => !isLocked(o),
    when: onPanel,
    Component: QuickRotation,
    group: 'quick',
  },
  // EO-2b: the text box's one home per setting, in place of 0.15.0's fine-tune.
  {
    id: 'textSpacing',
    order: O.text + 10,
    applies: isText,
    when: onPanel,
    replaces: ['textStyle'],
    Component: TextSpacingSection,
    group: 'content',
  },
  {
    id: 'textLook',
    order: O.textStyle,
    applies: isText,
    when: onPanel,
    Component: TextLookPanelSection,
    group: 'look',
    summary: textLookSummary,
  },
  {
    id: 'textAdvanced',
    order: O.textStyle + 10,
    applies: isText,
    when: onPanel,
    Component: TextAdvancedSection,
    group: 'advanced',
  },
  // A shape's geometry in Content, its paint in Look.
  {
    id: 'shapeContent',
    order: O.shape,
    applies: isPlainShape,
    when: onPanel,
    replaces: ['shape'],
    Component: ShapeContentSection,
    group: 'content',
  },
  {
    id: 'shapeLook',
    order: O.shape + 10,
    applies: isPlainShape,
    when: onPanel,
    Component: ShapeLookSection,
    group: 'look',
    summary: shapeLookSummary,
  },
  {
    id: 'pictureLook',
    order: O.picture + 10,
    applies: isImage,
    when: onPanel,
    Component: PictureLookSection,
    group: 'look',
  },
];

/** ed1 EO-2: a shape's Look values beyond a plain fill. */
function shapeLookSummary(o: SlideObject): string[] {
  if (o.type !== 'shape') return [];
  const out: string[] = [];
  if (o.gradient) out.push('Gradient');
  if (o.dash && o.dash !== 'solid') out.push('Dashed');
  return out;
}

/** ed1 EO-2: the Arrange group's non-default values. */
function boxSummary(o: SlideObject): string[] {
  const out: string[] = [];
  const r = o.box.rotation ?? 0;
  if (r) out.push(`Rotated ${Math.round(r)}°`);
  const f = o as { flipH?: boolean; flipV?: boolean };
  if (f.flipH || f.flipV) out.push('Flipped');
  return out;
}

/** ed1 EO-2: a text box's Look values that are not plain text. */
export function textLookSummary(o: SlideObject): string[] {
  if (o.type !== 'text') return [];
  const s = o.style;
  const out: string[] = [];
  if (s.outline) out.push('Outline');
  if (s.shadow) out.push('Shadow');
  if (s.glow) out.push(`Glow ${Math.round(s.glow.radius)} px`);
  if (s.fill) out.push('Box');
  if (s.paint) out.push('Gradient');
  if (o.warp?.preset) out.push(`Bend: ${bendName(o.warp.preset)}`);
  return out;
}

/** A selection kept inside the text (the text can shrink under it: undo, another editor's change). */
function clampRange(r: TextRange, len: number): TextRange {
  const start = Math.max(0, Math.min(len, r.start));
  return { start, end: Math.max(start, Math.min(len, r.end)) };
}
