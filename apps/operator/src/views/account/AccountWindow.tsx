import '../../i18n/accountStrings.ts';
import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type MePerson, type SessionRow } from '@ordo/protocol';
import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { formatDay, formatDayTime, t } from '../../i18n/index.ts';
import { thisIsPhone } from '../../lib/layout.ts';
import { capOf, refreshSession, thisApp, useSession } from '../../state/session.ts';
import { guardedLogout } from '../../state/signOut.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { APP_NAME, appUrl, opens, otherApp } from '../auth/links.ts';
import '../auth/signin.css';
import './account.css';

export type AccountWindowProps = {
  onClose: () => void;
  /** What signing out ends here (a show), asked about first. */
  leaving?: string;
};

/**
 * The account window of both apps (design/32 §3.3): who is signed in, what they may open in plain words, their teams, and
 * where else they are signed in. Started without the hub it shows the name only: everything else needs the hub.
 */
export function AccountWindow({ onClose, leaving }: AccountWindowProps) {
  const person = useSession((s) => s.me?.person);
  const name = useSession((s) => (s.me?.person ?? s.offlinePerson)?.name ?? '');
  const full = useSession((s) => capOf(s.me) === 'full') && !thisIsPhone();
  const signOut = async () => {
    if (leaving && !(await confirmDialog(t('acc.signOut'), leaving, t('acc.signOut'), true))) return;
    onClose();
    await guardedLogout();
  };
  if (!person)
    return (
      <Dialog title={t('acc.title')} onClose={onClose} width={480}>
        <div className="col" data-account-window="offline">
          <b>{name}</b>
          <span className="muted">{t('acc.offline')}</span>
        </div>
      </Dialog>
    );
  const other = otherApp();
  return (
    <Dialog
      title={t('acc.title')}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="account-out" data-sign-out onClick={() => void signOut()}>
            {t('acc.signOut')}
          </button>
          <button type="button" onClick={onClose}>
            {t('acc.close')}
          </button>
        </>
      }
    >
      <div className="account" data-account-window>
        <OwnName person={person} />
        <section>
          <h4>{t('acc.mayOpen')}</h4>
          <MayOpen person={person} />
          <div className="account-links">
            {opens(person, other) && (
              <a className="btn" href={appUrl(other)}>
                {t('acc.openApp', { app: APP_NAME[other] })}
              </a>
            )}
            {/* That page wants the room of a computer or an iPad (decks/App.tsx). */}
            {person.admin && thisApp() === 'decks' && full && (
              <a className="btn" href="#/people" onClick={onClose}>
                {t('acc.people')}
              </a>
            )}
          </div>
        </section>
        {person.teams.length > 0 && (
          <section>
            <h4>{t('acc.teams')}</h4>
            <p>{person.teams.map((x) => x.name).join(', ')}</p>
          </section>
        )}
        <Devices />
      </div>
    </Dialog>
  );
}

function OwnName({ person }: { person: MePerson }) {
  const mayChange = useSession((s) => capOf(s.me) !== 'view');
  const [edit, setEdit] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const name = edit?.trim();
    if (!name || busy) return;
    if (name === person.name) return setEdit(undefined);
    setBusy(true);
    try {
      await api(ACCOUNT_ROUTES.me, { method: 'PUT', json: { name } });
      await refreshSession();
      setEdit(undefined);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      {edit === undefined ? (
        <div className="account-who">
          <b data-account-name>{person.name}</b>
          {mayChange && (
            <button type="button" className="small" onClick={() => setEdit(person.name)}>
              {t('acc.change')}
            </button>
          )}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="field">
            {t('acc.name')}
            <input
              autoFocus
              maxLength={80}
              value={edit}
              aria-describedby="account-name-hint"
              onChange={(e) => setEdit(e.target.value)}
            />
          </label>
          <div className="account-links">
            <button type="submit" className="primary" disabled={!edit.trim() || busy}>
              {t(busy ? 'acc.saving' : 'acc.save')}
            </button>
            <button type="button" onClick={() => setEdit(undefined)}>
              {t('acc.cancel')}
            </button>
          </div>
          <span id="account-name-hint" className="muted small">
            {t('acc.nameHint')}
          </span>
        </form>
      )}
      <span className="muted account-email">{person.email}</span>
    </section>
  );
}

/** What a person may open, one line each (design/32 §4.1). */
export function MayOpen({ person }: { person: Pick<MePerson, 'decks' | 'booth' | 'admin'> }) {
  const lines: [string, string][] = [];
  if (opens(person, 'decks')) lines.push([APP_NAME.decks, t('acc.gives.decks')]);
  if (person.booth !== 'none') lines.push([APP_NAME.booth, t(`acc.gives.${person.booth}`)]);
  if (person.admin) lines.push([t('acc.admin'), t('acc.gives.admin')]);
  return (
    <ul className="auth-gives">
      {lines.map(([what, gives]) => (
        <li key={what}>
          <b>{what}</b>
          <span className="muted">{gives}</span>
        </li>
      ))}
    </ul>
  );
}

function Devices() {
  const [rows, setRows] = useState<SessionRow[]>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const read = useCallback(async () => {
    setErr(undefined);
    try {
      setRows(await api<SessionRow[]>(ACCOUNT_ROUTES.sessions));
    } catch (e) {
      setErr(errorText(e));
    }
  }, []);
  useEffect(() => void read(), [read]);
  const end = async (path: string, said: string) => {
    setBusy(true);
    try {
      await api(`${ACCOUNT_ROUTES.sessions}${path}`, { method: 'DELETE' });
      toast(said, 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    }
    await read();
    setBusy(false);
  };
  const endOthers = async () => {
    if (await confirmDialog(t('acc.endOthers'), t('acc.endOthersAsk'), t('acc.signOut'), true))
      await end('?others=1', t('acc.endedOthers'));
  };
  return (
    <section>
      <h4>{t('acc.devices')}</h4>
      <p className="muted small">{t('acc.devicesHint')}</p>
      {err && (
        <div className="banner red auth-note" role="alert">
          <span>{err}</span>
          <button type="button" className="small" onClick={() => void read()}>
            {t('acc.tryAgain')}
          </button>
        </div>
      )}
      {!rows && !err && <span className="muted">{t('acc.loadingDevices')}</span>}
      {rows && (
        <DeviceList
          rows={rows}
          busy={busy}
          onEnd={(s) => void end(`/${encodeURIComponent(s.id)}`, t('acc.endedOne', { device: s.device }))}
          onEndOthers={() => void endOthers()}
        />
      )}
    </section>
  );
}

export function DeviceList(p: {
  rows: SessionRow[];
  busy: boolean;
  onEnd: (s: SessionRow) => void;
  onEndOthers: () => void;
}) {
  // This device first, then those used last.
  const rows = [...p.rows].sort(
    (a, b) => Number(!!b.here) - Number(!!a.here) || b.lastSeen.localeCompare(a.lastSeen),
  );
  const others = rows.filter((s) => !s.here).length;
  return (
    <>
      <ul className="account-devices">
        {rows.map((s) => (
          <li key={s.id} data-device={s.id}>
            <span className="account-device">
              <span>{s.device}</span>
              <span className="muted small">
                {s.here
                  ? t('acc.deviceUntil', { app: APP_NAME[s.app], when: until(s.until) })
                  : t('acc.deviceLine', { app: APP_NAME[s.app], when: used(s.lastSeen) })}
              </span>
            </span>
            {s.here ? (
              <span className="tag">{t('acc.here')}</span>
            ) : (
              <button
                type="button"
                className="small"
                disabled={p.busy}
                aria-label={t('acc.endLabel', { device: s.device })}
                onClick={() => p.onEnd(s)}
              >
                {t('acc.end')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {others > 1 && (
        <button type="button" className="account-others" disabled={p.busy} onClick={p.onEndOthers}>
          {t('acc.endOthers')}
        </button>
      )}
    </>
  );
}

const DAY = 86_400_000;
/** A time of this week, else a day. */
const used = (iso: string, now = Date.now()) =>
  now - Date.parse(iso) < 6 * DAY ? formatDayTime(Date.parse(iso)) : formatDay(Date.parse(iso));
const until = (iso: string, now = Date.now()) =>
  Date.parse(iso) - now < DAY ? formatDayTime(Date.parse(iso)) : formatDay(Date.parse(iso));
