import { api, demoWithoutHub } from '@ordo/client';
import { ACCOUNT_ROUTES, type TrashRow } from '@ordo/protocol';
import { create } from 'zustand';
import { dismissToast, toast, whyNot } from '../state/toasts.ts';

/** What was deleted in the last 30 days, as far as this person may restore it (design/35 §5). Booth's app uses it too. */
export const useTrash = create<{ rows?: TrashRow[]; failed?: string }>(() => ({}));

let asked = 0;
export async function loadTrash(): Promise<TrashRow[] | undefined> {
  const mine = ++asked;
  try {
    const rows = await api<TrashRow[]>(ACCOUNT_ROUTES.trash);
    if (mine === asked) useTrash.setState({ rows, failed: undefined }, true);
    return rows;
  } catch (e) {
    if (mine === asked) useTrash.setState({ failed: whyNot(e) });
    return undefined;
  }
}

/** Puts it back where it was. True: it is there. */
export async function restore(id: string, name?: string): Promise<boolean> {
  // Restored from the list: the message that offers the same goes.
  if (said?.entry === id) dismissToast(said.toast);
  try {
    const r = await api<Pick<TrashRow, 'name'>>(`${ACCOUNT_ROUTES.trash}/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    });
    toast(`“${name ?? r.name}” is back.`, 'ok');
    useTrash.setState((s) => ({ rows: s.rows?.filter((x) => x.id !== id) }));
    return true;
  } catch (e) {
    toast(`Could not restore it: ${whyNot(e)}`, 'error', 8000);
    void loadTrash();
    return false;
  }
}

export async function purge(row: TrashRow): Promise<void> {
  try {
    await api(`${ACCOUNT_ROUTES.trash}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
    useTrash.setState((s) => ({ rows: s.rows?.filter((x) => x.id !== row.id) }));
    toast(`“${row.name}” is deleted for good.`, 'ok');
  } catch (e) {
    toast(`Could not delete it: ${whyNot(e)}`, 'error', 8000);
    void loadTrash();
  }
}

/** Said when somebody is about to delete something. */
export const KEPT_30 = 'It stays in the trash for 30 days.';
const SAID_MS = 12_000;
let said: { entry: string; toast: number } | undefined;
/** Said after something was deleted, with the way back. `where`: "Youth", or nothing for one's own. */
export async function saidTrashed(item: string, name: string): Promise<void> {
  if (demoWithoutHub()) return void toast(`“${name}” is deleted.`, 'ok');
  const row = (await loadTrash())?.find((r) => r.item === item);
  const shown = toast(
    `“${name}” is in the trash for 30 days.`,
    'ok',
    SAID_MS,
    row && { label: 'Restore', run: () => void restore(row.id, name) },
  );
  said = row && { entry: row.id, toast: shown };
}

const DAY = 86_400_000;
/** "goes in 12 days", "goes today". */
export function goesIn(until: string, now = Date.now()): string {
  const days = Math.ceil((Date.parse(until) - now) / DAY);
  return days <= 0 ? 'goes today' : `goes in ${days} day${days === 1 ? '' : 's'}`;
}

/** What a row of the trash is: "Folder with 3 decks". */
export function trashedWhat(r: Pick<TrashRow, 'kind' | 'decks'>): string {
  const n = r.decks === 1 ? '1 deck' : `${r.decks} decks`;
  if (r.kind === 'presentation') return 'Deck';
  if (r.kind === 'playlist') return 'Playlist';
  if (r.kind === 'media') return 'Media';
  const what = r.kind === 'team' ? 'Team' : 'Folder';
  return r.decks ? `${what} with ${n}` : `Empty ${what.toLowerCase()}`;
}
