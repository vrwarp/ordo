import { api } from '@ordo/client';
import type { MotionSettings } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Check, NumberField, Select, TextField } from '../../components/fields.tsx';
import { saveSettings, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import { SaveBar, useSettingsDraft } from './useSettingsDraft.tsx';

function timeZones(): string[] {
  const i = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  try {
    return i.supportedValuesOf?.('timeZone') ?? ['UTC'];
  } catch {
    return ['UTC'];
  }
}

/** The two switches of generated backgrounds as drawn: the hub's values, or the ones being saved. */
export function MotionSwitches(props: {
  value: MotionSettings;
  saving?: boolean;
  onChange: (v: MotionSettings) => void;
}) {
  const { enabled, moving } = props.value;
  return (
    <div className="col" style={{ gap: 8 }} data-section="motion">
      <h2>Generated backgrounds</h2>
      <Check
        label="Use generated backgrounds"
        value={enabled}
        disabled={props.saving}
        onChange={(v) => props.onChange({ enabled: v, moving })}
      />
      <Check
        label="Move them on the screens"
        value={moving}
        disabled={props.saving || !enabled}
        onChange={(v) => props.onChange({ enabled, moving: v })}
      />
      <span className="muted small">
        Abstract backgrounds that ordo draws itself and that never repeat: choose one under Generated wherever
        a background is picked. With movement off, every one of them is a still picture, at once and also
        during a service. A screen that cannot keep up shows the still by itself. Both switches apply as soon
        as you click them.
      </span>
    </div>
  );
}

/**
 * Generated backgrounds (`settings.motion`, design/32): saved on the click like the Phones switch, not with the
 * page's Save, because the still switch is for the middle of a service.
 */
export function MotionSection() {
  const stored = useLibrary((s) => s.data.settings.motion);
  const [pending, setPending] = useState<MotionSettings | undefined>(undefined);
  const save = async (next: MotionSettings) => {
    setPending(next);
    try {
      await saveSettings('motion', next);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setPending(undefined);
    }
  };
  return (
    <MotionSwitches
      value={pending ?? { enabled: stored?.enabled === true, moving: stored?.moving !== false }}
      saving={pending !== undefined}
      onChange={(v) => void save(v)}
    />
  );
}

export function GeneralPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('general');
  const themes = useLibrary((s) => s.data.themes);
  const zones = timeZones();
  if (!zones.includes(draft.timeZone)) zones.unshift(draft.timeZone);
  return (
    <div className="col" style={{ gap: 12, maxWidth: 640 }}>
      <h2>General</h2>
      <TextField
        label="Venue name"
        value={draft.venueName}
        onChange={(venueName) => setDraft({ ...draft, venueName })}
      />
      <Select
        label="Time zone (countdowns and clocks)"
        value={draft.timeZone}
        options={zones}
        onChange={(timeZone) => setDraft({ ...draft, timeZone })}
      />
      <Check
        label="24-hour clock"
        value={draft.clock24h}
        onChange={(clock24h) => setDraft({ ...draft, clock24h })}
      />
      <label className="field">
        <span>Logo (shown by the Logo action)</span>
        <BackgroundPicker
          value={draft.logoMediaId}
          onChange={(logoMediaId) => setDraft({ ...draft, logoMediaId })}
        />
      </label>
      <Select
        label="Default theme for new songs"
        value={draft.defaultThemeId ?? ''}
        options={[
          { value: '', label: 'First theme' },
          ...themes.map((t) => ({ value: t.id, label: t.name })),
        ]}
        onChange={(v) => setDraft({ ...draft, defaultThemeId: v || undefined })}
      />
      <NumberField
        label="Default lines per slide"
        value={draft.defaultLinesPerSlide}
        min={1}
        max={12}
        onChange={(defaultLinesPerSlide) => setDraft({ ...draft, defaultLinesPerSlide })}
      />
      <TextField
        label="CCLI Church Copyright License number (optional)"
        value={draft.ccliLicense ?? ''}
        placeholder="e.g. 123456 — shown on song title slides"
        onChange={(v) => setDraft({ ...draft, ccliLicense: v.trim() ? v : undefined })}
      />
      <Check
        label="Include auto-generated title slide on new songs by default"
        value={Boolean(draft.defaultTitleSlide)}
        onChange={(defaultTitleSlide) =>
          setDraft({ ...draft, defaultTitleSlide: defaultTitleSlide || undefined })
        }
      />
      <NumberField
        label="GO lead time (ms)"
        value={draft.defaultPreRollMs}
        min={0}
        max={500}
        onChange={(defaultPreRollMs) => setDraft({ ...draft, defaultPreRollMs })}
      />
      <Check
        label="Prepare videos in this browser before uploading (faster uploads, less hub load)"
        value={draft.clientVideoTranscode ?? true}
        onChange={(clientVideoTranscode) => setDraft({ ...draft, clientVideoTranscode })}
      />
      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onRevert={revert} />
      <MotionSection />
      <BibleKeysCard />
    </div>
  );
}

type BibleStatus = {
  configured: { esv: boolean; apiBible: boolean };
  translations: { id: string; name: string }[];
  problem?: string;
};

/** The church's keys for Bible passages in Decks (design/31 W12): written here, never shown again. */
function BibleKeysCard() {
  const [status, setStatus] = useState<BibleStatus>();
  const [draft, setDraft] = useState({ esv: '', apiBible: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<BibleStatus>('/bible').then(setStatus, () => undefined);
  }, []);
  const send = async (json: Record<string, string | null>) => {
    setBusy(true);
    try {
      const s = await api<BibleStatus>('/bible/keys', { method: 'PUT', json });
      setStatus(s);
      setDraft({ esv: '', apiBible: '' });
      if (s.problem) toast(s.problem, 'warn');
      else toast('Bible keys saved', 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  // An older hub has no Bible passages.
  if (!status) return null;
  const field = (k: 'esv' | 'apiBible', label: string) => (
    <div className="row" style={{ alignItems: 'end', gap: 8 }}>
      <label className="field grow">
        <span>{label}</span>
        <input
          type="password"
          autoComplete="off"
          placeholder={status.configured[k] ? 'A key is set. Type a new one to replace it' : 'No key yet'}
          value={draft[k]}
          onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
        />
      </label>
      {status.configured[k] && (
        <button type="button" disabled={busy} onClick={() => void send({ [k]: null })}>
          Remove
        </button>
      )}
    </div>
  );
  return (
    <section className="card col" style={{ gap: 10, marginTop: 24 }} data-bible-keys>
      <h3 style={{ margin: 0 }}>Bible passages in Decks</h3>
      <span className="muted small">
        Each service gives your church its own key: api.esv.org for the ESV, api.bible for the NIV, NLT and
        NIrV. The keys stay on this hub.
      </span>
      {field('esv', 'ESV key (api.esv.org)')}
      {field('apiBible', 'API.Bible key')}
      <div className="row" style={{ gap: 10 }}>
        <button
          type="button"
          className="primary"
          disabled={busy || !(draft.esv.trim() || draft.apiBible.trim())}
          onClick={() =>
            void send({
              ...(draft.esv.trim() ? { esv: draft.esv.trim() } : {}),
              ...(draft.apiBible.trim() ? { apiBible: draft.apiBible.trim() } : {}),
            })
          }
        >
          Save keys
        </button>
        <span className="muted small">
          {status.translations.length ? `Ready: ${status.translations.map((t) => t.id).join(', ')}` : ''}
        </span>
      </div>
      {status.problem && <div className="banner">{status.problem}</div>}
    </section>
  );
}
