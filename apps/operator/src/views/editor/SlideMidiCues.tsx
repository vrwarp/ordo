import { type MidiCue, type MidiCueType, newId } from '@ordo/domain';
import {
  clampQuickQCue,
  clampQuickQPlayback,
  decodeQuickQ,
  encodeQuickQ,
  formatMidiCueSummary,
  formatQuickQ,
  type QuickQAction,
  type QuickQCommand,
  validateQuickQCue,
  velocityToLevelPct,
} from '@ordo/surfaces';
import { type ReactNode, useState } from 'react';
import { NumberField, SegmentedControl, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { MIDI_TEST_SOURCE, surfaces, useSurfaces } from '../../services/surfaces.ts';
import { same } from '../../lib/jsonEqual.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';

const CUE_TYPES: { value: MidiCueType; label: string }[] = [
  { value: 'noteOn', label: 'Note on' },
  { value: 'noteOff', label: 'Note off' },
  { value: 'cc', label: 'Control change (CC)' },
  { value: 'programChange', label: 'Program change' },
];

const QUICKQ_ACTIONS: { value: QuickQAction; label: string }[] = [
  { value: 'goToCue', label: 'Go to cue' },
  { value: 'go', label: 'Go (next)' },
  { value: 'pause', label: 'Pause or back' },
  { value: 'activate', label: 'Activate' },
  { value: 'release', label: 'Release' },
];

const numbers = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
const QUICKQ_PLAYBACKS = numbers(10);
const MIDI_CHANNELS = numbers(16);
/** The most cues one trigger or preset holds (packages/domain, `MidiPreset`). */
const MAX_CUES = 8;

type CueMode = 'quickq' | 'raw';

function defaultQuickQCommand(action: QuickQAction, playback: number): QuickQCommand {
  const pb = clampQuickQPlayback(playback);
  switch (action) {
    case 'goToCue':
      return { action: 'goToCue', playback: pb, cue: 1 };
    case 'activate':
      return { action: 'activate', playback: pb, levelPct: 100 };
    case 'release':
      return { action: 'release', playback: pb };
    case 'go':
      return { action: 'go', playback: pb };
    case 'pause':
      return { action: 'pause', playback: pb };
  }
}

/** What the QuickQ mode starts from. */
const FIRST_QUICKQ = encodeQuickQ({ action: 'goToCue', playback: 1, cue: 1 });
type Message = Pick<MidiCue, 'type' | 'channel' | 'number' | 'value'>;
const messageOf = ({ type, channel, number, value }: MidiCue): Message => ({ type, channel, number, value });

/** The MIDI cues of a slide, section, playlist item, background or lighting preset (QuickQ 20 or any MIDI message). */
export function SlideMidiCues({
  cues = [],
  onChange,
  readOnly,
  keepOne = false,
}: {
  cues?: MidiCue[];
  onChange: (cues: MidiCue[] | undefined) => void;
  readOnly: boolean;
  /** The last cue cannot be removed: a lighting preset has one at least. */
  keepOne?: boolean;
}) {
  const { midiOutputs, midiReady } = useSurfaces();
  const defaultOutput = useLibrary((st) => st.data.settings.surfaces.midiDefaultOutput);
  const [modeOverrides, setModeOverrides] = useState<Record<string, CueMode>>({});
  /** The messages QuickQ mode has replaced; they come back while nothing was changed in it. */
  const [replaced, setReplaced] = useState<Record<string, Message>>({});

  const modeOf = (c: MidiCue): CueMode => modeOverrides[c.id] ?? (decodeQuickQ(c) ? 'quickq' : 'raw');

  const updateCue = (id: string, patch: Partial<MidiCue>) => {
    onChange(cues.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };
  const updateQuickQ = (id: string, cmd: QuickQCommand) => updateCue(id, encodeQuickQ(cmd));

  const setMode = (c: MidiCue, mode: CueMode) => {
    setModeOverrides((prev) => ({ ...prev, [c.id]: mode }));
    const before = replaced[c.id];
    if (mode === 'quickq' && !decodeQuickQ(c)) {
      setReplaced((prev) => ({ ...prev, [c.id]: messageOf(c) }));
      updateCue(c.id, FIRST_QUICKQ);
    } else if (mode === 'raw' && before && same(messageOf(c), FIRST_QUICKQ)) {
      updateCue(c.id, before);
    }
  };

  const addCue = () => onChange([...cues, { id: newId(), ...FIRST_QUICKQ }]);
  const removeCue = (id: string) => {
    const next = cues.filter((c) => c.id !== id);
    onChange(next.length ? next : undefined);
  };

  const testCue = (c: MidiCue) => {
    if (surfaces()?.midi.send(messageOf(c), c.deviceName, MIDI_TEST_SOURCE)) {
      toast(`Sent ${formatMidiCueSummary(c)}.`, 'ok', 2000);
    } else {
      toast('Not sent. Check the MIDI output in Settings → MIDI.', 'warn');
    }
  };

  const outputNames = new Set(midiOutputs.map((o) => o.name));
  const full = cues.length >= MAX_CUES;

  return (
    <div className="col small" style={{ gap: 8 }}>
      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <b>MIDI cues</b>
        {!readOnly && (
          <button
            type="button"
            className="small"
            disabled={full}
            title={full ? `Maximum of ${MAX_CUES} cues` : undefined}
            onClick={addCue}
          >
            <Icon name="plus" size={11} />
            Cue
          </button>
        )}
      </div>
      {cues.length === 0 && (
        <span className="muted">No MIDI cues yet. They are sent when this goes live.</span>
      )}
      {cues.map((c, i) => {
        const mode = modeOf(c);
        const decoded = decodeQuickQ(c);
        const warnings = mode === 'raw' ? validateQuickQCue(c) : [];
        const last = keepOne && cues.length === 1;
        return (
          <div
            key={c.id}
            className="col"
            role="group"
            aria-label={`Cue ${i + 1}`}
            style={{
              gap: 6,
              padding: 8,
              border: '1px solid var(--line)',
              borderRadius: 4,
              background: 'var(--panel)',
            }}
          >
            <div
              className="row wrap"
              style={{ gap: 6, alignItems: 'center', justifyContent: 'space-between' }}
            >
              <SegmentedControl
                size="xs"
                ariaLabel="Kind of cue"
                value={mode}
                options={[
                  { value: 'quickq', label: 'QuickQ 20', disabled: readOnly },
                  { value: 'raw', label: 'Any MIDI', disabled: readOnly },
                ]}
                onChange={(m) => setMode(c, m)}
              />
              <span className="muted" style={{ fontSize: 11 }}>
                {c.type === 'noteOn'
                  ? `Ch ${c.channel} · Note on #${c.number} · Velocity ${c.value}`
                  : c.type === 'noteOff'
                    ? `Ch ${c.channel} · Note off #${c.number}`
                    : c.type === 'cc'
                      ? `Ch ${c.channel} · CC #${c.number} = ${c.value}`
                      : `Ch ${c.channel} · Program #${c.number}`}
              </span>
            </div>

            {mode === 'quickq' && decoded ? (
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                <Labeled text="Playback">
                  <Select
                    ariaLabel="Playback"
                    value={String(decoded.playback)}
                    options={QUICKQ_PLAYBACKS}
                    disabled={readOnly}
                    onChange={(pb) => updateQuickQ(c.id, { ...decoded, playback: Number(pb) })}
                  />
                </Labeled>
                <Select
                  ariaLabel="What it does"
                  value={decoded.action}
                  options={QUICKQ_ACTIONS}
                  disabled={readOnly}
                  onChange={(action) => updateQuickQ(c.id, defaultQuickQCommand(action, decoded.playback))}
                />
                {decoded.action === 'goToCue' && (
                  <Labeled
                    text="Cue"
                    title="Whole numbers from 1 to 127. Over MIDI, QuickQ only supports integer cue numbers in this range."
                  >
                    <NumberField
                      ariaLabel="Cue number"
                      min={1}
                      max={127}
                      width={56}
                      value={decoded.cue ?? 1}
                      disabled={readOnly}
                      onChange={(cue) => updateQuickQ(c.id, { ...decoded, cue: clampQuickQCue(cue) })}
                    />
                  </Labeled>
                )}
                {decoded.action === 'activate' && (
                  <NumberField
                    ariaLabel="Level"
                    min={1}
                    max={100}
                    width={56}
                    suffix="%"
                    value={velocityToLevelPct(c.value)}
                    disabled={readOnly}
                    onChange={(levelPct) => updateQuickQ(c.id, { ...decoded, levelPct })}
                  />
                )}
              </div>
            ) : (
              <>
                <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                  <Select
                    ariaLabel="Message"
                    value={c.type}
                    options={CUE_TYPES}
                    disabled={readOnly}
                    onChange={(type) => updateCue(c.id, { type })}
                  />
                  <Labeled text="Channel">
                    <Select
                      ariaLabel="Channel"
                      value={String(c.channel)}
                      options={MIDI_CHANNELS}
                      disabled={readOnly}
                      onChange={(ch) => updateCue(c.id, { channel: Number(ch) })}
                    />
                  </Labeled>
                  <Labeled text={c.type === 'programChange' ? 'Program' : c.type === 'cc' ? 'CC' : 'Note'}>
                    <NumberField
                      ariaLabel="Number"
                      min={0}
                      max={127}
                      width={56}
                      value={c.number}
                      disabled={readOnly}
                      onChange={(n) => updateCue(c.id, { number: Math.round(n) })}
                    />
                  </Labeled>
                  {c.type !== 'programChange' && (
                    <Labeled text={c.type === 'cc' ? 'Value' : 'Velocity'}>
                      <NumberField
                        ariaLabel={c.type === 'cc' ? 'Value' : 'Velocity'}
                        min={0}
                        max={127}
                        width={56}
                        value={c.value}
                        disabled={readOnly}
                        onChange={(n) => updateCue(c.id, { value: Math.round(n) })}
                      />
                    </Labeled>
                  )}
                </div>
                {decoded && (
                  <span className="tag" style={{ alignSelf: 'flex-start', background: 'var(--bg3)' }}>
                    {formatQuickQ(c)}
                  </span>
                )}
                {!decoded && warnings.length > 0 && (
                  <span style={{ fontSize: 11, color: 'var(--amber)' }}>{warnings[0]}</span>
                )}
              </>
            )}

            <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
              <span className="muted">Output</span>
              <Select
                ariaLabel="Output"
                style={{ flex: 1, minWidth: 0 }}
                value={c.deviceName ?? ''}
                disabled={readOnly}
                options={[
                  { value: '', label: defaultOutput ? `Default (${defaultOutput})` : 'All outputs' },
                  ...midiOutputs.map((o) => ({ value: o.name, label: o.name })),
                  ...(c.deviceName && !outputNames.has(c.deviceName)
                    ? [{ value: c.deviceName, label: `${c.deviceName} (not connected)` }]
                    : []),
                ]}
                onChange={(deviceName) => updateCue(c.id, { deviceName: deviceName || undefined })}
              />
              <Labeled
                text="Delay"
                title="Wait this long before sending the cue. Going live with another slide first cancels it."
              >
                <NumberField
                  ariaLabel="Delay"
                  min={0}
                  max={60000}
                  step={50}
                  width={64}
                  suffix="ms"
                  value={c.delayMs ?? 0}
                  disabled={readOnly}
                  onChange={(ms) => updateCue(c.id, { delayMs: Math.round(ms) || undefined })}
                />
              </Labeled>
              <button
                type="button"
                className="small"
                disabled={!midiReady}
                title={midiReady ? 'Send cue now' : 'MIDI is off. Turn it on in Settings → MIDI.'}
                onClick={() => testCue(c)}
              >
                Test
              </button>
              {!readOnly && (
                <button
                  type="button"
                  className="small ghost danger"
                  disabled={last}
                  title={last ? 'A preset needs at least one cue' : 'Remove cue'}
                  aria-label="Remove cue"
                  onClick={() => removeCue(c.id)}
                >
                  <Icon name="close" size={12} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A caption beside a control that has its own accessible name. */
function Labeled(props: { text: string; title?: string; children: ReactNode }) {
  return (
    <span className="row" style={{ gap: 4, alignItems: 'center' }} title={props.title}>
      <span className="muted">{props.text}</span>
      {props.children}
    </span>
  );
}
