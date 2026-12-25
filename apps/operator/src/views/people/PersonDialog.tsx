import { api } from '@ordo/client';
import type { PersonPatch, PersonRow, SessionRow, TeamRow } from '@ordo/protocol';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { TextField } from '../../components/fields.tsx';
import { toast, whyNot } from '../../state/toasts.ts';
import { APP_NAME } from '../auth/links.ts';
import { change, isMe, patchPerson, personPath } from './data.ts';
import { HandOverDialog } from './handOver.tsx';
import { InviteDialog } from './InviteDialog.tsx';
import { AccessFields, TeamPicks } from './parts.tsx';
import { RemoveDialog } from './RemoveDialog.tsx';
import { filesWords, isOnlyAdmin, ONLY_ADMIN, opensNothing, whenWords } from './words.ts';

const PINNED =
  "Named as an admin in the settings of the church's server (ORDO_ADMIN_EMAILS). Only whoever runs the server can change that.";

/** Everything about one person: what they may open and their teams (Save), and the rest at once. */
export function PersonDialog(props: {
  person: PersonRow;
  people: PersonRow[];
  teams: TeamRow[];
  onClose: () => void;
}) {
  const { person: p, people, teams, onClose } = props;
  const [name, setName] = useState(p.name);
  const [access, setAccess] = useState({ decks: p.decks, booth: p.booth, admin: p.admin });
  const [mine, setMine] = useState<string[]>(p.teams);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<'files' | 'remove' | 'account'>();
  const only = isOnlyAdmin(p, people);
  const suspended = p.state === 'suspended';

  const patch: PersonPatch = {
    ...(name.trim() !== p.name ? { name: name.trim() } : {}),
    ...(access.decks !== p.decks ? { decks: access.decks } : {}),
    ...(access.booth !== p.booth ? { booth: access.booth } : {}),
    ...(access.admin !== p.admin ? { admin: access.admin } : {}),
    ...(mine.length !== p.teams.length || mine.some((t) => !p.teams.includes(t)) ? { teams: mine } : {}),
  };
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
      isMe(p.id) &&
      !(await confirmDialog(
        'You will not be an admin',
        'You cannot open People any more. Another admin can make you an admin again.',
        'Stop being an admin',
        true,
      ))
    )
      return;
    if (await act(() => patchPerson(p.id, patch), 'Saved')) onClose();
  };
  const suspend = async () => {
    const ok = await confirmDialog(
      `Suspend ${p.name}?`,
      [
        `${p.name} is signed out everywhere and cannot sign in.`,
        'Their decks stay, and stay shared as they are. Links they made to a deck end.',
        'You can let them in again at any time.',
        p.pinnedAdmin &&
          "They are named as an admin in the settings of the church's server (ORDO_ADMIN_EMAILS), so their next sign-in lets them in again. Take the address out there first.",
      ]
        .filter(Boolean)
        .join('\n\n'),
      'Suspend',
      true,
    );
    if (ok) await act(() => patchPerson(p.id, { state: 'suspended' }), `${p.name} is suspended`);
  };

  if (next === 'account') return <InviteDialog teams={teams} person={p} onClose={() => setNext(undefined)} />;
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
        <div className="col" style={{ gap: 4 }}>
          <TextField label="Name" value={name} onChange={setName} />
          <span className="muted small">Signs in with {p.email}</span>
        </div>
        <AccessFields
          value={access}
          onChange={setAccess}
          fixedAdmin={p.pinnedAdmin && p.admin ? PINNED : only ? ONLY_ADMIN : undefined}
        />
        {opensNothing(access) && (
          <span className="muted">
            Choose what {p.name} can open. To keep someone out for a time, use Suspend below.
          </span>
        )}
        <TeamPicks teams={teams} value={mine} onChange={setMine} />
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
          <h4>Account</h4>
          <div className="row wrap">
            <button type="button" disabled={busy || suspended} onClick={() => setNext('account')}>
              Add a Google account…
            </button>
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
          <span className="muted small">
            {only
              ? ONLY_ADMIN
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
  // Suspending ends them all: read again when the state changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the state stands for the sessions it ends
  useEffect(() => void load(), [load, person.state]);
  const end = async (id?: string) => {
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
      {rows?.length === 0 && <span className="muted">No device now.</span>}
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
