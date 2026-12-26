import { api } from '@ordo/client';
import type {
  PersonAccess,
  PersonAccount,
  PersonPatch,
  PersonRow,
  SessionRow,
  TeamRow,
} from '@ordo/protocol';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { TextField } from '../../components/fields.tsx';
import { toast, whyNot } from '../../state/toasts.ts';
import { APP_NAME } from '../auth/links.ts';
import { change, isMe, loadPeople, mayRunNow, mayStop, patchPerson, personPath, ticked } from './data.ts';
import { HandOverDialog } from './handOver.tsx';
import { InviteDialog } from './InviteDialog.tsx';
import { AccessFields, TeamPicks } from './parts.tsx';
import { RemoveDialog } from './RemoveDialog.tsx';
import {
  filesWords,
  isOnlyAdmin,
  ONLY_ADMIN,
  opensNothing,
  removeAccountWords,
  runsWords,
  whenWords,
} from './words.ts';

const PINNED =
  'Listed as an admin in the hub settings (ORDO_ADMIN_EMAILS). Only whoever manages the hub can change that.';

/** What Save sends: what was changed since the window opened, and nothing another admin changed meanwhile. */
export function personPatch(
  was: PersonRow,
  now: { name: string; access: PersonAccess; teams: readonly string[] },
  teams: readonly TeamRow[],
): PersonPatch {
  const { access } = now;
  const { on, off } = ticked(was.teams, now.teams, teams);
  return {
    ...(now.name.trim() !== was.name ? { name: now.name.trim() } : {}),
    ...(access.decks !== was.decks ? { decks: access.decks } : {}),
    ...(access.booth !== was.booth ? { booth: access.booth } : {}),
    ...(access.admin !== was.admin ? { admin: access.admin } : {}),
    ...(on.length ? { joins: on } : {}),
    ...(off.length ? { leaves: off } : {}),
  };
}

/** Everything about one person: what they may open and their teams (Save), and the rest at once. */
export function PersonDialog(props: {
  person: PersonRow;
  people: PersonRow[];
  teams: TeamRow[];
  onClose: () => void;
}) {
  const { person: p, people, teams, onClose } = props;
  /** As it was opened (`personPatch`). */
  const [was] = useState(p);
  const [name, setName] = useState(p.name);
  const [access, setAccess] = useState({ decks: p.decks, booth: p.booth, admin: p.admin });
  const [mine, setMine] = useState<string[]>(p.teams);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<'files' | 'remove' | 'account'>();
  const only = isOnlyAdmin(p, people);
  const me = isMe(p.id);
  const suspended = p.state === 'suspended';

  const patch = personPatch(was, { name, access, teams: mine }, teams);
  const dirty = Object.keys(patch).length > 0;
  /** Someone who may open nothing already can still get a new name or a team. */
  const nothing = opensNothing(access) && (patch.decks ?? patch.booth ?? patch.admin) !== undefined;

  const act = async <T,>(fn: () => Promise<T>, done?: string) => {
    setBusy(true);
    const r = await change(fn, done);
    setBusy(false);
    return r;
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !dirty || !name.trim() || nothing) return;
    if (
      patch.admin === false &&
      me &&
      !(await confirmDialog(
        'You’ll no longer be an admin',
        'You’ll no longer be able to open People. Another admin can make you an admin again.',
        'Stop being an admin',
        true,
      ))
    )
      return;
    // They could not go on with a service of theirs.
    if (patch.booth && was.booth === 'run' && !(await mayStop(p, 'Save'))) return;
    if (await act(() => patchPerson(p.id, patch), 'Saved')) onClose();
  };
  const suspend = async () => {
    const runs = await mayRunNow(p);
    const ok = await confirmDialog(
      `Suspend ${p.name}?`,
      [
        runs && `A service is running now. ${runsWords(p.name)}`,
        `${p.name} will be signed out everywhere and won’t be able to sign in.`,
        'Their decks stay, and stay shared as they are. Links they made to a deck end.',
        'You can let them in again at any time.',
        p.pinnedAdmin &&
          'They’re listed as an admin in the hub settings (ORDO_ADMIN_EMAILS), so their next sign-in will let them in again. Remove the email address there first.',
      ]
        .filter(Boolean)
        .join('\n\n'),
      'Suspend',
      true,
    );
    if (ok) await act(() => patchPerson(p.id, { state: 'suspended' }), `${p.name} is suspended`);
  };

  const removeAccount = async (a: PersonAccount) => {
    const { title, text } = removeAccountWords(p, a, me);
    if (await confirmDialog(title, text, 'Remove', true))
      await act(
        () => api(personPath(p.id, `/accounts/${encodeURIComponent(a.id)}`), { method: 'DELETE' }),
        `${a.email} is removed`,
      );
  };
  /** Whoever scanned a code while it was shown is in the list then. */
  const invited = () => {
    setNext(undefined);
    void loadPeople();
  };

  if (next === 'account') return <InviteDialog teams={teams} person={p} onClose={invited} />;
  if (next === 'remove')
    return (
      <RemoveDialog person={p} people={people} onClose={() => setNext(undefined)} onRemoved={props.onClose} />
    );
  if (next === 'files')
    return <HandOverDialog person={p} people={people} onClose={() => setNext(undefined)} />;
  return (
    <Dialog
      title={p.name}
      width={600}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            {dirty ? 'Cancel' : 'Close'}
          </button>
          <button
            type="submit"
            form="person"
            className="primary"
            disabled={busy || !dirty || !name.trim() || nothing}
          >
            Save
          </button>
        </>
      }
    >
      <form id="person" className="people-form" onSubmit={(e) => void save(e)} data-person={p.id}>
        {suspended && (
          <div className="banner red row wrap">
            <span className="grow">Suspended: {p.name} cannot sign in.</span>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(() => patchPerson(p.id, { state: 'active' }), `${p.name} can sign in again`)
              }
            >
              Let them in again
            </button>
          </div>
        )}
        <TextField label="Name" value={name} onChange={setName} />
        <AccessFields
          value={access}
          onChange={setAccess}
          fixedAdmin={p.pinnedAdmin && p.admin ? PINNED : only ? ONLY_ADMIN : undefined}
        />
        {opensNothing(access) && (
          <span className="muted">
            Choose what {p.name} can open. To block access temporarily, use Suspend below.
          </span>
        )}
        <TeamPicks teams={teams} value={mine} onChange={setMine} />
        <section data-accounts>
          <h4>Google accounts</h4>
          {p.accounts.length ? (
            <ul className="people-list two">
              {p.accounts.map((a, i) => (
                <li key={a.id}>
                  <span className="people-who">
                    {a.email}
                    <span className="muted small">
                      {p.accounts.length > 1 && i === 0 && 'Others see this address. '}
                      {a.lastUsed ? `Last used ${whenWords(a.lastUsed)}` : 'Not used yet'}
                    </span>
                  </span>
                  {p.accounts.length > 1 && (
                    <button
                      type="button"
                      className="small"
                      aria-label={`Remove ${a.email}`}
                      disabled={busy}
                      onClick={() => void removeAccount(a)}
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <span className="muted">{p.email} has not signed in with Google yet.</span>
          )}
          <div>
            <button type="button" disabled={busy || suspended} onClick={() => setNext('account')}>
              Add a Google account…
            </button>
          </div>
        </section>
        <Devices person={p} />
        <section>
          <h4>Files</h4>
          <div className="row wrap">
            <span className="grow">
              {p.files ? `Owner of ${filesWords(p.files)}.` : 'No decks of their own.'}
            </span>
            {p.files > 0 && (
              <button type="button" disabled={busy} onClick={() => setNext('files')}>
                Hand them over…
              </button>
            )}
          </div>
        </section>
        <section>
          <h4>Suspend or remove</h4>
          {!me && (
            <div className="row wrap">
              {!suspended && (
                <button type="button" disabled={busy || only} onClick={() => void suspend()}>
                  Suspend…
                </button>
              )}
              <button
                type="button"
                className="danger"
                disabled={busy || only}
                onClick={() => setNext('remove')}
              >
                Remove…
              </button>
            </div>
          )}
          <span className="muted small">
            {only
              ? ONLY_ADMIN
              : me
                ? 'Another admin can suspend or remove you.'
                : 'Suspend is the quick way to keep someone out: they are signed out at once, and you can let them in again.'}
          </span>
        </section>
      </form>
    </Dialog>
  );
}

/** Where this person is signed in, with End for each. */
function Devices({ person }: { person: PersonRow }) {
  const [rows, setRows] = useState<SessionRow[]>();
  const [error, setError] = useState<string>();
  const path = personPath(person.id, '/sessions');
  const load = useCallback(
    () =>
      api<SessionRow[]>(path).then(
        (r) => {
          setRows(r);
          setError(undefined);
        },
        (e: unknown) => setError(whyNot(e)),
      ),
    [path],
  );
  // Suspending ends them all, and so does taking a Google account away: read again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the state and the accounts stand for the sessions they end
  useEffect(() => void load(), [load, person.state, person.accounts.length]);
  const end = async (id?: string) => {
    if (!(await mayStop(person, 'Sign out'))) return;
    try {
      await api(id ? `${path}/${encodeURIComponent(id)}` : path, { method: 'DELETE' });
    } catch (e) {
      toast(whyNot(e), 'error');
    }
    await load();
  };
  // An admin ends their own from "Your devices", where this one is marked and asked about.
  const others = rows?.filter((r) => !r.here) ?? [];
  return (
    <section data-sessions>
      <h4>Signed in on</h4>
      {error && <span className="muted">{error}</span>}
      {!rows && !error && <span className="muted">Loading…</span>}
      {rows?.length === 0 && <span className="muted">Not signed in on any device.</span>}
      {!!rows?.length && (
        <ul className="people-list two">
          {rows.map((r) => (
            <li key={r.id}>
              <span className="people-who">
                {r.device} · {APP_NAME[r.app]}
                <span className="muted small">
                  {r.here ? 'This device' : `Last used ${whenWords(r.lastSeen)}`}
                </span>
              </span>
              {!r.here && (
                <button type="button" className="small" onClick={() => void end(r.id)}>
                  Sign out
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {others.length > 1 && !rows?.some((r) => r.here) && (
        <div>
          <button type="button" onClick={() => void end()}>
            Sign out everywhere
          </button>
        </div>
      )}
    </section>
  );
}
