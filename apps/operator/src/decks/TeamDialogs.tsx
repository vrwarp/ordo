import type { TeamMember, TeamRow } from '@ordo/protocol';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Icon } from '../components/Icons.tsx';
import { Menu, type MenuItem } from '../components/Menu.tsx';
import { capOf, useSession } from '../state/session.ts';
import { toast, whyNot } from '../state/toasts.ts';
import { DeleteTeam } from '../views/people/DeleteTeam.tsx';
import { teamIn } from './deckList.ts';
import { openPlace, useHomeLists } from './homeStore.ts';
import { Finder } from './ShareDialog.tsx';
import type { ShareLine, Target } from './shareRules.ts';
import { changeTeam, deleteTeam, leaveTeam, makeTeam, readTeam } from './teams.ts';
import { aboutTeam, joinWords, outWords, teamHas } from './teamWords.ts';

type Who = { id: string; name: string };
/** People who cannot be picked again, as the finder wants them. */
const taken = (people: readonly Who[]): ShareLine[] =>
  people.map((p) => ({
    key: `user:${p.id}`,
    with: { kind: 'user', id: p.id },
    name: p.name,
    own: 'view',
    can: 'view',
  }));

/** Anyone with Decks makes a team, and is its first manager (design/34 §4.3). */
export function NewTeamDialog({ onClose }: { onClose: () => void }) {
  const me = useSession((s) => s.me?.person);
  const [name, setName] = useState('');
  const [people, setPeople] = useState<Who[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const t = await makeTeam({ name: name.trim(), members: people.map((p) => p.id) });
      openPlace(`team:${t.id}`);
      onClose();
    } catch (e) {
      setError(whyNot(e));
      setBusy(false);
    }
  };
  const pick = (t: Target) =>
    t.with.kind === 'user' && setPeople([...people, { id: t.with.id, name: t.name }]);
  return (
    <Dialog
      title="New team"
      width={520}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="new-team" className="primary" disabled={!name.trim() || busy}>
            Make the team
          </button>
        </>
      }
    >
      <form id="new-team" className="col" onSubmit={(e) => void make(e)} data-new-team>
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            autoFocus
            maxLength={80}
            placeholder="Easter play"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
          />
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          Everyone in Decks can see the name of a team, so that they can share with it.
        </p>
        <Finder
          label="Add people by name"
          lines={taken(people)}
          owner={me?.id}
          busy={busy}
          only="people"
          onPick={pick}
        />
        <ul className="share-list" aria-label="People in the team">
          <li>
            <Icon name="user" size={20} />
            <span className="grow share-name">{me?.name} (you)</span>
            <span className="team-role">Manager</span>
          </li>
          {people.map((p) => (
            <li key={p.id}>
              <Icon name="user" size={20} />
              <span className="grow share-name">{p.name}</span>
              <button
                type="button"
                className="gs-round"
                aria-label={`Leave ${p.name} out`}
                onClick={() => setPeople(people.filter((x) => x.id !== p.id))}
              >
                <Icon name="close" size={16} />
              </button>
            </li>
          ))}
        </ul>
        {error && (
          <div className="banner red" role="alert">
            {error}
          </div>
        )}
      </form>
    </Dialog>
  );
}

const ONLY_MANAGER =
  'You are the only manager of this team. Make someone else a manager first, or delete the team.';

/** One team: who is in it, for all of them; its managers and admins change it, each change made at once. */
export function TeamDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useSession((s) => s.me?.person);
  const full = useSession((s) => capOf(s.me) === 'full');
  const lists = useHomeLists();
  const [team, setTeam] = useState<TeamRow>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<Who>();
  const [name, setName] = useState<string>();
  const [ending, setEnding] = useState(false);
  const asked = useRef(0);
  const close = useRef(onClose);
  close.current = onClose;
  const show = (t: TeamRow | undefined) => {
    if (t?.members) return setTeam(t);
    toast('This team is not there for you any more.', 'info');
    close.current();
  };
  const read = async () => {
    const n = ++asked.current;
    try {
      const t = await readTeam(id);
      if (n === asked.current) show(t);
    } catch (e) {
      if (n === asked.current) setFailed(whyNot(e));
    }
  };
  // Read again when the hub said that this person's teams changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `me` is new then
  useEffect(() => {
    void read();
    return () => void asked.current++;
  }, [id, me?.teams]);
  const has = teamHas(lists, id);
  if (!team || !me)
    return (
      <Dialog title="Team" onClose={onClose} width={560}>
        {failed ? <div className="banner red">{failed}</div> : <p className="muted">Asking who is in it…</p>}
      </Dialog>
    );
  const members = team.members ?? [];
  const mine = members.find((m) => m.id === me.id);
  const may = full && (!!mine?.manager || me.admin);
  /** `then`: the team as it is after it; without: it is gone for this person, and the window closes. */
  const run = async (fn: () => Promise<TeamRow | void>, done?: string) => {
    setBusy(true);
    asked.current++;
    try {
      const t = await fn();
      if (done) toast(done, 'ok');
      if (t) setTeam(t);
      else onClose();
      return true;
    } catch (e) {
      toast(whyNot(e), 'error', 8000);
      void read();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const remove = async (m: TeamMember) => {
    if (
      await confirmDialog(
        `Remove ${m.name} from ${team.name}?`,
        outWords(m.name, team.name, has),
        'Remove',
        true,
      )
    )
      await run(() => changeTeam(id, { remove: [m.id] }));
  };
  const leave = async () => {
    // Told before they are asked whether they are sure; the hub has the last word.
    if (mine?.manager && !me.admin && team.managers.length === 1) return toast(ONLY_MANAGER, 'error', 8000);
    if (
      await confirmDialog(
        `Leave ${team.name}?`,
        outWords('You', team.name, has, true),
        'Leave the team',
        true,
      )
    )
      await run(() => leaveTeam(id), `You left ${team.name}.`);
  };
  const own = teamHas(lists, id, true);
  const elsewhere = (lists?.shelves ?? []).flatMap((x) => {
    const t = teamIn(x.place);
    return t && t !== id ? [{ id: t, name: x.name }] : [];
  });
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    const to = name?.trim();
    if (!to || busy) return;
    if (to === team.name || (await run(() => changeTeam(id, { name: to })))) setName(undefined);
  };
  const items = (m: TeamMember): MenuItem[] => [
    ...(m.manager
      ? m.id === me.id || me.admin
        ? [
            {
              label: m.id === me.id ? 'Step down as manager' : 'No longer a manager',
              onSelect: () => void run(() => changeTeam(id, { demote: [m.id] })),
            },
          ]
        : []
      : [
          {
            label: 'Make a manager',
            onSelect: () =>
              void run(() => changeTeam(id, { promote: [m.id] }), `${m.name} manages ${team.name} now.`),
          },
        ]),
    ...(m.id !== me.id && (!m.manager || me.admin)
      ? [{ label: 'Remove from the team…', danger: true, onSelect: () => void remove(m) }]
      : []),
  ];
  if (ending)
    return (
      <DeleteTeam
        name={team.name}
        has={own ?? ''}
        places={elsewhere}
        busy={busy}
        onBack={() => setEnding(false)}
        onDelete={(to) =>
          void run(
            () => deleteTeam(id, own ? to?.id : undefined),
            `${team.name} is deleted.${own && to ? ` Its decks are in ${to.name} now.` : ''}`,
          )
        }
      >
        <p className="muted small" style={{ margin: 0 }}>
          {members.length > 1
            ? `${members.length} people are in it. What others shared with it stays theirs, and is not shared with these people any more.`
            : 'Nobody else is in it.'}
        </p>
      </DeleteTeam>
    );
  return (
    <Dialog
      title={team.name}
      onClose={onClose}
      width={560}
      footer={
        <>
          {may && (
            <button type="button" disabled={busy} onClick={() => setEnding(true)}>
              Delete the team…
            </button>
          )}
          {mine && (
            <button type="button" disabled={busy} onClick={() => void leave()}>
              Leave the team…
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="share" data-team-window>
        {name === undefined ? (
          <p className="muted" style={{ margin: 0 }}>
            {aboutTeam(team)}. {has ? `It has ${has}.` : 'It has no decks yet.'}{' '}
            {may && (
              <button type="button" className="share-link" onClick={() => setName(team.name)}>
                Rename
              </button>
            )}
          </p>
        ) : (
          <form className="row" onSubmit={(e) => void rename(e)}>
            <input
              className="grow"
              autoFocus
              aria-label="Name of the team"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="primary" disabled={busy || !name.trim()}>
              Save
            </button>
            <button type="button" onClick={() => setName(undefined)}>
              Cancel
            </button>
          </form>
        )}
        {may &&
          (adding ? (
            <div className="banner team-adding" data-team-adding>
              <span className="grow">{joinWords(adding.name, team.name, has)}</span>
              <button type="button" disabled={busy} onClick={() => setAdding(undefined)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                autoFocus
                disabled={busy}
                onClick={() =>
                  void run(() => changeTeam(id, { add: [adding.id] })).then(() => setAdding(undefined))
                }
              >
                Add {adding.name}
              </button>
            </div>
          ) : (
            <Finder
              label="Add people by name"
              lines={taken(members)}
              busy={busy}
              only="people"
              onPick={(t) => t.with.kind === 'user' && setAdding({ id: t.with.id, name: t.name })}
            />
          ))}
        <ul className="share-list" aria-label={`People in ${team.name}`} aria-busy={busy}>
          {members.map((m) => {
            const can = may ? items(m) : [];
            return (
              <li key={m.id} data-member={m.name}>
                <Icon name="user" size={20} />
                <span className="grow share-name" title={m.name}>
                  {m.name}
                  {m.id === me.id && ' (you)'}
                </span>
                {m.manager && <span className="team-role">Manager</span>}
                {can.length > 0 && (
                  <Menu label={`${m.name}: more`} icon="moreHorizontal" align="right" items={can} />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}
