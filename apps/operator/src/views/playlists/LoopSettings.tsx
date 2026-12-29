import {
  type LoopEntry,
  type LoopItem,
  LOOP_SLIDE_MAX_MS,
  LOOP_SLIDE_MIN_MS,
  type Media,
  stageTimerLike,
  withStageTimerLike,
} from '@ordo/domain';
import { ITEM_MEDIA_ON } from '@ordo/domain/serviceOrder.ts';
import { useRef } from 'react';
import {
  Check,
  NumberField,
  PropertyRow,
  Select,
  TextField,
  TransitionEditor,
} from '../../components/fields.tsx';
import { MidiTriggerPicker, shouldShowMidiUi } from '../../components/MidiTriggerPicker.tsx';
import { StageTimerSettings } from './StageTimerSettings.tsx';
import { loopName } from '../../lib/loops.ts';
import type { ItemWords } from '../../lib/playlistItems.ts';
import { useLibrary } from '../../state/library.ts';
import { roleOf, useSession } from '../../state/session.ts';
import { CountdownFields, MusicSelect, SoundFields } from './ItemSettings.tsx';

const seconds = (ms: number) => Math.round(ms / 100) / 10;

/** The settings of a loop (design/37 §5): what is for all of it. */
export function LoopSettings({
  item: it,
  disabled,
  onChange,
}: {
  item: LoopItem;
  disabled: boolean;
  onChange: (it: LoopItem) => void;
}) {
  const lib = useLibrary((s) => s.data);
  const made = useRef<string | undefined>(undefined);
  const role = useSession((s) => roleOf(s.me));
  const words: ItemWords = {
    presentation: (id) => lib.presentations.find((p) => p.id === id),
    media: (id) => lib.media.find((m) => m.id === id),
  };
  return (
    <div className="col" style={{ gap: 0 }} data-loop-settings>
      <div className="prop-section">
        <PropertyRow label="Title">
          <TextField
            value={it.title ?? ''}
            placeholder={loopName({ ...it, title: undefined }, words)}
            maxLength={200}
            disabled={disabled}
            ariaLabel="Loop title"
            onChange={(title) => onChange({ ...it, title: title || undefined })}
            style={{ flex: 1 }}
          />
        </PropertyRow>
        <PropertyRow label="Each slide" hint="Slides and pictures with a time of their own keep it.">
          <NumberField
            value={seconds(it.defaultSlideMs)}
            min={LOOP_SLIDE_MIN_MS / 1000}
            max={LOOP_SLIDE_MAX_MS / 1000}
            suffix="s"
            stepper
            width={64}
            disabled={disabled}
            ariaLabel="Seconds for each slide"
            onChange={(s) => onChange({ ...it, defaultSlideMs: Math.round(s * 1000) })}
          />
        </PropertyRow>
        <PropertyRow label="Transition">
          <TransitionEditor
            value={it.transition}
            allowInherit
            disabled={disabled}
            onChange={(transition) => onChange({ ...it, transition })}
          />
        </PropertyRow>
        {ITEM_MEDIA_ON && (
          <PropertyRow label="Lower thirds">
            <Check
              label="Show its videos on lower-third screens too"
              value={it.showMedia === true}
              disabled={disabled}
              onChange={(on) => {
                const { showMedia: _s, ...rest } = it;
                onChange(on ? { ...rest, showMedia: true } : rest);
              }}
            />
          </PropertyRow>
        )}
        {shouldShowMidiUi(lib.settings.surfaces, Boolean(it.midi)) && (
          <PropertyRow label="Lighting" hint="Fires once when the loop starts." align="start">
            <MidiTriggerPicker
              value={it.midi}
              disabled={disabled}
              onChange={(midi) => onChange({ ...it, midi })}
            />
          </PropertyRow>
        )}
      </div>
      <div className="prop-section">
        <div className="prop-section-title">With the loop</div>
        <span className="muted small">
          These start with the loop. Leaving it fades the music out and takes the countdown away. The music
          waits while a video with sound plays, and going back brings it back where it was.
        </span>
        <PropertyRow label="Background music">
          <MusicSelect value={it} disabled={disabled} onChange={(m) => onChange({ ...it, ...m })} />
        </PropertyRow>
        {!(lib.settings.music ?? []).length && role === 'operate' && (
          <span className="muted small">
            For several songs, make a music playlist in <a href="#/library/music">Library → Music</a>.
          </span>
        )}
        {(it.musicId || it.audioMediaId) && (
          <PropertyRow label="When it is left">
            <Check
              label="The music carries on through the next item"
              value={it.musicCarries === true}
              disabled={disabled}
              onChange={(on) => {
                const { musicCarries: _m, ...rest } = it;
                onChange(on ? { ...rest, musicCarries: true } : rest);
              }}
            />
          </PropertyRow>
        )}
        <PropertyRow label="Countdown" align="start">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: only to see the field left */}
          <div
            onBlur={() => {
              made.current = undefined;
            }}
          >
            <CountdownFields
              value={it.countdownTimer}
              disabled={disabled}
              onChange={(countdownTimer) => {
                const next = { ...it, countdownTimer };
                // A new countdown brings the stage's own timer with the same time, as it is typed; after that each
                // has its own.
                const typing = made.current !== undefined && made.current === it.stageTimer?.timeOfDay;
                if (!countdownTimer || !(typing || (!it.countdownTimer && !it.stageTimer)))
                  return onChange(next);
                const both = withStageTimerLike<LoopItem>({ ...next, stageTimer: undefined });
                made.current = both.stageTimer?.timeOfDay;
                onChange(both);
              }}
            />
          </div>
        </PropertyRow>
        <StageTimerSettings
          value={it.stageTimer}
          first={
            (it.countdownTimer && stageTimerLike(it.countdownTimer)) ?? {
              lengthMs: 5 * 60_000,
              pastZero: false,
            }
          }
          disabled={disabled}
          onChange={(stageTimer) => onChange({ ...it, stageTimer })}
        />
        <PropertyRow label="Stage screen">
          <Select
            value={it.part === 'after' ? 'after' : 'before'}
            disabled={disabled}
            ariaLabel="What the stage shows"
            options={[
              { value: 'before', label: 'Says “Service starting soon”' },
              { value: 'after', label: 'Shows no words' },
            ]}
            onChange={(part) => onChange({ ...it, part })}
          />
        </PropertyRow>
      </div>
    </div>
  );
}

/** The settings of a video or a picture in a loop. */
export function LoopMediaSettings({
  entry: e,
  loop,
  media: m,
  disabled,
  onChange,
}: {
  entry: Extract<LoopEntry, { kind: 'media' }>;
  loop: LoopItem;
  media: Media | undefined;
  disabled: boolean;
  onChange: (e: LoopEntry) => void;
}) {
  if (!m)
    return (
      <div className="prop-section">
        <div className="banner red">This file no longer exists.</div>
      </div>
    );
  return (
    <div className="prop-section">
      {m.kind === 'image' ? (
        <PropertyRow label="Shown for">
          <NumberField
            value={seconds(e.durationMs ?? loop.defaultSlideMs)}
            min={LOOP_SLIDE_MIN_MS / 1000}
            max={LOOP_SLIDE_MAX_MS / 1000}
            suffix="s"
            stepper
            width={64}
            disabled={disabled}
            ariaLabel="Seconds the picture is shown"
            onChange={(s) => onChange({ ...e, durationMs: Math.round(s * 1000) })}
          />
          {e.durationMs !== undefined && (
            <button
              type="button"
              className="small ghost"
              disabled={disabled}
              onClick={() => {
                const { durationMs: _d, ...rest } = e;
                onChange(rest);
              }}
            >
              Same as the loop
            </button>
          )}
        </PropertyRow>
      ) : (
        <>
          <span className="muted small">It plays to its end, then the loop goes on.</span>
          <PropertyRow label="Sound">
            <Select
              value={(e.audio?.gainDb ?? 0) <= -100 ? 'off' : 'on'}
              disabled={disabled}
              ariaLabel="Sound of the video"
              options={[
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off, so the loop’s music goes on' },
              ]}
              onChange={(v) => {
                const { gainDb: _g, ...audio } = e.audio ?? {};
                onChange({ ...e, audio: v === 'off' ? { ...audio, gainDb: -100 } : audio });
              }}
            />
          </PropertyRow>
          {(e.audio?.gainDb ?? 0) > -100 && (
            <SoundFields
              value={e.audio}
              file={m}
              disabled={disabled}
              onChange={(audio) => onChange({ ...e, audio })}
            />
          )}
        </>
      )}
    </div>
  );
}
