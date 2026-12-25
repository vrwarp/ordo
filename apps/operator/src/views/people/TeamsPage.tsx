import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type PersonRow, type TeamPatch, type TeamRow } from '@ordo/protocol';
import { type FormEvent, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { TextField } from '../../components/fields.tsx';
import { toast, whyNot } from '../../state/toasts.ts';
import { loadPeople, teamPath, useLoadPeople } from './data.ts';
import { LoadFailed, Picks } from './parts.tsx';
import './people.css';
import { namesWords, peopleWords } from './words.ts';

/** Teams (design/32 §4.3): a name and a list of people, to share decks and folders with; admins only. */
export function TeamsPage() {
  const [open, setOpen] = useState<string>();
  const { data, error } = useLoadPeople(!!open);
  const team = data?.teams.find((t) => t.id === open);
  return (
    <div className="people-page" data-teams-page>
      <div className="people-head">
        <h2>Teams</h2>
        <button type="button" className="primary" disabled={!data} onClick={() => setOpen('new')}>
          New team
        </button>
      </div>
      <p className="muted">
        People can share a deck or a folder with a team in one step. Being in a team does not let anyone open
        Decks or Booth.
      </p>
      {error && <LoadFailed why={error} again={() => void loadPeople()} />}
      {!data && !error && <span className="muted">Loading…</span>}
      {data && <TeamLists teams={data.teams} people={data.people} onOpen={setOpen} />}
      {data && open && (open === 'new' || team) && (
        <TeamDialog key={open} team={team} people={data.people} onClose={() => setOpen(undefined)} />
      )}
    </div>
  );
}

export function TeamLists(props: { teams: TeamRow[]; people: PersonRow[]; onOpen: (id: string) => void }) {
  const { teams, people } = props;
  const inNone = people.filter((p) => p.state === 'active' && !p.teams.length);
  return (
    <>
      {!teams.length && <span className="muted">No teams yet.</span>}
      {teams.length > 0 && (
        <ul className="people-list two" data-teams>
          {teams.map((t) => {
            const members = t.members ?? [];
            return (
              <li key={t.id} data-team={t.id}>
                <span className="people-who">
                  <b>{t.name}</b>
                  <span className="muted small">
                    {members.length
                      ? `${peopleWords(members.length)}: ${namesWords(
                          members.map((m) => m.name),
                          8,
                        )}`
                      : 'Nobody in it yet'}
                  </span>
                </span>
                <span className="people-act">
                  <button
                    type="button"
                    className="small"
                    aria-label={`Change ${t.name}`}
                    onClick={() => props.onOpen(t.id)}
                  >
                    Change
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {teams.length > 0 && inNone.length > 0 && (
        <p className="muted" data-no-team>
          In no team:{' '}
          {namesWords(
            inNone.map((p) => p.name),
            12,
          )}
        </p>
      )}
    </>
  );
}

/** Who loses what when people leave a team, or it is deleted. */
export function leavingWords(names: readonly string[], team: string): string {
  return names.length === 1
    ? `${names[0]} can no longer open what is shared with ${team}, unless it is shared with them in another way.`
    : `${namesWords(names)} can no longer open what is shared with ${team}, unless it is shared with them in another way.`;
}

function TeamDialog(props: { team?: TeamRow; people: PersonRow[]; onClose: () => void }) {
  const { team, people, onClose } = props;
  const was = (team?.members ?? []).map((m) => m.id);
  const [name, setName] = useState(team?.name ?? '');
  const [members, setMembers] = useState<string[]>(was);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? '';
  const left = was.filter((id) => !members.includes(id)).map(nameOf);
  const patch: TeamPatch = {
    ...(name.trim() !== team?.name ? { name: name.trim() } : {}),
    ...(left.length || members.length !== was.length ? { members } : {}),
  };
  const ready = !busy && !!name.trim() && Object.keys(patch).length > 0;
  const send = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      toast(done, 'ok');
      onClose();
    } catch (e) {
      setError(whyNot(e));
    } finally {
      setBusy(false);
      void loadPeople();
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    void send(
      () =>
        team
          ? api(teamPath(team.id), { method: 'PUT', json: patch })
          : api(ACCOUNT_ROUTES.teams, { method: 'POST', json: { name: name.trim(), members } }),
      'Saved',
    );
  };
  const remove = async () => {
    if (!team) return;
    const names = (team.members ?? []).map((m) => m.name);
    const ok = await confirmDialog(
      `Delete the team ${team.name}?`,
      [
        names.length ? leavingWords(names, 'it') : 'Nobody is in it.',
        'The decks and folders stay with their owners.',
      ].join('\n\n'),
      'Delete team',
      true,
    );
    if (ok) await send(() => api(teamPath(team.id), { method: 'DELETE' }), `${team.name} is deleted`);
  };
  return (
    <Dialog
      title={team ? team.name : 'New team'}
      width={560}
      onClose={onClose}
      footer={
        <>
          {team && (
            <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
              Delete team…
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="team" className="primary" disabled={!ready}>
            {team ? 'Save' : 'Make the team'}
          </button>
        </>
      }
    >
      <form id="team" className="people-form" onSubmit={save} data-team-form>
        <TextField label="Name" value={name} placeholder="Youth" onChange={setName} />
        <Picks
          label="People in it"
          find="Find a name or an address"
          items={people.map((p) => ({ id: p.id, name: p.name, note: p.email }))}
          value={members}
          onChange={setMembers}
          empty="Nobody is here yet."
        />
        {team && left.length > 0 && (
          <div className="banner" role="status">
            {leavingWords(left, team.name)}
          </div>
        )}
        {error && (
          <div className="banner red" role="alert">
            {error}
          </div>
        )}
      </form>
    </Dialog>
  );
}
