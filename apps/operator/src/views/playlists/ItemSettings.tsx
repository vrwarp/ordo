import { ITEM_MEDIA_ON } from '@ordo/domain/serviceOrder.ts';
import { api } from '@ordo/client';
import {
  type ActionId,
  type Arrangement,
  buildOf,
  buildTimeline,
  type CountdownCorner,
  type CountdownPreset,
  type LiveState,
  LOOK_MAIN,
  type Look,
  newId,
  type PlaylistItem,
  type Section,
  type TimerSpec,
} from '@ordo/domain';
import { effectiveCountdownPreset, propsModel, rasterProps } from '@ordo/renderer';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ArrangementEditor } from '../../components/ArrangementEditor.tsx';
import { DeckSwatchesSource } from '../../components/deckSwatches.ts';
import {
  Check,
  NumberField,
  PropertyRow,
  Select,
  TextField,
  TransitionEditor,
} from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import {
  countPresentationMidi,
  midiTriggerBadge,
  MidiTriggerPicker,
  shouldShowMidiUi,
} from '../../components/MidiTriggerPicker.tsx';
import { authoringArrangement } from '../../lib/arrangement.ts';
import { deckLink, isShared } from '../../lib/access.ts';
import { COUNTDOWN_CORNERS, COUNTDOWN_PRESETS, isTimeOfDay } from '../../lib/countdownStyle.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import { ACTIONS } from './AddItemsPanel.tsx';
import { withArrangement } from './itemActions.ts';

/** The Select's value while the item has its own order of sections, which no arrangement is. */
const CUSTOM_ORDER = '__custom';
const AS_THE_LOOK = { value: '', label: 'Same as the look' } as const;

const PREVIEW_NOW = Date.UTC(2026, 10, 1, 9, 55, 0);

function TimerPreviewCanvas({ timer, baseLook }: { timer: TimerSpec; baseLook: Look }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;

    const g = ctx.createLinearGradient(0, 0, c.width, c.height);
    g.addColorStop(0, '#1e3a8a');
    g.addColorStop(1, '#4c1d95');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);

    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(24, 22, c.width - 48, c.height - 44);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('The slide behind it', c.width / 2, c.height / 2);
    ctx.restore();

    const spec: TimerSpec =
      timer.kind === 'countdownTo'
        ? { ...timer, timeOfDay: '10:00' }
        : { kind: 'countdownTo', timeOfDay: '10:00', label: timer.label };

    const state: LiveState = {
      seq: 1,
      mode: 'live',
      cues: [],
      audio: { content: null, seq: 0, at: 0 },
      layers: {
        background: { content: null, seq: 0, at: 0 },
        slide: { content: null, seq: 0, at: 0 },
        lowerThird: { content: null, seq: 0, at: 0 },
        media: { content: null, seq: 0, at: 0 },
      },
      black: false,
      props: { logo: false, countdownTimerId: 'preview', seq: 1, at: 0 },
      timers: {
        preview: {
          id: 'preview',
          spec,
          running: true,
          startedAt: PREVIEW_NOW - 5 * 60_000,
        },
      },
      messages: [],
    };

    const model = propsModel(state, baseLook, {
      now: PREVIEW_NOW,
      timeZone: 'UTC',
      clock24h: false,
    });
    rasterProps(ctx, model, c.width / 1920, () => undefined, baseLook.clearColor);
  }, [timer, baseLook]);

  return (
    <canvas
      ref={ref}
      width={320}
      height={180}
      style={{
        width: 200,
        maxWidth: '100%',
        aspectRatio: '16 / 9',
        borderRadius: 3,
        border: '1px solid var(--line)',
      }}
    />
  );
}

/** Compact 2-column desktop inspector for one playlist item, by kind (design/30 §5.2). */
export function ItemSettings(props: {
  item: PlaylistItem;
  disabled: boolean;
  onChange: (it: PlaylistItem) => void;
  onSaveArrangement: (presentationId: string, a: Arrangement) => Promise<boolean>;
}) {
  const lib = useLibrary((s) => s.data);
  const it = props.item;
  const [prevId, setPrevId] = useState(it.id);
  const [editing, setEditing] = useState<Arrangement | null>(null);

  if (it.id !== prevId) {
    setPrevId(it.id);
    setEditing(null);
  }

  if (it.kind === 'header')
    return <HeaderSettings item={it} disabled={props.disabled} onChange={props.onChange} />;
  const lighting = (hint: string, before?: ReactNode, after?: ReactNode) => (
    <PropertyRow label="Lighting" hint={hint} align="start">
      <div className="col" style={{ gap: 5, flex: 1, minWidth: 0 }}>
        {before}
        <MidiTriggerPicker
          value={it.kind === 'action' ? undefined : it.midi}
          disabled={props.disabled}
          onChange={(midi) => it.kind !== 'action' && props.onChange({ ...it, midi })}
        />
        {after}
      </div>
    </PropertyRow>
  );

  if (it.kind === 'presentation') {
    const p = lib.presentations.find((x) => x.id === it.presentationId);
    if (!p)
      return (
        <div className="prop-section">
          {lib.access ? (
            <span className="muted small">
              Booth does not have this deck, so there is nothing to set here.
            </span>
          ) : (
            <div className="banner red">This presentation no longer exists.</div>
          )}
        </div>
      );
    const current =
      p.arrangements.find((a) => a.id === it.arrangementId) ?? p.arrangements[0] ?? authoringArrangement(p);
    const effBgId = it.backgroundMediaId ?? p.backgroundMediaId;
    const effBg = effBgId ? lib.media.find((m) => m.id === effBgId) : undefined;
    const bgBadge = effBg?.midi ? midiTriggerBadge(effBg.midi, lib.settings.surfaces.midiPresets) : null;
    const inner = countPresentationMidi(p);
    const motion = { slides: 0, clicks: 0 };
    for (const s of p.kind === 'loop' ? [] : p.sections.flatMap((x) => x.slides)) {
      if (s.hidden || !buildOf(s).length) continue;
      motion.slides++;
      motion.clicks += buildTimeline(s).clicks;
    }
    const innerCues = inner.sections + inner.slides;
    const hasAnyMidi = Boolean(it.midi || bgBadge || innerCues > 0);
    const audioFiles = lib.media.filter((m) => m.kind === 'audio' && isShared(lib, m.id));
    // A deck Booth may use and not change: its arrangements are its owner's.
    const viewOnly = deckLink(lib, p.id) === 'view';

    return (
      <div className="col" style={{ gap: 0 }}>
        <div className="prop-section">
          <PropertyRow label="Arrangement">
            <Select
              value={it.sections ? CUSTOM_ORDER : p.arrangements.length > 0 ? current.id : ''}
              disabled={props.disabled}
              ariaLabel="Arrangement"
              options={[
                ...(it.sections ? [{ value: CUSTOM_ORDER, label: 'Custom order' }] : []),
                ...(p.arrangements.length > 0
                  ? p.arrangements.map((a) => ({ value: a.id, label: a.name }))
                  : [{ value: '', label: 'Order in the song' }]),
              ]}
              onChange={(v) => {
                if (v !== CUSTOM_ORDER) props.onChange(withArrangement(it, v || undefined));
              }}
            />
            {!props.disabled && !viewOnly && (
              <>
                <button
                  type="button"
                  className="small"
                  title="Change this arrangement, everywhere the song is used"
                  onClick={() => setEditing({ ...current })}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="small"
                  onClick={() => setEditing({ ...current, id: newId(), name: 'New arrangement' })}
                  title="Make a new arrangement, saved on the song"
                >
                  New…
                </button>
              </>
            )}
          </PropertyRow>

          {editing && (
            <div
              className="col"
              style={{
                padding: 8,
                background: 'var(--bg)',
                border: '1px solid var(--line-strong)',
                borderRadius: 3,
                gap: 8,
              }}
            >
              <span className="muted small">
                {p.arrangements.some((a) => a.id === editing.id)
                  ? 'Changes this arrangement everywhere the song is used.'
                  : 'Saved on the song: other playlists can use it too.'}
              </span>
              <PropertyRow label="Name">
                <TextField
                  value={editing.name}
                  onChange={(name) => setEditing({ ...editing, name })}
                  style={{ flex: 1 }}
                />
              </PropertyRow>
              <ArrangementEditor
                presentation={p}
                value={editing}
                onChange={setEditing}
                onAddSection={async (sec: Section) => {
                  const updated = { ...p, sections: [...p.sections, sec] };
                  try {
                    const saved = await api<typeof p>(`/presentations/${p.id}`, {
                      method: 'PUT',
                      json: updated,
                    });
                    upsertLocal('presentations', saved);
                  } catch (e) {
                    toast(`Could not add the verse: ${errorText(e)}`, 'error');
                  }
                }}
              />
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="primary small"
                  onClick={async () => {
                    if (await props.onSaveArrangement(p.id, editing)) {
                      props.onChange(withArrangement(it, editing.id));
                      setEditing(null);
                    }
                  }}
                >
                  Save arrangement
                </button>
                <button type="button" className="small" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          <PropertyRow label="Transition">
            <TransitionEditor
              value={it.transition}
              allowInherit
              disabled={props.disabled}
              onChange={(transition) => props.onChange({ ...it, transition })}
            />
          </PropertyRow>

          {(motion.slides > 0 || it.clicks) && (
            <PropertyRow label="Clicks" align="start">
              <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
                <Check
                  label="Play the clicks within its slides"
                  value={it.clicks === true}
                  disabled={props.disabled}
                  onChange={(on) => {
                    const { clicks: _c, ...rest } = it;
                    props.onChange(on ? { ...rest, clicks: true } : rest);
                  }}
                />
                <span className="muted small" data-clicks-say>
                  {it.clicks
                    ? `GO shows the next thing on a slide, then the next slide: ${motion.clicks} more presses for this item. A jump to a slide starts it from the beginning.`
                    : `Every slide comes up complete. On ${motion.slides === 1 ? '1 slide' : `${motion.slides} slides`} things could come in one by one.`}
                </span>
              </div>
            </PropertyRow>
          )}

          <PropertyRow label="Background" align="start">
            <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
              <DeckSwatchesSource.Provider value={{ presentation: p }}>
                <BackgroundPicker
                  value={it.backgroundMediaId}
                  onChange={(backgroundMediaId) => props.onChange({ ...it, backgroundMediaId })}
                  disabled={props.disabled}
                />
              </DeckSwatchesSource.Provider>
              <Check
                label="Keep the background of the item before"
                value={it.keepBackground ?? false}
                disabled={props.disabled}
                onChange={(keepBackground) =>
                  props.onChange({ ...it, keepBackground: keepBackground || undefined })
                }
              />
              {ITEM_MEDIA_ON && (
                // 0.16.0 SO-2: the item's media on looks that hide media but allow an item's choice.
                <Check
                  label="Show its video on lower-third screens too"
                  value={it.showMedia === true}
                  disabled={props.disabled}
                  onChange={(on) => {
                    const { showMedia: _s, ...rest } = it;
                    props.onChange(on ? { ...rest, showMedia: true } : rest);
                  }}
                />
              )}
            </div>
          </PropertyRow>

          {shouldShowMidiUi(lib.settings.surfaces, hasAnyMidi) &&
            lighting(
              'Fires once when this item starts, in this service only.',
              bgBadge && (
                <div className="row wrap small" style={{ gap: 5, alignItems: 'center' }}>
                  <span className="muted">From the background:</span>
                  <span
                    className="tag"
                    title={bgBadge.title}
                    style={{ borderLeft: bgBadge.color ? `3px solid ${bgBadge.color}` : undefined }}
                  >
                    <Icon name="lights" size={10} /> {bgBadge.label}
                  </span>
                </div>
              ),
              innerCues > 0 && (
                <span className="muted small">
                  The presentation has {innerCues} lighting cue{innerCues === 1 ? '' : 's'} of its own.
                </span>
              ),
            )}
        </div>

        {p.kind === 'loop' && (
          <div className="prop-section">
            <div className="prop-section-title">With the loop</div>
            <span className="muted small">
              These start with the loop. Leaving it fades the music out and takes the countdown away.
            </span>
            <PropertyRow label="Background music">
              <Select
                value={it.audioMediaId ?? ''}
                disabled={props.disabled}
                ariaLabel="Background music"
                options={[
                  { value: '', label: 'None' },
                  ...audioFiles.map((m) => ({ value: m.id, label: m.name })),
                ]}
                onChange={(v) => props.onChange({ ...it, audioMediaId: v || undefined })}
              />
            </PropertyRow>
            <PropertyRow label="Countdown" align="start">
              <div className="row wrap" style={{ gap: 5, alignItems: 'center' }}>
                <input
                  type="time"
                  value={it.countdownTimer?.kind === 'countdownTo' ? it.countdownTimer.timeOfDay : ''}
                  disabled={props.disabled}
                  style={{ width: 118 }}
                  onChange={(e) => {
                    const val = e.target.value.slice(0, 5);
                    const prev = it.countdownTimer?.kind === 'countdownTo' ? it.countdownTimer : undefined;
                    props.onChange({
                      ...it,
                      countdownTimer: isTimeOfDay(val)
                        ? {
                            kind: 'countdownTo',
                            timeOfDay: val,
                            label: prev?.label ?? 'Service starts in',
                            preset: prev?.preset,
                            corner: prev?.corner,
                          }
                        : undefined,
                    });
                  }}
                />
                {it.countdownTimer?.kind === 'countdownTo' && (
                  <>
                    <input
                      type="text"
                      placeholder="Label"
                      value={it.countdownTimer.label ?? ''}
                      disabled={props.disabled}
                      style={{ width: 140 }}
                      onChange={(e) =>
                        props.onChange({
                          ...it,
                          countdownTimer: {
                            ...it.countdownTimer!,
                            label: e.target.value || undefined,
                          },
                        })
                      }
                    />
                    <Select
                      ariaLabel="Countdown style"
                      value={it.countdownTimer.preset ?? ''}
                      disabled={props.disabled}
                      options={[AS_THE_LOOK, ...COUNTDOWN_PRESETS]}
                      onChange={(v) =>
                        props.onChange({
                          ...it,
                          countdownTimer: {
                            ...it.countdownTimer!,
                            kind: 'countdownTo',
                            timeOfDay:
                              it.countdownTimer!.kind === 'countdownTo'
                                ? it.countdownTimer!.timeOfDay
                                : '10:00',
                            preset: (v || undefined) as CountdownPreset | undefined,
                          },
                        })
                      }
                    />
                    {it.countdownTimer.preset !== 'centerHero' && (
                      <Select
                        ariaLabel="Countdown corner"
                        value={it.countdownTimer.corner ?? ''}
                        disabled={props.disabled}
                        options={[AS_THE_LOOK, ...COUNTDOWN_CORNERS]}
                        onChange={(v) =>
                          props.onChange({
                            ...it,
                            countdownTimer: {
                              ...it.countdownTimer!,
                              kind: 'countdownTo',
                              timeOfDay:
                                it.countdownTimer!.kind === 'countdownTo'
                                  ? it.countdownTimer!.timeOfDay
                                  : '10:00',
                              corner: (v || undefined) as CountdownCorner | undefined,
                            },
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="small ghost"
                      disabled={props.disabled}
                      onClick={() => props.onChange({ ...it, countdownTimer: undefined })}
                    >
                      Clear
                    </button>
                  </>
                )}
              </div>
            </PropertyRow>
          </div>
        )}
      </div>
    );
  }

  if (it.kind === 'media') {
    const m = lib.media.find((x) => x.id === it.mediaId);
    const pairs = lib.settings.audio.pairs;
    return (
      <div className="prop-section">
        {!m && <div className="banner red">This file no longer exists.</div>}
        {m && m.kind !== 'image' && (
          <PropertyRow label="Loop">
            <Check
              label="Play it again and again"
              value={it.loop ?? m.loop}
              disabled={props.disabled}
              onChange={(loop) => props.onChange({ ...it, loop })}
            />
          </PropertyRow>
        )}
        {ITEM_MEDIA_ON && m && m.kind !== 'audio' && (
          // 0.16.0 SO-2.
          <PropertyRow label="Lower thirds">
            <Check
              label="Show on lower-third screens too"
              value={it.showMedia === true}
              disabled={props.disabled}
              onChange={(on) => {
                const { showMedia: _s, ...rest } = it;
                props.onChange(on ? { ...rest, showMedia: true } : rest);
              }}
            />
          </PropertyRow>
        )}
        {m?.kind === 'video' && (
          <PropertyRow label="At end">
            <Select
              value={it.onEnd ?? 'hold'}
              disabled={props.disabled}
              options={[
                { value: 'hold', label: 'Hold last frame' },
                { value: 'black', label: 'Go to black' },
                { value: 'advance', label: 'Advance to next' },
              ]}
              onChange={(onEnd) => props.onChange({ ...it, onEnd })}
            />
          </PropertyRow>
        )}
        {m && m.kind !== 'image' && (
          <>
            <PropertyRow label="Sound output">
              <Select
                value={it.audio?.pairId ?? ''}
                disabled={props.disabled}
                options={[
                  { value: '', label: 'Same as the file' },
                  ...pairs.map((p) => ({ value: p.id, label: p.name })),
                ]}
                onChange={(pairId) =>
                  props.onChange({ ...it, audio: { ...it.audio, pairId: pairId || undefined } })
                }
              />
            </PropertyRow>
            <PropertyRow label="Volume">
              <NumberField
                value={it.audio?.gainDb ?? m.audio?.gainDb ?? 0}
                min={-40}
                max={20}
                disabled={props.disabled}
                suffix="dB"
                stepper
                width={58}
                onChange={(gainDb) => props.onChange({ ...it, audio: { ...it.audio, gainDb } })}
              />
            </PropertyRow>
          </>
        )}
        {shouldShowMidiUi(lib.settings.surfaces, Boolean(it.midi)) &&
          lighting('Fires once when this item starts.')}
      </div>
    );
  }

  if (it.kind === 'timer') {
    const t = it.timer;
    const baseLook = lib.settings.looks.find((l) => l.kind === 'main') ?? LOOK_MAIN;
    const effectivePreset =
      t.kind === 'countdownTo' ? (t.preset ?? effectiveCountdownPreset(baseLook)) : 'cornerCircle';
    return (
      <div className="prop-section">
        <div className="row wrap" style={{ alignItems: 'flex-start', gap: 12 }}>
          {/* 340 px holds a name and its field: the preview goes below them where both do not fit. */}
          <div className="col" style={{ gap: 6, flex: '1 1 340px', minWidth: 0 }}>
            <PropertyRow label="Kind">
              <Select
                value={t.kind}
                disabled={props.disabled}
                options={[
                  { value: 'countdownTo', label: 'Countdown to time of day' },
                  { value: 'elapsed', label: 'Elapsed, from when it is shown' },
                ]}
                onChange={(k) =>
                  props.onChange({
                    ...it,
                    timer:
                      k === 'elapsed'
                        ? { kind: 'elapsed', label: t.label }
                        : { kind: 'countdownTo', timeOfDay: '10:00', label: t.label },
                  })
                }
              />
            </PropertyRow>
            {t.kind === 'countdownTo' && (
              <PropertyRow label="Target time" hint="Venue time zone">
                <input
                  type="time"
                  value={t.timeOfDay}
                  disabled={props.disabled}
                  style={{ width: 118 }}
                  // An emptied or half-typed time is no change: the item keeps the time it had.
                  onChange={(e) =>
                    isTimeOfDay(e.target.value) &&
                    props.onChange({ ...it, timer: { ...t, timeOfDay: e.target.value } })
                  }
                />
              </PropertyRow>
            )}
            <PropertyRow label="Label">
              <TextField
                value={t.label ?? ''}
                placeholder="e.g. Service starts in"
                disabled={props.disabled}
                onChange={(label) => props.onChange({ ...it, timer: { ...t, label: label || undefined } })}
              />
            </PropertyRow>
            {t.kind === 'countdownTo' && (
              <>
                <PropertyRow label="Style">
                  <Select
                    value={t.preset ?? ''}
                    disabled={props.disabled}
                    options={[AS_THE_LOOK, ...COUNTDOWN_PRESETS]}
                    onChange={(v) =>
                      props.onChange({
                        ...it,
                        timer: { ...t, preset: (v || undefined) as CountdownPreset | undefined },
                      })
                    }
                  />
                </PropertyRow>
                {effectivePreset !== 'centerHero' && (
                  <PropertyRow label="Corner">
                    <Select
                      value={t.corner ?? ''}
                      disabled={props.disabled}
                      options={[AS_THE_LOOK, ...COUNTDOWN_CORNERS]}
                      onChange={(v) =>
                        props.onChange({
                          ...it,
                          timer: { ...t, corner: (v || undefined) as CountdownCorner | undefined },
                        })
                      }
                    />
                  </PropertyRow>
                )}
              </>
            )}
            {shouldShowMidiUi(lib.settings.surfaces, Boolean(it.midi)) &&
              lighting('Fires once when this timer is shown.')}
          </div>
          {t.kind === 'countdownTo' && (
            <div className="col" style={{ gap: 4 }}>
              <span className="prop-section-title" style={{ margin: 0 }}>
                Preview
              </span>
              <TimerPreviewCanvas timer={t} baseLook={baseLook} />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="prop-section">
      <PropertyRow label="Action">
        <Select
          value={it.action}
          disabled={props.disabled}
          options={ACTIONS}
          onChange={(action: ActionId) => props.onChange({ ...it, action })}
        />
      </PropertyRow>
    </div>
  );
}

/** 0.16.0 SO-1: the header colours offered (a small fixed set: no colour picker in the playlist editor's load). */
const HEADER_COLORS: readonly { label: string; c: { r: number; g: number; b: number; a: number } }[] = [
  { label: 'Red', c: { r: 220, g: 60, b: 60, a: 1 } },
  { label: 'Orange', c: { r: 230, g: 140, b: 40, a: 1 } },
  { label: 'Green', c: { r: 60, g: 170, b: 90, a: 1 } },
  { label: 'Blue', c: { r: 60, g: 120, b: 220, a: 1 } },
  { label: 'Purple', c: { r: 150, g: 90, b: 210, a: 1 } },
];

/** 0.16.0 SO-1: a header row's settings: its title, colour and note. */
function HeaderSettings(props: {
  item: Extract<PlaylistItem, { kind: 'header' }>;
  disabled: boolean;
  onChange: (it: PlaylistItem) => void;
}) {
  const it = props.item;
  const same = (c?: { r: number; g: number; b: number }) =>
    c && it.color && c.r === it.color.r && c.g === it.color.g && c.b === it.color.b;
  return (
    <div className="prop-section">
      <div className="prop-section-title">Header</div>
      <PropertyRow label="Title">
        <TextField
          value={it.title}
          disabled={props.disabled}
          commitOnBlur
          placeholder="Worship"
          onChange={(title) => props.onChange({ ...it, title: title.slice(0, 200) })}
        />
      </PropertyRow>
      <PropertyRow label="Color">
        <span className="row" style={{ gap: 4 }} role="radiogroup" aria-label="Header color">
          <button
            type="button"
            className={`small ${it.color ? '' : 'sel'}`}
            disabled={props.disabled}
            aria-pressed={!it.color}
            onClick={() => {
              const { color: _c, ...rest } = it;
              props.onChange(rest);
            }}
          >
            None
          </button>
          {HEADER_COLORS.map((h) => (
            <button
              key={h.label}
              type="button"
              className={`small ${same(h.c) ? 'sel' : ''}`}
              disabled={props.disabled}
              aria-pressed={Boolean(same(h.c))}
              aria-label={h.label}
              title={h.label}
              style={{ width: 22, background: `rgb(${h.c.r},${h.c.g},${h.c.b})` }}
              onClick={() => props.onChange({ ...it, color: h.c })}
            />
          ))}
        </span>
      </PropertyRow>
      <PropertyRow label="Note">
        <TextField
          value={it.note ?? ''}
          disabled={props.disabled}
          commitOnBlur
          placeholder="Optional"
          onChange={(note) => {
            const { note: _n, ...rest } = it;
            props.onChange(note.trim() ? { ...rest, note: note.slice(0, 500) } : rest);
          }}
        />
      </PropertyRow>
    </div>
  );
}
