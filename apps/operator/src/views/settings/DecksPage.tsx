import { api } from '@ordo/client';
import { translationLabel } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Check } from '../../components/fields.tsx';
import { NewItemsSection } from './NewItemsSection.tsx';
import { saveSettings, useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** Settings → Decks: what the hub decides for the Decks app. */
export function DecksPage() {
  return (
    <div className="col" style={{ gap: 12, maxWidth: 640 }}>
      <h2>Decks</h2>
      <NewItemsSection />
      <GuestDecksSection />
      <BibleKeysCard />
    </div>
  );
}

/**
 * Guest Decks toggle (`settings.guests.enabled`, off by default): admin-only when accounts are enabled
 * (as in BoothPinSection.tsx).
 */
function GuestDecksSection() {
  const me = useSession((s) => s.me);
  const enabled = useLibrary((s) => s.data.settings.guests?.enabled === true);
  const [pending, setPending] = useState<boolean | undefined>(undefined);
  if (me?.accounts && !me.person?.admin) return null;
  const save = async (next: boolean) => {
    setPending(next);
    try {
      await saveSettings('guests', { enabled: next }, { enabled });
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setPending(undefined);
    }
  };
  return (
    <div className="col" style={{ gap: 8 }} data-section="guests">
      <h3 style={{ margin: 0 }}>Guest Decks</h3>
      <Check
        label="Allow guests to use Decks without signing in"
        value={pending ?? enabled}
        disabled={pending !== undefined}
        onChange={(v) => void save(v)}
      />
      <span className="muted small">
        Visitors on Decks can create, import, and present decks saved only in their browser. They see nothing
        on this hub and cannot upload to it unless you invite them or share a drop-off link.
      </span>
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
