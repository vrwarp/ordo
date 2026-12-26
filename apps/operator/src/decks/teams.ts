import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type TeamPatch, type TeamReq, type TeamRow } from '@ordo/protocol';
import { refreshSession } from '../state/session.ts';

/** Teams in Decks (design/34 §4.3): their people, and who manages them. */

const at = (id: string, rest = '') => `${ACCOUNT_ROUTES.teams}/${encodeURIComponent(id)}${rest}`;
export const readTeam = async (id: string): Promise<TeamRow | undefined> =>
  (await api<TeamRow[]>(ACCOUNT_ROUTES.teams)).find((t) => t.id === id);
export const changeTeam = (id: string, json: TeamPatch): Promise<TeamRow> =>
  api<TeamRow>(at(id), { method: 'PUT', json });
/** `to`: whose what it owns becomes first; else that goes into the trash with the team. */
export const deleteTeam = (id: string, to?: string): Promise<void> =>
  api(at(id, to ? `?to=${encodeURIComponent(to)}` : ''), { method: 'DELETE' });
export const leaveTeam = (id: string): Promise<void> => api(at(id, '/leave'), { method: 'POST' });
/** The new team, once this page knows it: its place in the side list is there then. */
export async function makeTeam(json: TeamReq): Promise<TeamRow> {
  const t = await api<TeamRow>(ACCOUNT_ROUTES.teams, { method: 'POST', json });
  await refreshSession();
  return t;
}
export async function newsRead(id: string): Promise<void> {
  await api(at(id, '/seen'), { method: 'POST' }).catch(() => undefined);
  await refreshSession();
}
