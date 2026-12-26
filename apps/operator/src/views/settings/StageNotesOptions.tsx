import {
  type Box,
  LOOK_STAGE,
  type Look,
  type PropBox,
  type Rgba,
  type StageNotesScale,
  type StagePreset,
  type TextStyle,
} from '@ordo/domain';
import { BoxEditor, PropertyRow, SegmentedControl } from '../../components/fields.tsx';
import { TextStyleEditor } from '../../components/TextStyleEditor.tsx';
import { withNotesSize, withProps, withStageLayout } from './lookParts.ts';

/*
 * How a look shows the live slide's notes (`Slide.notes`) on a stage screen (design/16): in one of the stage's
 * layouts, which fits them beside or under the words, or in the look's own box (`props.style['notes']`).
 * `notesDefault` is the box the stage itself falls back to (`apps/stage/src/model.ts`); tests check that they agree.
 */

const STAGE_H = 1080;
const NOTES_GAP = 12;
const NOTES_MARGIN = 16;

const LAYOUTS: readonly { value: StagePreset; label: string; desc: string }[] = [
  {
    value: 'auto',
    label: 'Automatic',
    desc: 'Words first for songs, side by side for other slides with notes.',
  },
  {
    value: 'split',
    label: 'Side by side',
    desc: 'This slide and the next one on the left, large notes on the right.',
  },
  {
    value: 'prompter',
    label: 'Full notes',
    desc: 'The notes over the whole screen, with this slide in one line above them.',
  },
  {
    value: 'worship',
    label: 'Words first',
    desc: 'The words large, then the next slide, with the notes in a strip at the bottom.',
  },
];

const NOTES_SIZES: readonly { value: StageNotesScale; label: string }[] = [
  { value: 'sm', label: 'S' },
  { value: 'md', label: 'M' },
  { value: 'lg', label: 'L' },
  { value: 'xl', label: 'XL' },
];

/** The notes' text when the look styles none (the stage's `defaultNotesStyle`). */
export function notesDefaultStyle(fontFamily: string): TextStyle {
  const light: Rgba = { r: 235, g: 235, b: 235, a: 1 };
  return {
    fontFamily,
    fontWeight: 400,
    fontStyle: 'normal',
    fontSizePx: 32,
    color: light,
    align: 'left',
    valign: 'top',
    lineHeight: 1.2,
    letterSpacing: 0,
    padding: 8,
    transform: 'none',
    fill: { color: { r: 255, g: 255, b: 255, a: 0.1 }, radius: 10 },
  };
}

/** The bands the stage draws lyrics in for a look: its own (lyric-only), else the stage look's. */
export function lyricBands(look: Look): { current?: Box; next?: Box; fontFamily: string } {
  const own = look.layers.slide;
  const rule = own.mode === 'lyricOnly' ? own : own.mode === 'authored' ? LOOK_STAGE.layers.slide : undefined;
  if (rule?.mode !== 'lyricOnly') return { fontFamily: 'Inter' };
  return { current: rule.band, next: rule.nextSlide?.band, fontFamily: rule.style.fontFamily };
}

/** Where the stage puts the notes while the look gives no box: under the lower lyric band, two lines high at least. */
export function notesDefault(look: Look): PropBox {
  const { current, next, fontFamily } = lyricBands(look);
  const style = notesDefaultStyle(fontFamily);
  const above =
    current && next ? (next.y + next.h >= current.y + current.h ? next : current) : (next ?? current);
  const top = above ? above.y + above.h + NOTES_GAP : 140;
  const bottom = STAGE_H - NOTES_MARGIN;
  const twoLines = Math.ceil(2 * style.fontSizePx * style.lineHeight + 2 * style.padding);
  const y = Math.max(0, Math.min(top, bottom - twoLines));
  return { ...style, box: { x: above?.x ?? 60, y, w: above?.w ?? 1800, h: bottom - y, rotation: 0 } };
}

/** The notes box and text a look's stage uses: its own `style['notes']`, else the default. */
export function notesOf(look: Look): PropBox {
  return look.layers.props.style.notes ?? notesDefault(look);
}

/** Whether the notes box would cover the current lyrics (the stage then shows only the part beside them). */
export function notesOverLyrics(look: Look): boolean {
  const cur = lyricBands(look).current;
  const b = notesOf(look).box;
  return !!cur && b.x < cur.x + cur.w && cur.x < b.x + b.w && b.y < cur.y + cur.h && cur.y < b.y + b.h;
}

/**
 * How a stage screen lays out the slide and its notes, on Screens and on Looks. A look with its own notes box has no
 * layout: choosing one replaces the box.
 */
export function StageLayoutRows(props: { look: Look; onChange: (look: Look) => void }) {
  const pr = props.look.layers.props;
  const own = Boolean(pr.style.notes);
  const preset = pr.stagePreset ?? 'auto';
  return (
    <>
      <PropertyRow label="Layout" align="start">
        <div className="col" style={{ gap: 6 }}>
          <SegmentedControl<StagePreset | 'own'>
            ariaLabel="Layout"
            value={own ? 'own' : preset}
            options={LAYOUTS.map((l) => ({ value: l.value, label: l.label, title: l.desc }))}
            onChange={(v) => v !== 'own' && props.onChange(withStageLayout(props.look, v))}
          />
          <span className="muted small">
            {own
              ? 'This look has its own notes box. A layout takes its place.'
              : LAYOUTS.find((l) => l.value === preset)!.desc}
          </span>
        </div>
      </PropertyRow>
      <PropertyRow label="Notes size">
        <SegmentedControl
          ariaLabel="Notes size"
          value={pr.notesScale ?? 'lg'}
          options={NOTES_SIZES.map((s) => ({
            ...s,
            disabled: own,
            title: own ? 'Set the size in the notes text, under Looks' : undefined,
          }))}
          onChange={(v) => props.onChange(withNotesSize(props.look, v))}
        />
      </PropertyRow>
    </>
  );
}

/** The look editor's 'Speaker notes' section, for a look that shows them: the layout, or an own box and text. */
export function StageNotesOptions(props: { look: Look; onChange: (look: Look) => void }) {
  const { look, onChange } = props;
  const own = look.layers.props.style.notes;
  const setNotes = (notes: PropBox) =>
    onChange(withProps(look, { style: { ...look.layers.props.style, notes } }));

  return (
    <div className="prop-section col" data-stage-notes style={{ gap: 12, padding: '18px 0 20px' }}>
      <h4>Speaker notes</h4>
      <StageLayoutRows look={look} onChange={onChange} />
      <span className="muted small">
        Long notes are clipped to their box. They never cover the current text.
      </span>
      {own ? (
        <>
          <fieldset className="col" style={{ gap: 6, border: 0, margin: 0, padding: 0 }}>
            <legend className="small" style={{ padding: 0, marginBottom: 4, color: 'var(--fg2)' }}>
              Notes box
            </legend>
            <BoxEditor value={own.box} rotation={false} onChange={(box) => setNotes({ ...own, box })} />
          </fieldset>
          {notesOverLyrics(look) && (
            <div className="banner" role="status">
              The notes box overlaps the current words: the stage shows only the part of it beside them.
            </div>
          )}
          <h4>Notes text</h4>
          <TextStyleEditor value={own} onChange={(style) => setNotes({ ...style, box: own.box })} />
        </>
      ) : (
        <button
          type="button"
          className="small"
          style={{ alignSelf: 'flex-start' }}
          title="Place the notes yourself. They start under the next slide."
          onClick={() => setNotes(notesDefault(look))}
        >
          Use my own notes box and text
        </button>
      )}
    </div>
  );
}
