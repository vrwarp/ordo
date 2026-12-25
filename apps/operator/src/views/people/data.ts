import { api } from '@ordo/client';
import {
  ACCOUNT_ROUTES as R,
  type InvitationMade,
  type InvitationReq,
  type InvitationRow,
  type PersonPatch,
  type PersonRow,
  type TeamRow,
} from '@ordo/protocol';
import { useEffect } from 'react';
import { create } from 'zustand';
import { refreshSession, useSession } from '../../state/session.ts';
import { toast, whyNot } from '../../state/toasts.ts';

/** What the People and Teams pages show: read when one opens, after every change, and when the window comes back. */
export type PeopleData = {
  people: PersonRow[];
  teams: TeamRow[];
  invitations: InvitationRow[];
};
type State = { data?: PeopleData; error?: string };
export const usePeople = create<State>(() => ({}));

let asked = 0;
export async function loadPeople(): Promise<PeopleData | undefined> {
  const n = ++asked;
  try {
    const [people, teams, invitations] = await Promise.all([
      api<PersonRow[]>(R.people),
      api<TeamRow[]>(R.teams),
      api<InvitationRow[]>(R.invitations),
    ]);
    const data = { people, teams, invitations };
    // A slower answer of an earlier question never replaces a later one's.
    if (n === asked) usePeople.setState({ data, error: undefined });
    return data;
  } catch (e) {
    if (n === asked) usePeople.setState({ error: whyNot(e) });
    return undefined;
  }
}

export function useLoadPeople(): State {
  useEffect(() => {
    void loadPeople();
    const back = () => {
      if (document.visibilityState === 'visible') void loadPeople();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return usePeople();
}

/** Runs a change, says why it failed, and reads the list again. Answers undefined when it failed. */
export async function change<T>(fn: () => Promise<T>, done?: string): Promise<{ ok: T } | undefined> {
  try {
    const ok = await fn();
    if (done) toast(done, 'ok');
    await loadPeople();
    return { ok };
  } catch (e) {
    toast(whyNot(e), 'error', 8000);
    void loadPeople();
    return undefined;
  }
}

export const isMe = (id: string): boolean => useSession.getState().me?.person?.id === id;
/** After a change of one's own access: the page asks who it is now, and shows only what is left. */
export async function patchPerson(id: string, patch: PersonPatch): Promise<PersonRow> {
  const p = await api<PersonRow>(`${R.people}/${encodeURIComponent(id)}`, { method: 'PUT', json: patch });
  if (isMe(id)) void refreshSession();
  return p;
}
export const invite = (req: InvitationReq): Promise<InvitationMade> =>
  api<InvitationMade>(R.invitations, { method: 'POST', json: req });
export const personPath = (id: string, rest = ''): string => `${R.people}/${encodeURIComponent(id)}${rest}`;
export const teamPath = (id: string): string => `${R.teams}/${encodeURIComponent(id)}`;
