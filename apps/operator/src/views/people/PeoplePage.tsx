import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type InvitationRow, type PersonRow, type TeamRow } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { useSession } from '../../state/session.ts';
import { change, loadPeople, useLoadPeople } from './data.ts';
import { InviteDialog } from './InviteDialog.tsx';
import { LoadFailed } from './parts.tsx';
import './people.css';
import { PersonDialog } from './PersonDialog.tsx';
import {
  addressesOf,
  filesWords,
  found,
  invitationFor,
  opensLabels,
  PRIVATE_LINE,
  peopleWords,
  untilWords,
  whenWords,
} from './words.ts';

/** More people than this: a search field. */
const MANY = 8;

/** Who there is and what they may open (design/34 §4.1); admins only. */
export function PeoplePage() {
  const me = useSession((s) => s.me?.person?.id);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string>();
  const [inviting, setInviting] = useState(false);
  const { data, error } = useLoadPeople(!!open || inviting);
  const person = data?.people.find((p) => p.id === open);
  // Removed meanwhile: else the list would stay as it is, as while a window is open.
  const gone = !!data && !!open && !person;
  useEffect(() => {
    if (gone) setOpen(undefined);
  }, [gone]);
  return (
    <div className="people-page" data-people-page>
      <div className="people-head">
        <h2>People</h2>
        <button type="button" className="primary" disabled={!data} onClick={() => setInviting(true)}>
          Invite someone
        </button>
      </div>
      {error && <LoadFailed why={error} again={() => void loadPeople()} />}
      {!data && !error && <span className="muted">Loading…</span>}
      {data && (
        <PeopleLists
          {...data}
          me={me}
          q={q}
          onSearch={setQ}
          onOpen={setOpen}
          onWithdraw={(i) => void withdraw(i)}
        />
      )}
      <p className="muted small">{PRIVATE_LINE}</p>
      {data && inviting && <InviteDialog teams={data.teams} onClose={() => setInviting(false)} />}
      {data && person && (
        <PersonDialog
          key={person.id}
          person={person}
          people={data.people}
          teams={data.teams}
          onClose={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

async function withdraw(i: InvitationRow): Promise<void> {
  const ok = await confirmDialog(
    'Withdraw the invitation?',
    i.email && !i.person
      ? `${i.email} won’t be able to sign in anymore. You can invite them again.`
      : 'Its link or code stops working. You can make a new one.',
    'Withdraw',
    true,
  );
  if (ok)
    await change(
      () => api(`${ACCOUNT_ROUTES.invitations}/${encodeURIComponent(i.id)}`, { method: 'DELETE' }),
      'Invitation withdrawn',
    );
}

/** The two lists: who was invited and has not come yet, and who is here. */
export function PeopleLists(props: {
  people: PersonRow[];
  teams: TeamRow[];
  invitations: InvitationRow[];
  me?: string;
  q: string;
  onSearch: (q: string) => void;
  onOpen: (id: string) => void;
  onWithdraw: (i: InvitationRow) => void;
}) {
  const { people, invitations, q } = props;
  const teamName = new Map(props.teams.map((t) => [t.id, t.name]));
  const teamsOf = (ids: readonly string[]) => ids.flatMap((id) => teamName.get(id) ?? []);
  // Whoever is suspended comes last.
  const shown = people
    .filter((p) => found(q, p.name, ...addressesOf(p), ...opensLabels(p), ...teamsOf(p.teams), p.state))
    .sort((a, b) => Number(a.state === 'suspended') - Number(b.state === 'suspended'));
  return (
    <>
      {invitations.length > 0 && (
        <>
          <h3>Invited, not here yet</h3>
          <ul className="people-list" data-invitations>
            {invitations.map((i) => (
              <li key={i.id}>
                <span className="people-who">
                  <b>{invitationFor(i)}</b>
                  <span className="muted small">
                    Until {untilWords(i)}
                    {i.by && `, invited by ${i.by}`}
                  </span>
                </span>
                <span className="people-tags">
                  {!i.person && opensLabels(i).map((l) => <Tag key={l} label={l} />)}
                </span>
                <span className="people-tags">
                  {teamsOf(i.teams).map((t) => (
                    <span key={t} className="tag">
                      {t}
                    </span>
                  ))}
                </span>
                <span className="people-act">
                  <button type="button" className="small" onClick={() => props.onWithdraw(i)}>
                    Withdraw
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <h3>{peopleWords(people.length)}</h3>
        </>
      )}
      {people.length > MANY && (
        <input
          type="search"
          className="people-find"
          aria-label="Find a person"
          placeholder="Find a name, email address, or team"
          value={q}
          onChange={(e) => props.onSearch(e.target.value)}
        />
      )}
      {shown.length > 0 && (
        <ul className="people-list" data-people>
          {shown.map((p) => (
            <li
              key={p.id}
              className={p.state === 'suspended' ? 'people-out' : undefined}
              data-person-row={p.id}
            >
              <span className="people-who">
                <b>{p.name}</b>
                {p.id === props.me && ' (you)'}
                <span className="muted small">
                  {p.email}
                  {p.accounts.length > 1 && ` and ${p.accounts.length - 1} more`}
                </span>
              </span>
              <span className="people-tags">
                {p.state === 'suspended' && <span className="tag red">Suspended</span>}
                {opensLabels(p).map((l) => (
                  <Tag key={l} label={l} />
                ))}
                {teamsOf(p.teams).length > 0 && (
                  <span className="muted small">{teamsOf(p.teams).join(', ')}</span>
                )}
              </span>
              <span className="muted small">
                {p.lastSeen ? `Last here ${whenWords(p.lastSeen)}` : 'Has not signed in yet'}
                <br />
                {filesWords(p.files)}
              </span>
              <span className="people-act">
                <button
                  type="button"
                  className="small"
                  aria-label={`Change ${p.name}`}
                  onClick={() => props.onOpen(p.id)}
                >
                  Change
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {!shown.length && people.length > 0 && <span className="muted">Nobody found.</span>}
    </>
  );
}

const Tag = ({ label }: { label: string }) => (
  <span className={label === 'Admin' ? 'tag amber' : 'tag'}>{label}</span>
);
