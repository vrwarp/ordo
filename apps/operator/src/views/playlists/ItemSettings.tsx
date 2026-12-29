import { ITEM_MEDIA_ON } from '@ordo/domain/serviceOrder.ts';
import { api } from '@ordo/client';
import {
  type ActionId,
  type Arrangement,
  arrangedSections,
  buildOf,
  buildTimeline,
  type CountdownCorner,
  type CountdownPreset,
  firstText,
  type LiveState,
  type LoopItem,
  LOOK_MAIN,
  type Look,
  newId,
  type PlaylistItem,
  type Presentation,
  type Section,
  stageTimerLike,
  type TimerSpec,
  type Media,
} from '@ordo/domain';
import { type StartSlides, StageTimerSettings } from './StageTimerSettings.tsx';
import { effectiveCountdownPreset, propsModel, rasterProps } from '@ordo/renderer';
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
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
import { MusicOnShowSelect, useMusicOnShow } from '../../components/MusicOnShow.tsx';
import { authoringArrangement } from '../../lib/arrangement.ts';
import { deckLink, isShared } from '../../lib/access.ts';
import { COUNTDOWN_CORNERS, COUNTDOWN_PRESETS, isTimeOfDay } from '../../lib/countdownStyle.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import { timerFor, whenOfTimer } from '../countdown/item.ts';
import { FIVE_MINUTES, WhenField } from '../countdown/when.tsx';
import { ACTIONS } from './AddItemsPanel.tsx';
import { SongForBand } from '../band/SongForBand.tsx';
import { LoopSettings } from './LoopSettings.tsx';
import { withArrangement } from './itemActions.ts';

const CountdownSettings = lazy(() =>
  import('../countdown/CountdownSettings.tsx').then((m) => ({ default: m.CountdownSettings })),
);
const CountdownGallery = lazy(() =>
  import('../countdown/CountdownGallery.tsx').then((m) => ({ default: m.CountdownGallery })),
);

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
        : timer.kind === 'countdownFor'
          ? timer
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

type Sound = { pairId?: string; gainDb?: number };

/** Where the sound of a file goes and how loud, in one item or loop. */
export function SoundFields(props: {
  value: Sound | undefined;
  file: Media;
  disabled: boolean;
  onChange: (audio: Sound) => void;
}) {
  const pairs = useLibrary((s) => s.data.settings.audio.pairs);
  return (
    <>
      <PropertyRow label="Sound output">
        <Select
          value={props.value?.pairId ?? ''}
          disabled={props.disabled}
          options={[
            { value: '', label: 'Same as the file' },
            ...pairs.map((p) => ({ value: p.id, label: p.name })),
          ]}
          onChange={(pairId) => props.onChange({ ...props.value, pairId: pairId || undefined })}
        />
      </PropertyRow>
      <PropertyRow label="Volume">
        <NumberField
          value={props.value?.gainDb ?? props.file.audio?.gainDb ?? 0}
          min={-40}
          max={20}
          disabled={props.disabled}
          suffix="dB"
          stepper
          width={58}
          onChange={(gainDb) => props.onChange({ ...props.value, gainDb })}
        />
      </PropertyRow>
    </>
  );
}

export type LoopMusic = Pick<LoopItem, 'musicId' | 'audioMediaId'>;

/** The music of a loop: one of the library's music playlists, or one sound file over and over. */
export function MusicSelect(props: {
  value: LoopMusic;
  disabled: boolean;
  onChange: (m: LoopMusic) => void;
}) {
  const lib = useLibrary((s) => s.data);
  const files = lib.media.filter((m) => m.kind === 'audio' && isShared(lib, m.id));
  const { musicId, audioMediaId } = props.value;
  return (
    <Select
      value={musicId ? `list:${musicId}` : audioMediaId ? `song:${audioMediaId}` : ''}
      disabled={props.disabled}
      ariaLabel="Background music"
      missing={musicId ? 'Deleted music playlist' : undefined}
      options={[
        { value: '', label: 'None' },
        ...(lib.settings.music ?? []).map((l) => ({
          value: `list:${l.id}`,
          label: `${l.name} · ${l.songs.length} ${l.songs.length === 1 ? 'song' : 'songs'}`,
        })),
        ...files.map((m) => ({ value: `song:${m.id}`, label: `Only “${m.name}”` })),
      ]}
      onChange={(v) => {
        const id = v.slice(5) || undefined;
        props.onChange(
          v.startsWith('list:')
            ? { musicId: id, audioMediaId: undefined }
            : { musicId: undefined, audioMediaId: id },
        );
      }}
    />
  );
}

/** The countdown of a loop: a time of day, or none. */
export function CountdownFields(props: {
  value: TimerSpec | undefined;
  disabled: boolean;
  onChange: (t: TimerSpec | undefined) => void;
}) {
  const t = props.value?.kind === 'countdownTo' ? props.value : undefined;
  return (
    <div className="row wrap" style={{ gap: 5, alignItems: 'center' }}>
      <input
        type="time"
        aria-label="Countdown to"
        value={t?.timeOfDay ?? ''}
        disabled={props.disabled}
        style={{ width: 118 }}
        onChange={(e) => {
          const timeOfDay = e.target.value.slice(0, 5);
          props.onChange(
            isTimeOfDay(timeOfDay)
              ? { label: 'Service starts in', ...t, kind: 'countdownTo', timeOfDay }
              : undefined,
          );
        }}
      />
      {t && (
        <>
          <input
            type="text"
            placeholder="Label"
            value={t.label ?? ''}
            disabled={props.disabled}
            style={{ width: 140 }}
            onChange={(e) => props.onChange({ ...t, label: e.target.value || undefined })}
          />
          <Select
            ariaLabel="Countdown style"
            value={t.preset ?? ''}
            disabled={props.disabled}
            options={[AS_THE_LOOK, ...COUNTDOWN_PRESETS]}
            onChange={(v) =>
              props.onChange({ ...t, preset: (v || undefined) as CountdownPreset | undefined })
            }
          />
          {t.preset !== 'centerHero' && (
            <Select
              ariaLabel="Countdown corner"
              value={t.corner ?? ''}
              disabled={props.disabled}
              options={[AS_THE_LOOK, ...COUNTDOWN_CORNERS]}
              onChange={(v) =>
                props.onChange({ ...t, corner: (v || undefined) as CountdownCorner | undefined })
              }
            />
          )}
          <button
            type="button"
            className="small ghost"
            disabled={props.disabled}
            onClick={() => props.onChange(undefined)}
          >
            Clear
          </button>
        </>
      )}
    </div>
  );
}

/** The slides of the item in its order, each once, for the one that starts its stage timer. */
function startSlides(p: Presentation, it: PlaylistItem): StartSlides {
  if (it.kind !== 'presentation') return [];
  const hidden = new Set(it.hiddenSlides);
  const slides = new Map(
    arrangedSections(p, it.arrangementId, it.sections).flatMap((x) =>
      x.slides.map((s) => [s.id, s] as const),
    ),
  );
  return [...slides.values()]
    .filter((s) => !s.hidden && !hidden.has(s.id))
    .map((s, i) => {
      const words = (s.label || firstText(s)).replace(/\s+/g, ' ').trim();
      return { id: s.id, label: `slide ${i + 1}${words ? `: ${words.slice(0, 40)}` : ''}` };
    });
}

/** Compact 2-column desktop inspector for one playlist item, by kind (design/30 §5.2). */
export function ItemSettings(props: {
  item: PlaylistItem;
  disabled: boolean;
  onChange: (it: PlaylistItem) => void;
  onSaveArrangement: (presentationId: string, a: Arrangement) => Promise<boolean>;
  /** It is a deck in a loop (design/37): what is the loop's is not asked here. */
  inLoop?: boolean;
}) {
  const lib = useLibrary((s) => s.data);
  const it = props.item;
  const [prevId, setPrevId] = useState(it.id);
  const [editing, setEditing] = useState<Arrangement | null>(null);
  /** The small countdown whose full-screen ones are listed. */
  const [filling, setFilling] = useState<string>();

  const starts = 'onShow' in it ? it.onShow : undefined;
  const musicShown = useMusicOnShow(starts);

  if (it.id !== prevId) {
    setPrevId(it.id);
    setEditing(null);
  }

  if (it.kind === 'loop')
    return <LoopSettings item={it} disabled={props.disabled} onChange={props.onChange} />;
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

  /** The stage's own timer. */
  const stage = (x: Extract<PlaylistItem, { kind: 'presentation' | 'media' | 'timer' }>) => {
    const p =
      x.kind === 'presentation' ? lib.presentations.find((d) => d.id === x.presentationId) : undefined;
    return (
      <StageTimerSettings
        value={x.stageTimer}
        first={
          (x.kind === 'timer' && stageTimerLike(x.timer)) ||
          (p && p.kind !== 'song' ? { lengthMs: 35 * 60_000, warn: true } : { lengthMs: 5 * 60_000 })
        }
        {...(p ? { slides: startSlides(p, x) } : {})}
        disabled={props.disabled}
        onChange={(stageTimer) => {
          const { stageTimer: _s, ...rest } = x;
          props.onChange(stageTimer ? { ...rest, stageTimer } : rest);
        }}
      />
    );
  };

  /** `it` is an item that can start music. */
  const music = (x: Extract<PlaylistItem, { kind: 'presentation' | 'media' | 'timer' }>) =>
    musicShown && (
      <PropertyRow
        label="Music"
        hint={
          x.onShow?.music && 'play' in x.onShow.music
            ? 'It plays on after this item, until something fades it out.'
            : 'As this item starts.'
        }
      >
        <MusicOnShowSelect
          value={x.onShow}
          disabled={props.disabled}
          onChange={(onShow) => {
            const { onShow: _o, ...rest } = x;
            props.onChange(onShow ? { ...rest, onShow } : rest);
          }}
        />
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
    for (const s of props.inLoop ? [] : p.sections.flatMap((x) => x.slides)) {
      if (s.hidden || !buildOf(s).length) continue;
      motion.slides++;
      motion.clicks += buildTimeline(s).clicks;
    }
    const innerCues = inner.sections + inner.slides;
    const hasAnyMidi = Boolean(it.midi || bgBadge || innerCues > 0);
    // A deck Booth may use and not change: its arrangements are its owner's.
    const viewOnly = deckLink(lib, p.id) === 'view';

    return (
      <div className="col" style={{ gap: 0 }}>
        <div className="prop-section">
          {p.kind === 'song' && (
            <>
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
                      title="Change this arrangement everywhere the song is used"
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
                        toast(`Couldn’t add the section: ${errorText(e)}`, 'error');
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
            </>
          )}

          {p.kind === 'song' && !props.inLoop && (
            <SongForBand item={it} p={p} disabled={props.disabled} onChange={props.onChange} />
          )}

          {!props.inLoop && (
            <PropertyRow label="Transition">
              <TransitionEditor
                value={it.transition}
                allowInherit
                disabled={props.disabled}
                onChange={(transition) => props.onChange({ ...it, transition })}
              />
            </PropertyRow>
          )}

          {(motion.slides > 0 || (it.clicks && !props.inLoop)) && (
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
                label={
                  props.inLoop ? 'Keep the background from before it' : 'Keep the previous item’s background'
                }
                value={it.keepBackground ?? false}
                disabled={props.disabled}
                onChange={(keepBackground) =>
                  props.onChange({ ...it, keepBackground: keepBackground || undefined })
                }
              />
              {ITEM_MEDIA_ON &&
                !props.inLoop &&
                (it.showMedia === true || (effBg && effBg.kind === 'video')) && (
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

          {!props.inLoop && music(it)}
          {!props.inLoop && stage(it)}

          {!props.inLoop &&
            shouldShowMidiUi(lib.settings.surfaces, hasAnyMidi) &&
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
      </div>
    );
  }

  if (it.kind === 'media') {
    const m = lib.media.find((x) => x.id === it.mediaId);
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
            <SoundFields
              value={it.audio}
              file={m}
              disabled={props.disabled}
              onChange={(audio) => props.onChange({ ...it, audio })}
            />
          </>
        )}
        {m?.kind !== 'audio' && music(it)}
        {m?.kind !== 'audio' && stage(it)}
        {shouldShowMidiUi(lib.settings.surfaces, Boolean(it.midi)) &&
          lighting('Fires once when this item starts.')}
      </div>
    );
  }

  if (it.kind === 'timer') {
    const t = it.timer;
    const baseLook = lib.settings.looks.find((l) => l.kind === 'main') ?? LOOK_MAIN;
    const drawn = it.mediaId ? lib.media.find((x) => x.id === it.mediaId)?.countdown : undefined;
    const when = whenOfTimer(t);
    const effectivePreset =
      t.kind !== 'elapsed' ? (t.preset ?? effectiveCountdownPreset(baseLook)) : 'cornerCircle';
    if (drawn)
      return (
        <div className="prop-section" data-timer-drawn>
          <PropertyRow label="Label">
            <TextField
              value={t.label ?? ''}
              placeholder="e.g. Service starts in"
              disabled={props.disabled}
              onChange={(label) => props.onChange({ ...it, timer: { ...t, label: label || undefined } })}
            />
          </PropertyRow>
          <Suspense fallback={<span className="muted">Loading…</span>}>
            <CountdownSettings
              key={it.id}
              spec={drawn}
              disabled={props.disabled}
              onChange={(m) =>
                m.countdown && props.onChange({ ...it, timer: timerFor(m.countdown, t), mediaId: m.id })
              }
            />
          </Suspense>
          <div>
            <button
              type="button"
              className="small"
              disabled={props.disabled}
              title="It then stands small over what the screens show"
              onClick={() => {
                const { mediaId: _m, ...plain } = it;
                props.onChange(plain);
              }}
            >
              Show it small instead
            </button>
          </div>
          {music(it)}
          {stage(it)}
          {shouldShowMidiUi(lib.settings.surfaces, Boolean(it.midi)) &&
            lighting('Fires once when this timer is shown.')}
        </div>
      );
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
                  { value: 'countdownFor', label: 'Countdown for a length' },
                  { value: 'countdownTo', label: 'Countdown to time of day' },
                  { value: 'elapsed', label: 'Elapsed, from when it is shown' },
                ]}
                onChange={(k) => {
                  const { mediaId: _m, ...plain } = it;
                  props.onChange({
                    ...plain,
                    timer:
                      k === 'elapsed'
                        ? { kind: 'elapsed', label: t.label }
                        : timerFor(k === 'countdownTo' ? { timeOfDay: '10:00' } : FIVE_MINUTES, t),
                  });
                }}
              />
            </PropertyRow>
            {t.kind === 'countdownFor' && (
              <PropertyRow label="Length">
                <WhenField
                  lengthOnly
                  value={{ lengthMs: t.lengthMs }}
                  disabled={props.disabled}
                  onChange={(w) => props.onChange({ ...it, timer: timerFor(w, t) })}
                />
              </PropertyRow>
            )}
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
            {t.kind !== 'elapsed' && (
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
            {music(it)}
            {stage(it)}
            {shouldShowMidiUi(lib.settings.surfaces, Boolean(it.midi)) &&
              lighting('Fires once when this timer is shown.')}
          </div>
          {t.kind !== 'elapsed' && (
            <div className="col" style={{ gap: 4 }}>
              <span className="prop-section-title" style={{ margin: 0 }}>
                Preview
              </span>
              <TimerPreviewCanvas timer={t} baseLook={baseLook} />
            </div>
          )}
        </div>
        {when && (
          <div>
            <button
              type="button"
              className="small"
              disabled={props.disabled}
              aria-expanded={filling === it.id}
              onClick={() => setFilling(filling === it.id ? undefined : it.id)}
            >
              {filling === it.id ? 'Close the list' : 'Fill the screens with it…'}
            </button>
          </div>
        )}
        {when && filling === it.id && !props.disabled && (
          <Suspense fallback={<span className="muted">Loading…</span>}>
            <CountdownGallery
              lookOnly
              when={when}
              onPick={(m) => {
                setFilling(undefined);
                props.onChange({ ...it, timer: timerFor(when, t), mediaId: m.id });
              }}
            />
          </Suspense>
        )}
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
