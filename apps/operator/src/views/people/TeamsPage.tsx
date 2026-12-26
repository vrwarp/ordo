import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type PersonRow, type TeamPatch, type TeamReq, type TeamRow } from '@ordo/protocol';
import { type FormEvent, useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { TextField } from '../../components/fields.tsx';
import { useSession } from '../../state/session.ts';
import { toast, whyNot } from '../../state/toasts.ts';
import { DeleteTeam } from '../../components/DeleteTeam.tsx';
import { loadPeople, teamPath, ticked, useLoadPeople } from './data.ts';
import { LoadFailed, Picks } from './parts.tsx';
import './people.css';
import { namesWords, peopleWords } from './words.ts';

/** Teams (design/34 §4.3): a name and a list of people, to share decks and folders with; admins only. */
export function TeamsPage() {
  const [open, setOpen] = useState<string>();
  const { data, error } = useLoadPeople(!!open);
  const team = data?.teams.find((t) => t.id === open);
  // Deleted by another admin while it was open: its window has nothing to show, and must not go without a word.
  const gone = !!data && !!open && open !== 'new' && !team;
  useEffect(() => {
    if (!gone) return;
    setOpen(undefined);
    toast('This team was deleted meanwhile. Nothing was saved.', 'warn', 8000);
  }, [gone]);
  return (
    <div className="people-page" data-teams-page>
      <div className="people-head">
        <h2>Teams</h2>
        <button type="button" className="primary" disabled={!data} onClick={() => setOpen('new')}>
          New team
        </button>
      </div>
      <p className="muted">
        A team has decks and folders of its own, and people can share theirs with it in one step. Being in a
        team does not let anyone open Decks or Booth. Anyone with Decks can make a team, and its managers look
        after its people.
      </p>
      {error && <LoadFailed why={error} again={() => void loadPeople()} />}
      {!data && !error && <span className="muted">Loading…</span>}
      {data && <TeamLists teams={data.teams} people={data.people} onOpen={setOpen} />}
      {data && open && (open === 'new' || team) && (
        <TeamDialog
          key={open}
          team={team}
          teams={data.teams}
          people={data.people}
          onClose={() => setOpen(undefined)}
        />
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
                  {t.managers.length ? (
                    <span className="muted small">Managed by {namesWords(t.managers)}</span>
                  ) : (
                    <span className="small" data-no-manager>
                      No manager. Choose one, or admins look after it.
                    </span>
                  )}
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
    ? `${names[0]} can no longer open what ${team} has, unless it is shared with them in another way.`
    : `${namesWords(names)} can no longer open what ${team} has, unless it is shared with them in another way.`;
}

const managersOf = (t: Pick<TeamRow, 'members'> | undefined): string[] =>
  (t?.members ?? []).filter((m) => m.manager).map((m) => m.id);

/** What Save sends: a new name, who was ticked and who was unticked; empty when nothing was changed. */
export function teamPatch(
  was: Pick<TeamRow, 'name' | 'members'> | undefined,
  name: string,
  members: readonly string[],
  people: readonly PersonRow[],
  managers?: readonly string[],
): TeamPatch {
  const { on, off } = ticked(
    (was?.members ?? []).map((m) => m.id),
    members,
    people,
  );
  const had = managersOf(was);
  const role = ticked(
    had,
    // Whoever goes out of the team goes as its manager too.
    managers ?? had,
    people.filter((p) => members.includes(p.id)),
  );
  return {
    ...(name.trim() !== was?.name ? { name: name.trim() } : {}),
    ...(on.length ? { add: on } : {}),
    ...(off.length ? { remove: off } : {}),
    ...(role.on.length ? { promote: role.on } : {}),
    ...(role.off.length ? { demote: role.off } : {}),
  };
}

function TeamDialog(props: { team?: TeamRow; teams: TeamRow[]; people: PersonRow[]; onClose: () => void }) {
  const { team, people, onClose } = props;
  /** As it was opened: a save that failed reads the lists again, and what they bring was not changed here. */
  const [was] = useState(team);
  const [name, setName] = useState(team?.name ?? '');
  const [members, setMembers] = useState<string[]>(() => (team?.members ?? []).map((m) => m.id));
  const [managers, setManagers] = useState<string[]>(() => managersOf(team));
  const me = useSession((s) => s.me?.person?.id);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string>();
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? '';
  const patch = teamPatch(was, name, members, people, managers);
  const left = (patch.remove ?? []).map(nameOf);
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
          : api(ACCOUNT_ROUTES.teams, {
              method: 'POST',
              json: { name: name.trim(), members: patch.add ?? [] } satisfies TeamReq,
            }),
      'Saved',
    );
  };
  if (team && ending) {
    const names = (team.members ?? []).map((m) => m.name);
    return (
      <DeleteTeam
        name={team.name}
        has={undefined}
        places={[
          { id: 'booth', name: 'Booth' },
          ...props.teams.filter((t) => t.id !== team.id).map((t) => ({ id: t.id, name: t.name })),
        ]}
        busy={busy}
        error={error}
        onBack={() => setEnding(false)}
        onDelete={(to) =>
          void send(
            () =>
              api(`${teamPath(team.id)}${to ? `?to=${encodeURIComponent(to.id)}` : ''}`, {
                method: 'DELETE',
              }),
            `${team.name} is deleted`,
          )
        }
      >
        <p className="muted small" style={{ margin: 0 }}>
          {names.length ? leavingWords(names, 'it') : 'Nobody is in it.'} What others shared with it stays
          theirs.
        </p>
      </DeleteTeam>
    );
  }
  return (
    <Dialog
      title={team ? team.name : 'New team'}
      width={560}
      onClose={onClose}
      footer={
        <>
          {team && (
            <button type="button" className="danger" disabled={busy} onClick={() => setEnding(true)}>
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
          items={(team ? people : people.filter((p) => p.id !== me)).map((p) => ({
            id: p.id,
            name: p.name,
            note: p.email,
          }))}
          value={members}
          onChange={setMembers}
          empty="Nobody is here yet."
        />
        {team ? (
          <Picks
            label="Managers"
            find="Find a name"
            items={people.filter((p) => members.includes(p.id)).map((p) => ({ id: p.id, name: p.name }))}
            value={managers.filter((id) => members.includes(id))}
            onChange={setManagers}
            empty="Put people into the team first."
          />
        ) : (
          <p className="muted">You will be in it too, as its first manager.</p>
        )}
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
