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
import { confirmDialog } from '../../components/Confirm.tsx';
import { serviceRuns } from '../../lib/venueLive.ts';
import { refreshSession, useSession } from '../../state/session.ts';
import { toast, whyNot } from '../../state/toasts.ts';
import { runsWords } from './words.ts';

/** What the People and Teams pages show: read when one opens, after every change, and while it is looked at. */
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

/** Somebody who was invited comes in, or another admin changes something, while the page is open. */
export const AGAIN_MS = 25_000;
/** Reads the lists now, every while, and when the window comes back; never for a page nobody sees. Returns how to stop. */
export function watchPeople(): () => void {
  let last = Date.now();
  void loadPeople();
  const read = () => {
    // Coming back to the window is told twice.
    if (document.visibilityState !== 'visible' || Date.now() - last < 1000) return;
    last = Date.now();
    void loadPeople();
  };
  const timer = setInterval(read, AGAIN_MS);
  window.addEventListener('focus', read);
  document.addEventListener('visibilitychange', read);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', read);
    document.removeEventListener('visibilitychange', read);
    // An answer still on its way would change what a dialog that opened meanwhile was filled from.
    asked++;
  };
}
/** `editing`: a dialog is being filled in, and what it shows stays as it is. */
export function useLoadPeople(editing = false): State {
  useEffect(() => (editing ? undefined : watchPeople()), [editing]);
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

/** Whether a service runs now that this person may be running. */
export const mayRunNow = async (p: Pick<PersonRow, 'booth' | 'state'>): Promise<boolean> =>
  p.booth === 'run' && p.state === 'active' && (await serviceRuns());
/** Asks first when it may stop a service; `yes`: the button's word. */
export const mayStop = async (
  p: Pick<PersonRow, 'name' | 'booth' | 'state'>,
  yes: string,
): Promise<boolean> =>
  !(await mayRunNow(p)) || confirmDialog('A service is running now', runsWords(p.name), yes, true);

/**
 * What was ticked and unticked in a window since it was `opened`. Only that is sent: the list it was filled from may be an
 * old one by now, and whoever came in or went meanwhile stays as they are. `there`: what can still be ticked, for the hub
 * refuses anyone, and any team, that is gone.
 */
export function ticked(
  opened: readonly string[],
  now: readonly string[],
  there: readonly { id: string }[],
): { on: string[]; off: string[] } {
  const here = (id: string) => there.some((x) => x.id === id);
  return {
    on: now.filter((id) => !opened.includes(id) && here(id)),
    off: opened.filter((id) => !now.includes(id) && here(id)),
  };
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
