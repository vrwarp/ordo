import { api, ApiFailure } from '@ordo/client';
import type { DiscardRes } from '@ordo/protocol';
import { accessTo, mayManage } from '../lib/access.ts';
import { useShow } from '../services/show.ts';
import { restore } from '../services/trash.ts';
import { removeLocal, useLibrary } from '../state/library.ts';
import { capOf, useSession } from '../state/session.ts';
import { thisEditor } from '../state/slideLocks.ts';
import { toast } from '../state/toasts.ts';
import { useUnsaved } from '../state/unsaved.ts';

/**
 * Decks that were started here and not changed yet (design/50 §4.1). One that is left like that goes to the trash by
 * itself. They are noted in the browser, so that one whose tab was closed goes when Decks is opened again. The hub has the
 * last word: it keeps a deck that was saved, commented on or linked to, and one that is open somewhere else.
 */
const KEY = 'ordo.decks.started';
const MONTH_MS = 30 * 86_400_000;
/** One started in another tab is left alone this long: that tab may not have opened it yet. */
const SETTLED_MS = 60_000;
/** How long a tab that has just left the deck may take to let go of it. */
const LET_GO_MS = 3000;
const SAID_MS = 8000;

type Notes = Record<string, number>;
/** The notes as they were kept; what is not one, or is a month old, is left out. */
export function readNotes(text: string | null, now: number): Notes {
  try {
    const v: unknown = JSON.parse(text ?? '{}');
    if (typeof v !== 'object' || !v) return {};
    return Object.fromEntries(
      Object.entries(v).filter(([, at]) => typeof at === 'number' && now - at < MONTH_MS),
    );
  } catch {
    return {};
  }
}
function notes(): Notes {
  try {
    return readNotes(localStorage.getItem(KEY), Date.now());
  } catch {
    return {};
  }
}
function keep(n: Notes): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(n));
  } catch {
    /* no storage: the deck stays */
  }
}

/** Those started in this page. */
const here = new Set<string>();

/** A deck was just made from a starting point. */
export function noteStarted(id: string): void {
  here.add(id);
  keep({ ...notes(), [id]: Date.now() });
}
/** Somebody did something with it besides looking: it stays, changed or not. */
export function keepStarted(id: string): void {
  const { [id]: had, ...rest } = notes();
  if (had !== undefined) keep(rest);
}

const locks = (): LockManager | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks);
const lockOf = (id: string) => `ordo-started:${id}`;

/** While the deck is open in this tab, no other tab of the browser throws it away. */
export function holdStarted(id: string): () => void {
  let done = () => undefined as void;
  const until = new Promise<void>((r) => (done = r));
  void locks()
    ?.request(lockOf(id), { mode: 'shared' }, () => until)
    .catch(() => undefined);
  return done;
}

const busy = new Set<string>();
/** Throws away what was started and left as it was. `open`: the deck on the page. */
export function dropUntouched(open: string | undefined): void {
  for (const [id, at] of Object.entries(notes())) {
    if (id === open || busy.has(id)) continue;
    // Without locks nobody can say what the other tabs have open.
    if (!here.has(id) && (!locks() || Date.now() - at < SETTLED_MS)) continue;
    busy.add(id);
    void drop(id).finally(() => busy.delete(id));
  }
}

async function drop(id: string): Promise<void> {
  const l = locks();
  if (!l) return dropNow(id);
  await l
    .request(lockOf(id), { signal: AbortSignal.timeout(LET_GO_MS) }, () => dropNow(id))
    .catch(() => undefined);
}

async function dropNow(id: string): Promise<void> {
  const { data } = useLibrary.getState();
  const p = data.presentations.find((x) => x.id === id);
  // Not there: somebody else's who uses this browser too, or not loaded yet. Unsaved: looked at again when it is left again.
  if (!p || notes()[id] === undefined || useUnsaved.getState().items[`pres:${id}`]) return;
  if (p.rev !== 1 || p.archived || useShow.getState().deckId === id) return keepStarted(id);
  if (!mayManage(accessTo(data, 'presentations', id))) return keepStarted(id);
  let r: DiscardRes;
  try {
    r = await api<DiscardRes>(`/presentations/${encodeURIComponent(id)}/discard`, {
      method: 'POST',
      json: { client: thisEditor },
    });
  } catch (e) {
    // The hub is away: another time. An answer is an answer.
    if (e instanceof ApiFailure && (e.status === 403 || e.status === 404)) keepStarted(id);
    return;
  }
  keepStarted(id);
  if (r.kept) return;
  removeLocal('presentations', id);
  // One from another day goes without a word.
  if (!here.delete(id)) return;
  const entry = r.trash;
  const full = capOf(useSession.getState().me) === 'full';
  toast(
    entry
      ? `You changed nothing in “${p.title}”, so it went to the trash.`
      : `You changed nothing in “${p.title}”, so it was not kept.`,
    'ok',
    SAID_MS,
    entry && full ? { label: 'Keep it', run: () => void restore(entry, p.title) } : undefined,
  );
}
