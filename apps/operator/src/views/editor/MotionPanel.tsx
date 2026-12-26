import type { BuildEffect, Presentation, Slide, Transition } from '@ordo/domain';
import { useState } from 'react';
import { Check, Select, SliderNumberField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { pickOf, TRANSITIONS, transitionFor } from '../../lib/transitions.ts';
import { useAppMode } from '../../components/appMode.ts';
import { change, useEditor } from './editorStore.ts';
import { objectLabel } from './objectName.ts';
import { updateSlide } from './ops.ts';
import { withEverySlide } from './ops/common.ts';
import {
  addRows,
  EFFECTS,
  effectPatch,
  effectWord,
  type MotionRow,
  motionRows,
  moveRow,
  paragraphs,
  patchRow,
  removeRow,
  setRowByPara,
} from './ops/motion.ts';
import { playSlide, stopPlay, useSlidePlay } from './SlidePlay.tsx';

const STARTS = [
  { value: 'click', label: 'On click' },
  { value: 'with', label: 'With the one before' },
  { value: 'after', label: 'After the one before' },
] as const;

const EFFECT_OPTIONS = [
  ...EFFECTS.map((e) => ({ value: e.value as string, label: e.label })),
  ...EFFECTS.filter((e) => e.value !== 'spin').map((e) => ({ value: `out:${e.value}`, label: e.out })),
];

/** Seconds, on a slider to five and a field for more. */
function Takes(props: { ms: number; disabled: boolean; name: string; onChange: (ms: number) => void }) {
  return (
    <SliderNumberField
      label="Takes"
      name={props.name}
      value={Math.round(props.ms / 10) / 100}
      min={0}
      max={10}
      sliderMin={0}
      sliderMax={5}
      step={0.1}
      suffix="s"
      width={56}
      disabled={props.disabled}
      onValue={() => {}}
      onCommit={(s) => props.onChange(Math.round(s * 1000))}
    />
  );
}

/** How the slide comes in and what moves on it (design/36), edited in playing order and played on the canvas. */
export function MotionPanel({ slide, p, readOnly }: { slide: Slide; p: Presentation; readOnly: boolean }) {
  const [open, setOpen] = useState<number | undefined>(0);
  const { decks } = useAppMode();
  const playing = useSlidePlay((s) => s.slideId === slide.id);
  const picked = useEditor((s) => s.objectIds);
  const rows = motionRows(slide);
  const set = (fn: (s: Slide) => Slide, key?: string) => change((q) => updateSlide(q, slide.id, fn), key);
  const all = p.sections.flatMap((s) => s.slides);
  const sameOnAll = all.every((s) => JSON.stringify(s.transition) === JSON.stringify(slide.transition));
  const come =
    (transition: Transition | undefined) =>
    (s: Slide): Slide => {
      const { transition: _t, ...rest } = s;
      return transition ? { ...rest, transition } : rest;
    };
  const t = slide.transition;
  const style = t?.kind === 'crossfade' ? t.style : undefined;
  const dirs = TRANSITIONS.find((x) => x.value === style?.name)?.dirs ?? [];
  const inherited = p.transition ? 'As the deck' : decks ? 'As the deck' : 'As the playlist or look';
  const can = picked.filter((id) => slide.objects.some((o) => o.id === id && o.origin?.role !== 'bg'));
  return (
    <div className="col ed-motion" style={{ gap: 10 }}>
      <button
        type="button"
        className="primary"
        onClick={() => (playing ? stopPlay() : playSlide(slide.id))}
        style={{ alignSelf: 'flex-start' }}
      >
        <Icon name={playing ? 'stop' : 'play'} size={14} /> {playing ? 'Stop' : 'Play'}
      </button>
      <div className="prop-section-title">This slide comes in with</div>
      <Select
        ariaLabel="Transition"
        value={pickOf(t)}
        disabled={readOnly}
        options={[
          { value: 'inherit' as const, label: inherited },
          { value: 'cut' as const, label: 'None' },
          ...TRANSITIONS,
        ]}
        onChange={(v) => set(come(transitionFor(v, t)))}
      />
      {t?.kind === 'crossfade' && style && dirs.length > 0 && (
        <Select
          ariaLabel="Transition direction"
          value={style.dir ?? dirs[0]!.value}
          disabled={readOnly}
          options={dirs}
          onChange={(dir) => set(come({ ...t, style: { ...style, dir } }))}
        />
      )}
      {t?.kind === 'crossfade' && (
        <Takes
          name="Transition time"
          ms={t.ms}
          disabled={readOnly}
          onChange={(ms) => set(come({ ...t, ms }), 'motion:time')}
        />
      )}
      {all.length > 1 && (
        <button
          type="button"
          className="small"
          style={{ alignSelf: 'flex-start' }}
          disabled={readOnly || sameOnAll}
          onClick={() => change((q) => withEverySlide(q, come(t)), { whole: true })}
        >
          {sameOnAll ? 'On all slides' : 'Use on all slides'}
        </button>
      )}
      <div className="prop-section-title">Then, in this order</div>
      {!rows.length && (
        <span className="muted small">
          Everything is there from the start. Select something on the slide to have it come in on a click.
        </span>
      )}
      {rows.map((r, i) => (
        <Row
          key={`${r.from}:${r.effect.target?.objectId ?? ''}`}
          row={r}
          open={open === i}
          readOnly={readOnly}
          first={i === 0}
          last={i === rows.length - 1}
          onOpen={() => setOpen(open === i ? undefined : i)}
          onMove={(by) => {
            set((s) => moveRow(s, i, by));
            setOpen(i + by);
          }}
          onChange={(fn, key) => set(fn, key && `motion:${i}:${key}`)}
        />
      ))}
      <button
        type="button"
        disabled={readOnly || !can.length}
        title={can.length ? undefined : 'Select something on the slide first'}
        onClick={() => {
          set((s) => addRows(s, can));
          setOpen(rows.length);
        }}
      >
        Add for what is selected
      </button>
      {!decks && rows.length > 0 && (
        <span className="muted small">
          A service plays these when “Play the clicks within its slides” is on for the item in the playlist.
        </span>
      )}
    </div>
  );
}

function Row(props: {
  row: MotionRow;
  open: boolean;
  readOnly: boolean;
  first: boolean;
  last: boolean;
  onOpen: () => void;
  onMove: (by: -1 | 1) => void;
  onChange: (fn: (s: Slide) => Slide, key?: string) => void;
}) {
  const { row, readOnly } = props;
  const e: BuildEffect = row.effect;
  const name = row.object ? objectLabel(row.object) : 'Something ordo does not have';
  const kind = EFFECTS.find((x) => x.value === e.effect);
  const text = paragraphs(row.object).length > 1;
  return (
    <div className={`ed-motion-row${props.open ? ' open' : ''}`} data-motion-row={row.when}>
      <button type="button" className="ed-motion-head" aria-expanded={props.open} onClick={props.onOpen}>
        <b>{row.when}</b>
        <span className="col" style={{ minWidth: 0, gap: 1 }}>
          <span className="ellipsis">{name}</span>
          <span className="muted small">
            {effectWord(e)}
            {row.byPara ? ', one paragraph at a time' : ''}
          </span>
        </span>
      </button>
      {props.open && (
        <div className="col" style={{ gap: 8, padding: '0 8px 8px' }}>
          <Select
            label="Effect"
            value={e.out ? `out:${e.effect}` : e.effect}
            disabled={readOnly}
            options={EFFECT_OPTIONS}
            onChange={(v) => props.onChange((s) => patchRow(s, row, effectPatch(v)))}
          />
          {kind && kind.dirs.length > 0 && (
            <Select
              label={e.out ? 'Goes' : 'Comes'}
              value={e.dir ?? kind.dirs[0]!.value}
              disabled={readOnly}
              options={
                e.out ? kind.dirs.map((d) => ({ ...d, label: d.label.replace(/^From /, 'To ') })) : kind.dirs
              }
              onChange={(dir) => props.onChange((s) => patchRow(s, row, { dir }))}
            />
          )}
          <Select
            label="Starts"
            value={e.start}
            disabled={readOnly}
            options={STARTS}
            onChange={(start) => props.onChange((s) => patchRow(s, row, { start }))}
          />
          {e.effect !== 'appear' && (
            <Takes
              name="Effect time"
              ms={e.ms}
              disabled={readOnly}
              onChange={(ms) => props.onChange((s) => patchRow(s, row, { ms }), 'time')}
            />
          )}
          {(text || row.byPara) && (
            <Check
              label="One paragraph at a time"
              value={row.byPara}
              disabled={readOnly}
              onChange={(on) => props.onChange((s) => setRowByPara(s, row, on))}
            />
          )}
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="small"
              disabled={readOnly || props.first}
              onClick={() => props.onMove(-1)}
            >
              Earlier
            </button>
            <button
              type="button"
              className="small"
              disabled={readOnly || props.last}
              onClick={() => props.onMove(1)}
            >
              Later
            </button>
            <span className="grow" />
            <button
              type="button"
              className="small danger"
              disabled={readOnly}
              onClick={() => props.onChange((s) => removeRow(s, row))}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
