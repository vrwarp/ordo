import {
  type ActionId,
  type MidiMapping,
  type MidiPreset,
  newId,
  PROPRESENTER_MIDI_MAPPINGS,
  QUICKQ_MIDI_MAPPINGS,
  QUICKQ_STARTER_MIDI_PRESETS,
} from '@ordo/domain';
import {
  clampQuickQCue,
  encodeQuickQ,
  formatMidiCueSummary,
  formatQuickQCommand,
  formatQuickQMapping,
  type MidiActivityEvent,
  MidiDriver,
  NUMBERED_ACTIONS,
  type QuickQCommand,
} from '@ordo/surfaces';
import { useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Disclosure } from '../../components/Disclosure.tsx';
import { NumberField, SegmentedControl, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { presetUsersText } from '../../lib/presetUse.ts';
import { clearMidiLog, MIDI_TEST_SOURCE, surfaces, useSurfaces } from '../../services/surfaces.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { MidiCues } from './MidiCues.tsx';
import { ActionArg } from './ActionArg.tsx';
import { ACTION_OPTIONS, actionText } from './actions.ts';
import { SaveBar, useOtherSurfacePages, useSettingsDraft } from './useSettingsDraft.tsx';

const MAPPING_KINDS: { value: MidiMapping['kind']; label: string }[] = [
  { value: 'note', label: 'Note on' },
  { value: 'noteOff', label: 'Note off' },
  { value: 'cc', label: 'CC' },
  { value: 'programChange', label: 'Program change' },
];

/** What in a message can name the section, slide or item of an action. */
const NUMBER_SOURCE = {
  note: 'The velocity',
  noteOff: 'The velocity',
  cc: 'The controller’s value',
  programChange: 'The program number',
} as const;

/** Whether the message's own value names the section, slide or item (`matchMidi`). */
const takesNumber = (m: MidiMapping): boolean =>
  NUMBERED_ACTIONS.has(m.action.id) &&
  (m.kind === 'cc'
    ? m.paramSource === 'ccValue'
    : m.kind === 'programChange'
      ? m.paramSource === 'velocity' || m.paramSource === 'ccValue'
      : m.paramSource === 'velocity');
const sourceOf = (kind: MidiMapping['kind'], fromMessage: boolean) =>
  fromMessage ? (kind === 'cc' ? 'ccValue' : 'velocity') : undefined;

const READY_MAPPINGS: { name: string; maps: MidiMapping[] }[] = [
  { name: 'QuickQ 20', maps: QUICKQ_MIDI_MAPPINGS },
  { name: 'ProPresenter 7', maps: PROPRESENTER_MIDI_MAPPINGS },
  {
    name: 'Foot pedal (notes 60 and 62)',
    maps: [
      { id: 'pedal-next', kind: 'note', number: 60, threshold: 1, action: { id: 'next' } },
      { id: 'pedal-prev', kind: 'note', number: 62, threshold: 1, action: { id: 'prev' } },
    ],
  },
];

const PLAYBACKS = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
const CHANNELS = [
  { value: '', label: 'Any' },
  ...Array.from({ length: 16 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })),
];

const PRESET_COLORS = [
  { value: '#f59e0b', label: 'Amber' },
  { value: '#3b82f6', label: 'Blue' },
  { value: '#14b8a6', label: 'Teal' },
  { value: '#a855f7', label: 'Purple' },
  { value: '#ec4899', label: 'Pink' },
  { value: '#ef4444', label: 'Red' },
  { value: '#22c55e', label: 'Green' },
  { value: '#e5e7eb', label: 'White' },
] as const;
/** The most presets the hub keeps (packages/domain, `SurfaceSettings.midiPresets`). */
const MAX_PRESETS = 64;

type LogFilter = 'all' | 'in' | 'out' | 'dropped';
const LOG_FILTERS: { value: LogFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'in', label: 'In' },
  { value: 'out', label: 'Out' },
  { value: 'dropped', label: 'Not sent' },
];

const LOG_STATUS: Record<MidiActivityEvent['status'], { label: string; color?: string }> = {
  sent: { label: 'Sent', color: 'var(--green)' },
  dropped: { label: 'Not sent', color: 'var(--red)' },
  matched: { label: 'Used', color: 'var(--green)' },
  unmatched: { label: 'No mapping' },
};

function formatTimeMs(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function formatMessageRaw(m: MidiActivityEvent['message']): string {
  if (m.kind === 'programChange') return `Ch ${m.channel} · Program #${m.number}`;
  if (m.kind === 'cc') return `Ch ${m.channel} · CC #${m.number} = ${m.value}`;
  if (m.kind === 'noteOff') return `Ch ${m.channel} · Note off #${m.number}`;
  return `Ch ${m.channel} · Note on #${m.number} · Velocity ${m.value}`;
}

const logDetail = (ev: MidiActivityEvent) =>
  [ev.actions?.map((a) => actionText(a)).join(', '), ev.detail].filter(Boolean).join(' · ');

function formatLogLine(ev: MidiActivityEvent): string {
  const raw = formatMessageRaw(ev.message);
  const text = ev.quickq ? `${ev.quickq} (${raw})` : raw;
  const extra = [LOG_STATUS[ev.status].label, logDetail(ev), ev.loopWarning ? 'Loop?' : '']
    .filter(Boolean)
    .join(' · ');
  return `[${formatTimeMs(ev.time)}] ${ev.direction === 'in' ? 'IN ' : 'OUT'} [${ev.device}] ${ev.hex} | ${text} | ${extra}`;
}

/** MIDI devices, lighting presets, input mappings, the QuickQ 20 and the activity log (prd/07). */
export function MidiPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('surfaces', 'midi');
  const { draft: keymap } = useSettingsDraft('keymap');
  const also = useOtherSurfacePages('midi');
  const library = useLibrary((s) => s.data);
  const { midiEnabled, midiReady, midiError, midiInputs, midiOutputs, midiLog } = useSurfaces();
  const [learning, setLearning] = useState<string | null>(null);
  const [newAction, setNewAction] = useState<ActionId>('next');
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);

  const [playback, setPlayback] = useState(1);
  const [cue, setCue] = useState(1);
  const [level, setLevel] = useState(100);

  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [pausedLog, setPausedLog] = useState<MidiActivityEvent[] | null>(null);

  const maps = draft.midi;
  const setMaps = (next: (maps: MidiMapping[]) => MidiMapping[]) =>
    setDraft((prev) => ({ ...prev, midi: next(prev.midi) }));
  const setMap = (id: string, patch: Partial<MidiMapping>) =>
    setMaps((all) => all.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const setKind = (m: MidiMapping, kind: MidiMapping['kind']) =>
    setMap(m.id, { kind, paramSource: sourceOf(kind, takesNumber(m)) });

  const presets: MidiPreset[] = draft.midiPresets ?? [];
  const setPresets = (midiPresets: MidiPreset[]) => setDraft({ ...draft, midiPresets });
  const updatePreset = (id: string, patch: Partial<MidiPreset>) =>
    setPresets(presets.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  const inputNames = midiInputs.map((i) => i.name);
  const outputNames = midiOutputs.map((o) => o.name);
  const off = 'MIDI is off';

  const learn = async (target: MidiMapping | null) => {
    const s = surfaces();
    if (!s) return;
    const action = target?.action ?? { id: newAction };
    setLearning(target?.id ?? '__new');
    toast('Press the pedal, key or button now (5 s).', 'info', 5000);
    const m = await s.midi.learn(action, 5000, { acceptNoteOff: target?.kind === 'noteOff' });
    setLearning(null);
    if (!m) {
      toast('Nothing received.', 'warn');
      return;
    }
    if (target)
      setMap(target.id, {
        deviceName: m.deviceName,
        kind: m.kind,
        number: m.number,
        channel: m.channel,
        threshold: m.threshold,
        paramSource: sourceOf(m.kind, takesNumber(target)),
      });
    else setMaps((all) => [...all, m]);
  };

  const duplicateMap = (m: MidiMapping) =>
    setMaps((all) => all.flatMap((x) => (x.id === m.id ? [x, { ...structuredClone(x), id: newId() }] : [x])));
  const removeMap = (m: MidiMapping) => setMaps((all) => all.filter((x) => x.id !== m.id));
  const replaceMaps = async (name: string, next: MidiMapping[]) => {
    if (
      maps.length &&
      !(await confirmDialog(
        'Replace the input mappings',
        `${maps.length === 1 ? 'Replace the input mapping' : `Replace all ${maps.length} input mappings`} with those for ${name}?`,
        'Replace',
        true,
      ))
    )
      return;
    setMaps(() => next.map((m) => ({ ...m, id: newId() })));
  };

  const deletePreset = async (p: MidiPreset) => {
    const users = presetUsersText(p, library, keymap, draft);
    if (
      users &&
      !(await confirmDialog(
        'Delete lighting preset',
        `“${p.name}” is used by ${users}. These then send nothing until another preset is chosen. Delete it anyway?`,
        'Delete',
        true,
      ))
    )
      return;
    setDraft((prev) => ({ ...prev, midiPresets: prev.midiPresets.filter((x) => x.id !== p.id) }));
  };

  const sent = (ok: boolean | undefined, what: string) =>
    ok ? toast(`Sent ${what}.`, 'ok', 2000) : toast('Not sent. Check the default MIDI output.', 'warn');
  /** The outputs as this page has them, saved or not. */
  const testPreset = (p: MidiPreset) =>
    sent(
      surfaces()?.midi.sendCues(
        p.cues.map((c) => ({ ...c, deviceName: c.deviceName ?? draft.midiDefaultOutput })),
        `${MIDI_TEST_SOURCE}: ${p.name}`,
      ),
      p.name,
    );
  const testQuickQ = (cmd: QuickQCommand) =>
    sent(
      surfaces()?.midi.send(encodeQuickQ(cmd), draft.midiDefaultOutput, MIDI_TEST_SOURCE),
      formatQuickQCommand(cmd),
    );

  const visibleLog = (pausedLog ?? midiLog).filter((ev) =>
    logFilter === 'all'
      ? true
      : logFilter === 'dropped'
        ? ev.status === 'dropped'
        : ev.direction === logFilter,
  );
  const copyLog = async () => {
    try {
      await navigator.clipboard.writeText(visibleLog.map(formatLogLine).join('\n'));
      toast(`Copied ${visibleLog.length} ${visibleLog.length === 1 ? 'line' : 'lines'}.`, 'ok', 2000);
    } catch {
      toast('Could not copy to the clipboard.', 'warn');
    }
  };

  const nameless = presets.some((p) => !p.name.trim());

  return (
    <div className="col" style={{ gap: 12 }}>
      <h2>MIDI</h2>

      {!MidiDriver.supported && (
        <div className="banner" style={{ margin: 0 }}>
          <b>This browser cannot use MIDI.</b> Use Chrome, Edge or Opera, over HTTPS or on localhost.
        </div>
      )}

      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <span className={`dot ${midiReady ? 'green' : 'grey'}`} />
        <span>{midiReady ? 'MIDI is on' : midiEnabled ? 'Connecting…' : off}</span>
        {midiEnabled ? (
          <>
            <button type="button" className="small" onClick={() => void surfaces()?.disableMidi()}>
              Turn off MIDI
            </button>
            <button
              type="button"
              className="small"
              disabled={!midiReady}
              onClick={() => surfaces()?.refreshMidi()}
            >
              Refresh devices
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="primary small"
              disabled={!MidiDriver.supported}
              onClick={() => void surfaces()?.enableMidi()}
            >
              Turn on MIDI
            </button>
            {MidiDriver.supported && !midiError && (
              <span className="muted small">The browser then asks for permission.</span>
            )}
          </>
        )}
      </div>

      {midiError && MidiDriver.supported && (
        <div className="banner warn" style={{ margin: 0 }}>
          <b>{midiError.message}</b> {midiError.hint}
        </div>
      )}

      <div className="prop-section col small" style={{ gap: 12, padding: '18px 0 20px' }}>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <b>Default MIDI output</b>
          <Select
            ariaLabel="Default MIDI output"
            style={{ width: 280 }}
            value={draft.midiDefaultOutput ?? ''}
            options={[
              { value: '', label: 'All outputs' },
              ...outputNames.map((name) => ({ value: name, label: name })),
              ...(draft.midiDefaultOutput && !outputNames.includes(draft.midiDefaultOutput)
                ? [{ value: draft.midiDefaultOutput, label: `${draft.midiDefaultOutput} (not connected)` }]
                : []),
            ]}
            onChange={(name) => setDraft({ ...draft, midiDefaultOutput: name || undefined })}
          />
          <span className="muted">For every cue that names no output of its own.</span>
        </div>
        <DeviceNames title="Inputs" names={inputNames} />
        <DeviceNames title="Outputs" names={outputNames} />
      </div>

      <div className="prop-section col small" style={{ gap: 12, padding: '18px 0 20px' }}>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <b>Lighting presets</b>
          <button
            type="button"
            className="small"
            disabled={presets.length >= MAX_PRESETS}
            title={presets.length >= MAX_PRESETS ? `You can have up to ${MAX_PRESETS} presets` : undefined}
            onClick={() => {
              const id = newId();
              setPresets([
                ...presets,
                {
                  id,
                  name: `Lighting preset ${presets.length + 1}`,
                  color: PRESET_COLORS[presets.length % PRESET_COLORS.length]!.value,
                  cues: [{ id: newId(), ...encodeQuickQ({ action: 'goToCue', playback: 1, cue: 1 }) }],
                },
              ]);
              setEditingPresetId(id);
            }}
          >
            <Icon name="plus" size={11} />
            Lighting preset
          </button>
        </div>
        {presets.length === 0 && (
          <span className="muted">
            Give your lighting cues names (“Lights: Full”, “Stage: Blue”) to choose them in playlists, songs
            and backgrounds.
          </span>
        )}
        {presets.map((p) => {
          const editing = editingPresetId === p.id;
          return (
            <div
              key={p.id}
              className="col"
              style={{
                gap: 6,
                padding: 8,
                border: '1px solid var(--line)',
                borderLeft: `4px solid ${p.color ?? 'var(--line)'}`,
                borderRadius: 4,
                background: 'var(--panel)',
              }}
            >
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <input
                  aria-label="Name"
                  value={p.name}
                  style={{ width: 170, fontWeight: 600 }}
                  onChange={(e) => updatePreset(p.id, { name: e.target.value })}
                />
                <Select
                  ariaLabel="Color"
                  value={p.color ?? ''}
                  options={[
                    { value: '', label: 'No color' },
                    ...PRESET_COLORS,
                    ...(p.color && !PRESET_COLORS.some((c) => c.value === p.color)
                      ? [{ value: p.color, label: 'Own color' }]
                      : []),
                  ]}
                  onChange={(color) => updatePreset(p.id, { color: color || undefined })}
                />
                <span className="muted grow ellipsis" style={{ fontSize: 11 }}>
                  {p.cues.map(formatMidiCueSummary).join(' + ')}
                </span>
                <button
                  type="button"
                  className="small"
                  disabled={!midiReady}
                  title={midiReady ? 'Send it now' : off}
                  onClick={() => testPreset(p)}
                >
                  Test
                </button>
                <button
                  type="button"
                  className={`small ${editing ? 'on' : ''}`}
                  style={{ minWidth: 76, justifyContent: 'center' }}
                  aria-expanded={editing}
                  onClick={() => setEditingPresetId(editing ? null : p.id)}
                >
                  {editing ? 'Done' : 'Edit cues'}
                </button>
                <button
                  type="button"
                  className="small ghost danger"
                  title="Delete preset"
                  aria-label={`Delete ${p.name}`}
                  onClick={() => void deletePreset(p)}
                >
                  <Icon name="trash" size={12} />
                </button>
              </div>
              {editing && (
                <>
                  <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                    <span className="muted">It calls</span>
                    <Select
                      ariaLabel="What it calls"
                      value={p.step ?? ''}
                      options={[
                        { value: '', label: 'A scene of its own' },
                        { value: 'next', label: 'The next scene' },
                        { value: 'prev', label: 'The previous scene' },
                      ]}
                      onChange={(step) => updatePreset(p.id, { step: step || undefined })}
                    />
                    {p.step && (
                      <span className="muted">
                        It is sent once for each section and not again on the way back. If your lights can
                        take a note for each scene, use that: then going back is right too.
                      </span>
                    )}
                  </div>
                  <MidiCues
                    cues={p.cues}
                    readOnly={false}
                    keepOne
                    onChange={(cues) => cues && updatePreset(p.id, { cues })}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="row wrap" style={{ gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 style={{ margin: '4px 0 0' }}>Input mappings</h3>
        <button
          type="button"
          className="small"
          aria-haspopup="menu"
          onClick={(e) =>
            openContextMenu(
              e,
              READY_MAPPINGS.map(({ name, maps: next }) => ({
                label: name,
                onSelect: () => void replaceMaps(name, next),
              })),
            )
          }
        >
          Replace mappings with…
          <Icon name="chevronDown" size={11} />
        </button>
      </div>
      <table className="list tight">
        <thead>
          <tr>
            <th>Device</th>
            <th>Message</th>
            <th>Number</th>
            <th>Channel</th>
            <th title="The lowest velocity or value that counts">Trigger from</th>
            <th>Action</th>
            <th>Which one</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {maps.map((m) => {
            const fromMessage = takesNumber(m);
            const quickQHint = formatQuickQMapping(m);
            return (
              <tr
                key={m.id}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    {
                      label: 'Learn',
                      disabled: !midiReady || learning !== null,
                      onSelect: () => void learn(m),
                    },
                    { label: 'Duplicate', onSelect: () => duplicateMap(m) },
                    { kind: 'separator' },
                    { label: 'Remove', danger: true, onSelect: () => removeMap(m) },
                  ])
                }
              >
                <td>
                  <Select
                    ariaLabel="Device"
                    value={m.deviceName ?? ''}
                    options={[
                      { value: '', label: 'Any device' },
                      ...[...new Set(inputNames)].map((name) => ({ value: name, label: name })),
                      ...(m.deviceName && !inputNames.includes(m.deviceName)
                        ? [{ value: m.deviceName, label: `${m.deviceName} (not connected)` }]
                        : []),
                    ]}
                    onChange={(name) => setMap(m.id, { deviceName: name || undefined })}
                  />
                </td>
                <td>
                  <Select
                    ariaLabel="Message"
                    value={m.kind}
                    options={MAPPING_KINDS}
                    onChange={(kind) => setKind(m, kind)}
                  />
                </td>
                <td>
                  <div className="col" style={{ gap: 2 }}>
                    <NumberField
                      ariaLabel="Number"
                      min={0}
                      max={127}
                      width={64}
                      value={m.number}
                      onChange={(n) => setMap(m.id, { number: Math.round(n) })}
                    />
                    {quickQHint && (
                      <span className="muted" style={{ fontSize: 10 }}>
                        {quickQHint}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <Select
                    ariaLabel="Channel"
                    value={m.channel ? String(m.channel) : ''}
                    options={CHANNELS}
                    onChange={(ch) => setMap(m.id, { channel: ch ? Number(ch) : undefined })}
                  />
                </td>
                <td>
                  {(m.kind === 'note' || m.kind === 'cc') && !fromMessage ? (
                    <NumberField
                      ariaLabel="Trigger from"
                      min={1}
                      max={127}
                      width={64}
                      value={m.threshold}
                      onChange={(n) => setMap(m.id, { threshold: Math.round(n) })}
                    />
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <Select
                    ariaLabel="Action"
                    value={m.action.id}
                    options={ACTION_OPTIONS}
                    onChange={(id) => setMap(m.id, { action: { id } })}
                  />
                </td>
                <td>
                  <div className="row" style={{ gap: 6 }}>
                    {NUMBERED_ACTIONS.has(m.action.id) && (
                      <Select
                        ariaLabel="Which one"
                        value={fromMessage ? 'message' : 'fixed'}
                        options={[
                          { value: 'fixed', label: 'Always' },
                          { value: 'message', label: NUMBER_SOURCE[m.kind] },
                        ]}
                        onChange={(v) => setMap(m.id, { paramSource: sourceOf(m.kind, v === 'message') })}
                      />
                    )}
                    {!fromMessage && (
                      <ActionArg action={m.action} onChange={(action) => setMap(m.id, { action })} />
                    )}
                  </div>
                </td>
                <td>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className={`small ${learning === m.id ? 'on' : ''}`}
                      style={{ minWidth: 82, justifyContent: 'center' }}
                      disabled={!midiReady || learning !== null}
                      title={midiReady ? 'Assign the next key, pedal, or button pressed' : off}
                      onClick={() => void learn(m)}
                    >
                      {learning === m.id ? 'Listening…' : 'Learn'}
                    </button>
                    <button
                      type="button"
                      className="small ghost"
                      title="Duplicate"
                      aria-label="Duplicate"
                      onClick={() => duplicateMap(m)}
                    >
                      <Icon name="copy" size={12} />
                    </button>
                    <button
                      type="button"
                      className="small ghost"
                      title="Remove"
                      aria-label="Remove"
                      onClick={() => removeMap(m)}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {maps.length === 0 && (
            <tr>
              <td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 16 }}>
                No mappings yet. Choose an action, press Learn, then the pedal, key or button.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <span>New mapping for</span>
        <Select
          ariaLabel="Action of the new mapping"
          value={newAction}
          options={ACTION_OPTIONS}
          onChange={setNewAction}
        />
        <button
          type="button"
          style={{ minWidth: 92, justifyContent: 'center' }}
          disabled={!midiReady || learning !== null}
          title={midiReady ? undefined : off}
          onClick={() => void learn(null)}
        >
          {learning === '__new' ? 'Listening…' : 'Learn'}
        </button>
        <button
          type="button"
          onClick={() =>
            setMaps((all) => [
              ...all,
              { id: newId(), kind: 'note', number: 60, threshold: 1, action: { id: newAction } },
            ])
          }
        >
          Add by hand
        </button>
      </div>

      <Disclosure title="ChamSys QuickQ 20">
        <div className="col small" style={{ gap: 10, paddingTop: 10 }}>
          <span className="muted">
            Connect it with a USB to 5-pin MIDI cable. It listens on channel 1 for playbacks 1 to 10 and whole
            cue numbers 1 to 127, and sends MIDI from version 11 on.
          </span>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <b>Test</b>
            <span className="muted">Playback</span>
            <Select
              ariaLabel="Playback"
              value={String(playback)}
              options={PLAYBACKS}
              onChange={(v) => setPlayback(Number(v))}
            />
            <span className="muted">Cue</span>
            <NumberField
              ariaLabel="Cue"
              min={1}
              max={127}
              width={56}
              value={cue}
              onChange={(n) => setCue(clampQuickQCue(n))}
            />
            <span className="muted">Level</span>
            <NumberField
              ariaLabel="Level"
              min={1}
              max={100}
              width={56}
              suffix="%"
              value={level}
              onChange={setLevel}
            />
            {(
              [
                ['Go to cue', { action: 'goToCue', playback, cue }],
                ['Go', { action: 'go', playback }],
                ['Pause or back', { action: 'pause', playback }],
                ['Activate', { action: 'activate', playback, levelPct: level }],
                ['Release', { action: 'release', playback }],
              ] as [string, QuickQCommand][]
            ).map(([label, cmd]) => (
              <button
                key={label}
                type="button"
                className="small"
                disabled={!midiReady}
                title={midiReady ? undefined : off}
                onClick={() => testQuickQ(cmd)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="small"
              disabled={presets.length > 0}
              title={presets.length ? 'There are lighting presets already' : undefined}
              onClick={() =>
                setPresets(
                  QUICKQ_STARTER_MIDI_PRESETS.map((p) => ({
                    ...p,
                    id: newId(),
                    cues: p.cues.map((c) => ({ ...c, id: newId() })),
                  })),
                )
              }
            >
              Add two lighting presets to start with
            </button>
            <span className="muted">
              With stage colors on a playback of their own, give “Lights: Full” a second cue that releases it.
            </span>
          </div>
        </div>
      </Disclosure>

      <div className="prop-section col small" style={{ gap: 8, padding: '18px 0 20px' }}>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <b>Activity</b>
          <SegmentedControl
            size="xs"
            ariaLabel="Show"
            value={logFilter}
            options={LOG_FILTERS}
            onChange={setLogFilter}
          />
          <span className="spacer" />
          <button
            type="button"
            className={`small ${pausedLog ? 'on' : ''}`}
            style={{ minWidth: 68, justifyContent: 'center' }}
            onClick={() => setPausedLog((cur) => (cur ? null : [...midiLog]))}
          >
            {pausedLog ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className="small"
            disabled={!visibleLog.length}
            onClick={() => void copyLog()}
          >
            Copy
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={!midiLog.length && !pausedLog}
            onClick={() => {
              clearMidiLog();
              setPausedLog(null);
            }}
          >
            Clear
          </button>
        </div>

        {visibleLog.length === 0 ? (
          <span className="muted">
            {logFilter === 'all'
              ? 'Nothing yet. Every MIDI message that comes in or goes out is listed here.'
              : 'Nothing here with this filter.'}
          </span>
        ) : (
          <div style={{ maxHeight: 240, overflowY: 'auto' }}>
            <table className="list" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>In or out</th>
                  <th>Device</th>
                  <th>Bytes</th>
                  <th>Message</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {visibleLog.map((ev) => (
                  <tr key={ev.id}>
                    <td style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{formatTimeMs(ev.time)}</td>
                    <td>
                      <span className="tag">{ev.direction === 'out' ? 'Out' : 'In'}</span>
                    </td>
                    <td>{ev.device}</td>
                    <td style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{ev.hex}</td>
                    <td>
                      <div className="col" style={{ gap: 1 }}>
                        <span>{ev.quickq ?? formatMessageRaw(ev.message)}</span>
                        {ev.quickq && (
                          <span className="muted" style={{ fontSize: 10 }}>
                            {formatMessageRaw(ev.message)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="row wrap" style={{ gap: 4, alignItems: 'center' }}>
                        <span className="tag" style={{ color: LOG_STATUS[ev.status].color }}>
                          {LOG_STATUS[ev.status].label}
                        </span>
                        {ev.loopWarning && (
                          <span
                            className="tag"
                            title="The same message was sent less than 50 ms earlier: a device may be echoing what it receives"
                            style={{ color: 'var(--amber)' }}
                          >
                            Loop?
                          </span>
                        )}
                        <span className="muted" style={{ fontSize: 11 }}>
                          {logDetail(ev)}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <SaveBar
        of="surfaces"
        dirty={dirty}
        saving={saving}
        also={also}
        problem={nameless ? 'Every lighting preset needs a name.' : undefined}
        onSave={() => void save()}
        onRevert={revert}
      />
    </div>
  );
}

function DeviceNames({ title, names }: { title: string; names: string[] }) {
  return (
    <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
      <b style={{ minWidth: 60 }}>{title}</b>
      {names.map((name) => (
        <span key={name} className="tag">
          {name}
        </span>
      ))}
      {!names.length && <span className="muted">None found.</span>}
    </div>
  );
}
