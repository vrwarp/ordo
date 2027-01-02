import { api } from '@ordo/client';
import {
  type AssistantRow,
  type AssistantSettings,
  type AssistantSettingsRes,
  ASSISTANT_ROUTES,
} from '@ordo/protocol';
import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Check } from '../../components/fields.tsx';
import { formatDayTime } from '../../i18n/index.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { CopyButton } from '../auth/SignIn.tsx';

/** Settings → Assistants (design/52), for admins: off until turned on, the address to give, and who let which one in. */
export function AssistantsPage() {
  const [now, setNow] = useState<AssistantSettingsRes>();
  const [rows, setRows] = useState<AssistantRow[]>([]);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const read = useCallback(async () => {
    setFailed(undefined);
    try {
      setNow(await api<AssistantSettingsRes>(ASSISTANT_ROUTES.settings));
      setRows(await api<AssistantRow[]>(`${ASSISTANT_ROUTES.list}?all=1`));
    } catch (e) {
      setFailed(errorText(e));
    }
  }, []);
  useEffect(() => void read(), [read]);
  const save = async (patch: Partial<AssistantSettings>) => {
    if (!now) return;
    if (
      patch.enabled === false &&
      rows.length &&
      !(await confirmDialog(
        'Turn assistants off?',
        'Every assistant that people let in is signed out. If you turn this on again, each person has to let theirs in again.',
        'Turn off',
        true,
      ))
    )
      return;
    setBusy(true);
    try {
      const json = { enabled: now.enabled, lyrics: now.lyrics, ...patch };
      setNow(await api<AssistantSettingsRes>(ASSISTANT_ROUTES.settings, { method: 'PUT', json }));
      await read();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const end = async (r: AssistantRow) => {
    setBusy(true);
    try {
      await api(`${ASSISTANT_ROUTES.list}/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
      toast(`${r.name} can no longer read ordo for ${r.person}.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    }
    await read();
    setBusy(false);
  };
  return (
    <div className="col" style={{ gap: 16, maxWidth: 640 }} data-section="assistants">
      <h2>Assistants</h2>
      <span className="muted">
        People can connect an assistant such as Claude to ordo, and ask it to find songs, read plans, and say
        what is not ready for Sunday. It can only read. It cannot change anything or touch a running service.
      </span>
      {failed && (
        <div className="banner red" role="alert">
          <span>{failed}</span>
          <button type="button" className="small" onClick={() => void read()}>
            Try again
          </button>
        </div>
      )}
      {now && (
        <>
          <Check
            label="Let people connect an assistant"
            value={now.enabled}
            disabled={busy}
            onChange={(v) => void save({ enabled: v })}
          />
          <div className="col" style={{ gap: 4 }}>
            <Check
              label="Assistants may read the words and chords of songs"
              value={now.lyrics}
              disabled={busy || !now.enabled}
              onChange={(v) => void save({ lyrics: v })}
            />
            <span className="muted small">
              CCLI’s US terms, as of January 2027, do not say whether a church may do this. Turned off,
              assistants still find songs by a line someone gives them, and see titles, keys, and when a song
              was sung. Verses of the ESV, NIV, NLT, and NIrV are never given: assistants get the WEB-P
              instead.
            </span>
          </div>
        </>
      )}
      {now?.enabled && (
        <section className="card col" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Connect one</h3>
          <span className="small">
            In Claude, open Settings → Connectors, add a custom connector, and paste this address. Claude then
            opens ordo, where you sign in and say yes. Everyone who can open Booth can connect their own.
          </span>
          <div className="row" style={{ gap: 8 }}>
            <code className="grow" style={{ overflowWrap: 'anywhere' }} data-address>
              {now.address}
            </code>
            <CopyButton text={now.address} />
          </div>
          <span className="muted small">
            What an assistant reads goes to the company that makes it, so turn off training on your
            conversations in its privacy settings. ordo must be reachable from the internet.
          </span>
        </section>
      )}
      {now?.enabled && (
        <section className="col" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Connected</h3>
          {!rows.length && <span className="muted">No one has connected an assistant yet.</span>}
          {rows.map((r) => (
            <div key={r.id} className="row" style={{ gap: 8 }} data-assistant={r.id}>
              <span className="grow">
                <b>{r.name}</b> for {r.person}
                <span className="muted small">
                  {' '}
                  {r.lastUsed ? `last used ${formatDayTime(Date.parse(r.lastUsed))}` : 'not used yet'}
                </span>
              </span>
              <button
                type="button"
                className="small"
                disabled={busy}
                aria-label={`Disconnect ${r.name} for ${r.person}`}
                onClick={() => void end(r)}
              >
                Disconnect
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
