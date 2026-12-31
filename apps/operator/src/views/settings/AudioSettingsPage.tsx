import { type AudioDevice, listAudioOutputs, PreviewPlayer, unlockDeviceLabels } from '@ordo/audio';
import { type AudioPair, MUSIC_FADE_MS, newId } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Field, NumberField, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useCapabilities } from '../../lib/capabilities.ts';
import { isMuted, MUTE_DB } from '../../services/controller.ts';
import { useLive } from '../../state/live.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { SaveBar, useSettingsDraft } from './useSettingsDraft.tsx';

const SECTION = { gap: 12, padding: '18px 0 20px' } as const;

/** Speakers, stereo pairs, the default pair and the volume (prd/06). Channels are 0-based in data, 1-based here. */
export function AudioSettingsPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('audio');
  const hasSinkId = useCapabilities((s) => s.caps.sinkId);
  const live = useLive((s) => s.state.mode === 'live');
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = async (probe = false) => {
    setBusy(true);
    try {
      setDevices(await listAudioOutputs({ probe }));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency list
  useEffect(() => {
    if (hasSinkId) void refresh();
  }, [hasSinkId]);
  const channels = devices.find((d) => d.deviceId === draft.houseDeviceId)?.channels ?? 2;
  const speakers = (which: 'house' | 'preview') => {
    const id = which === 'house' ? draft.houseDeviceId : draft.previewDeviceId;
    const label = which === 'house' ? draft.houseDeviceLabel : draft.previewDeviceLabel;
    const blocked = which === 'house' && live ? 'Not while a service is running' : undefined;
    const pick = (next: string) => {
      const d = devices.find((x) => x.deviceId === next);
      // Device ids differ per origin: the label is stored too, so the screens can match by it.
      setDraft(
        which === 'house'
          ? { ...draft, houseDeviceId: next || undefined, houseDeviceLabel: d?.label || undefined }
          : { ...draft, previewDeviceId: next || undefined, previewDeviceLabel: d?.label || undefined },
      );
    };
    return (
      <Field
        group
        label={which === 'house' ? 'Main speakers' : 'Preview speakers'}
        hint={
          which === 'house'
            ? 'For the sound of the service, from the screen that plays the sound.'
            : 'For listening to a file on this computer; the room does not hear it.'
        }
      >
        <div className="row">
          <Select
            ariaLabel={which === 'house' ? 'Main speakers' : 'Preview speakers'}
            style={{ flex: 1, minWidth: 0 }}
            value={id ?? ''}
            options={[
              { value: '', label: 'System default' },
              ...devices.map((d) => ({
                value: d.deviceId,
                label: `${d.label || 'Unnamed device'}${d.channels ? ` (${d.channels} ${d.channels === 1 ? 'channel' : 'channels'})` : ''}`,
              })),
              ...(id && !devices.some((d) => d.deviceId === id)
                ? [{ value: id, label: `${label ?? 'The saved device'} (not found here)` }]
                : []),
            ]}
            onChange={pick}
          />
          <button
            type="button"
            disabled={!!blocked}
            title={blocked ?? 'Play a tone'}
            aria-label={which === 'house' ? 'Test main speakers' : 'Test preview speakers'}
            onClick={() => void playTone(id)}
          >
            Test
          </button>
        </div>
      </Field>
    );
  };
  const chOptions = Array.from(
    { length: Math.max(channels, 2, ...draft.pairs.flatMap((p) => [p.left + 1, p.right + 1])) },
    (_, i) => ({ value: String(i), label: `Channel ${i + 1}` }),
  );
  const setPair = (id: string, patch: Partial<AudioPair>) =>
    setDraft({ ...draft, pairs: draft.pairs.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  return (
    <div className="col" style={{ gap: 12 }}>
      <h2>Audio</h2>
      {hasSinkId ? (
        <>
          <div className="row wrap">
            <button
              type="button"
              onClick={async () => {
                if (await unlockDeviceLabels()) await refresh(true);
                else toast('The browser did not allow the microphone, so the names stay hidden.', 'warn');
              }}
            >
              Show device names…
            </button>
            <button type="button" disabled={busy} onClick={() => void refresh(true)}>
              Look for devices again
            </button>
            <span className="muted small">
              Browsers show device names only to pages allowed to use the microphone.
            </span>
          </div>
          <div className="prop-section col" style={{ ...SECTION, maxWidth: 560 }}>
            {speakers('house')}
            {speakers('preview')}
          </div>
        </>
      ) : (
        <div className="banner" data-audio-system-only>
          This browser sends audio to the device’s system output. Speaker selection is available on the venue
          computer.
        </div>
      )}
      <div className="prop-section col" style={SECTION}>
        <h4>Stereo pairs</h4>
        <table className="list">
          <thead>
            <tr>
              <th>Name</th>
              <th>Left</th>
              <th>Right</th>
              <th>Default</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {draft.pairs.map((p) => {
              const isDefault = draft.defaultPairId === p.id;
              return (
                <tr key={p.id}>
                  <td>
                    <input
                      aria-label="Name"
                      value={p.name}
                      onChange={(e) => setPair(p.id, { name: e.target.value })}
                    />
                  </td>
                  <td>
                    <Select
                      ariaLabel={`${p.name}: left`}
                      value={String(p.left)}
                      options={chOptions}
                      onChange={(v) => setPair(p.id, { left: Number(v) })}
                    />
                  </td>
                  <td>
                    <Select
                      ariaLabel={`${p.name}: right`}
                      value={String(p.right)}
                      options={chOptions}
                      onChange={(v) => setPair(p.id, { right: Number(v) })}
                    />
                  </td>
                  <td>
                    <input
                      type="radio"
                      name="default-pair"
                      aria-label={`${p.name} is the default`}
                      checked={isDefault}
                      onChange={() => setDraft({ ...draft, defaultPairId: p.id })}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="small ghost"
                      disabled={isDefault}
                      title={isDefault ? 'Make another pair the default first' : 'Remove'}
                      aria-label={`Remove ${p.name}`}
                      onClick={() => setDraft({ ...draft, pairs: draft.pairs.filter((x) => x.id !== p.id) })}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button
          type="button"
          className="small"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            const n = draft.pairs.length;
            setDraft({
              ...draft,
              pairs: [...draft.pairs, { id: newId(), name: `Pair ${n + 1}`, left: n * 2, right: n * 2 + 1 }],
            });
          }}
        >
          <Icon name="plus" size={11} />
          Pair
        </button>
      </div>
      <div className="prop-section col" style={SECTION}>
        <NumberField
          label="Master volume"
          value={isMuted(draft.masterDb) ? MUTE_DB : draft.masterDb}
          min={MUTE_DB}
          max={12}
          onChange={(masterDb) => setDraft({ ...draft, masterDb })}
          suffix={isMuted(draft.masterDb) ? 'muted' : 'dB'}
        />
        <span className="muted small">Also on Live, at the bottom.</span>
        <NumberField
          label="Music fades out over"
          value={(draft.musicFadeMs ?? MUSIC_FADE_MS) / 1000}
          min={0}
          max={30}
          onChange={(s) => setDraft({ ...draft, musicFadeMs: Math.round(s * 1000) })}
          suffix="s"
        />
        <span className="muted small">
          When a loop is left, a video with sound begins, the audio is stopped or the service ends. The same
          in every room.
        </span>
      </div>
      <SaveBar of="audio" dirty={dirty} saving={saving} onSave={() => void save()} onRevert={revert} />
    </div>
  );
}

/** A second of a quiet tone on one device. */
async function playTone(deviceId: string | undefined): Promise<void> {
  const p = new PreviewPlayer(deviceId);
  try {
    await p.play(testToneUrl(), -12);
    setTimeout(() => p.stop(), 1200);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

let toneUrl: string | undefined;
/** A 1 s 440 Hz WAV for testing the speakers. */
function testToneUrl(): string {
  if (toneUrl) return toneUrl;
  const rate = 44100;
  const n = rate;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++)
    v.setInt16(
      44 + i * 2,
      Math.sin((2 * Math.PI * 440 * i) / rate) * 8000 * Math.min(1, (n - i) / 2000),
      true,
    );
  toneUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  return toneUrl;
}
