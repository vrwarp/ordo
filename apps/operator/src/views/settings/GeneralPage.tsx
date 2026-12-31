import { api } from '@ordo/client';
import { type MotionSettings, translationLabel } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Check, Field, NumberField, Select, TextField } from '../../components/fields.tsx';
import { canOptInBooth, setBoothOptIn, useCapabilities } from '../../lib/capabilities.ts';
import { defaultTheme } from '../../lib/defaultTheme.ts';
import { saveSettings, useLibrary } from '../../state/library.ts';
import { currentRole } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import { SaveBar, useSettingsDraft } from './useSettingsDraft.tsx';

/** Every time zone, the chosen one and this computer's first. */
function timeZones(chosen: string): { value: string; label: string }[] {
  const i = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let all: string[] = [];
  try {
    all = i.supportedValuesOf?.('timeZone') ?? [];
  } catch {
    // An older browser: only the ones above the list.
  }
  return [...new Set([chosen, here, ...all, 'UTC'])].map((value) => ({
    value,
    label: value === here ? `${value} (this computer)` : value,
  }));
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
        a background is picked. With movement off, every one of them becomes a still image right away, even
        during a service. A screen that can’t keep up switches to a still image automatically. Both switches
        apply as soon as you click them.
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
  const [zones] = useState(() => timeZones(draft.timeZone));
  return (
    <div className="col" style={{ gap: 12, maxWidth: 640 }}>
      <h2>General</h2>
      <TextField
        label="Venue name"
        value={draft.venueName}
        onChange={(venueName) => setDraft({ ...draft, venueName })}
      />
      <Select
        label="Time zone of clocks and countdowns"
        value={draft.timeZone}
        options={zones}
        onChange={(timeZone) => setDraft({ ...draft, timeZone })}
      />
      <Check
        label="24-hour clock"
        value={draft.clock24h}
        onChange={(clock24h) => setDraft({ ...draft, clock24h })}
      />
      <Field group label="Logo" hint="On the screens while “Show logo” is on.">
        <BackgroundPicker
          title="Choose the logo"
          value={draft.logoMediaId}
          onChange={(logoMediaId) => setDraft({ ...draft, logoMediaId })}
        />
      </Field>
      <Select
        label="Default theme for new songs"
        value={defaultTheme(themes, draft).id}
        options={themes.map((t) => ({ value: t.id, label: t.name }))}
        onChange={(defaultThemeId) => setDraft({ ...draft, defaultThemeId })}
      />
      <NumberField
        label="Lines per slide in new songs"
        value={draft.defaultLinesPerSlide}
        min={1}
        max={12}
        onChange={(defaultLinesPerSlide) => setDraft({ ...draft, defaultLinesPerSlide })}
      />
      <TextField
        label="CCLI license number (on title slides)"
        value={draft.ccliLicense ?? ''}
        placeholder="e.g. 123456"
        onChange={(v) => setDraft({ ...draft, ccliLicense: v.trim() ? v : undefined })}
      />
      <Check
        label="Title slide in new songs"
        title="Checked by default in the New song window. Imported songs don’t get a title slide."
        value={Boolean(draft.defaultTitleSlide)}
        onChange={(defaultTitleSlide) =>
          setDraft({ ...draft, defaultTitleSlide: defaultTitleSlide || undefined })
        }
      />
      <Field label="Wait before each change" hint="So all screens change together. 0 is fastest.">
        <NumberField
          ariaLabel="Wait before each change"
          value={draft.defaultPreRollMs}
          min={0}
          max={500}
          suffix="ms"
          onChange={(defaultPreRollMs) => setDraft({ ...draft, defaultPreRollMs })}
        />
      </Field>
      <div className="col" style={{ gap: 4 }}>
        <Check
          label="Prepare videos before uploading"
          value={draft.clientVideoTranscode ?? true}
          onChange={(clientVideoTranscode) => setDraft({ ...draft, clientVideoTranscode })}
        />
        <span className="muted small">
          For everyone who uploads. Uploads are faster and the hub has less to do.
        </span>
      </div>
      <SaveBar of="general" dirty={dirty} saving={saving} onSave={() => void save()} onRevert={revert} />
      <BoothDeviceSection />
      <MotionSection />
      <BibleKeysCard />
    </div>
  );
}

export const STANDALONE_BOOTH_NOTICE =
  'Open ordo in Safari (the web app, not the Home Screen app) to use this device as a booth with an external display.';

/** Per-device opt-in for running single-screen Booth mode on iPadOS Safari and other non-Chromium browsers. */
function BoothDeviceSection() {
  const role = currentRole();
  const caps = useCapabilities((s) => s.caps);
  const boothOptIn = useCapabilities((s) => s.boothOptIn);
  const [standaloneWarn, setStandaloneWarn] = useState(false);
  if (role !== 'operate' || !canOptInBooth(caps)) return null;
  const active = boothOptIn && !caps.standalone;
  const toggle = (next: boolean) => {
    if (next && caps.standalone) {
      setStandaloneWarn(true);
      toast(STANDALONE_BOOTH_NOTICE, 'warn', 8000);
      return;
    }
    setBoothOptIn(next);
    if (next) toast('Booth mode is on for this device. Only the primary audience display will open.', 'ok');
    else toast('Booth mode is off for this device.', 'info');
  };
  return (
    <div className="col" style={{ gap: 8, marginTop: 12 }} data-section="booth-device">
      <h2>This device</h2>
      <Check label="Use this device as a booth" value={active} onChange={toggle} />
      <span className="muted small">
        Shows the Live view and opens the primary audience display in a tab you can drag to an external
        screen. Stage monitors and multi-display setups stay on the venue computer. Only applies to this
        device.
      </span>
      {(caps.standalone || standaloneWarn) && (
        <div className="banner amber" data-standalone-booth-notice role="status">
          {STANDALONE_BOOTH_NOTICE}
        </div>
      )}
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
      else toast('Bible keys saved.', 'ok');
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
          placeholder={status.configured[k] ? 'A key is set. Type a new one to replace it.' : 'No key yet'}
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
        The World English Bible (WEB-P) is included and needs nothing. For other translations each service
        gives your church its own key: api.esv.org for the ESV, api.bible for the NIV, NLT and NIrV. The keys
        stay on this hub.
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
          {status.translations.length
            ? `Ready: ${status.translations.map((t) => translationLabel(t.id)).join(', ')}`
            : ''}
        </span>
      </div>
      {status.problem && <div className="banner">{status.problem}</div>}
    </section>
  );
}
