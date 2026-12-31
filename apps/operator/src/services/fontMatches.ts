/**
 * Asking the hub for font matches (POST and DELETE `ROUTES.fontMatches`) and following what was asked, outside the
 * views: a card left and opened again keeps its progress and its failure, and two cards that name one family agree.
 * The jobs of another device and of a page before a reload are followed too (`adoptMatchJobs`). Only what is running
 * lives here. That a match is in use is read from the library's rows (`fontStand`).
 */
import { ApiFailure, api } from '@ordo/client';
import { standInsFor, visibleFonts } from '@ordo/domain';
import { FONT_MATCH_JOB, type FontMatchesRes, type Job, ROUTES } from '@ordo/protocol';
import { useEffect } from 'react';
import { create } from 'zustand';
import { fontKey, type MatchEntries, type MatchEntry } from '../lib/fontMatches.ts';
import { useHubCaps } from '../lib/hubCaps.ts';
import { loadLibrary, useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { capOf, useSession } from '../state/session.ts';
import { errorText } from '../state/toasts.ts';

export type FontMatchRequests = {
  /** By `fontKey(family)`. */
  entries: MatchEntries;
  /** The families (`fontKey`) of the last 'Use all matches'. */
  batch: readonly string[];
};

export const useFontMatches = create<FontMatchRequests>(() => ({ entries: {}, batch: [] }));

/** How often a running job is asked for, and how long the library's rows may take to follow the hub's answer. */
const POLL_MS = 1000;
const ROWS_MS = 5000;
/** The same for a job that waits for the end of a service, while the service runs. */
const WAITING_POLL_MS = 15_000;

let lastId = 0;
/** The jobs followed in this visit: an old state of one, still in a list, never brings its row back. */
const followed = new Set<string>();
/** The requests the hub has not answered yet: a cancel waits for the answer, or it would find nothing to withdraw. */
const asking = new Map<number, Promise<unknown>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const current = (key: string, id: number) => useFontMatches.getState().entries[key]?.id === id;

function put(key: string, entry: MatchEntry): void {
  useFontMatches.setState((s) => ({ entries: { ...s.entries, [key]: entry } }));
}

/** Change a family's request, unless a later one has taken its place. */
function patch(key: string, id: number, change: Partial<MatchEntry>): void {
  const entry = useFontMatches.getState().entries[key];
  if (entry?.id === id) put(key, { ...entry, ...change });
}

function clear(key: string, id: number): void {
  useFontMatches.setState((s) => {
    if (s.entries[key]?.id !== id) return s;
    const { [key]: _, ...entries } = s.entries;
    return { entries };
  });
}

const drawn = (key: string) => standInsFor(visibleFonts(useLibrary.getState().data.fonts), key).length > 0;

/** Keep the row as it is until the library's rows say `matched`, so it never shows the old offer in between. */
async function settle(key: string, id: number, matched: boolean): Promise<void> {
  for (let waited = 0; drawn(key) !== matched && waited < ROWS_MS; waited += 100) {
    await sleep(100);
    if (!current(key, id)) return;
  }
  // The hub's update was lost on the way (its socket is down): ask for the library again.
  if (drawn(key) !== matched) loadLibrary();
  clear(key, id);
}

const isLive = () => useLive.getState().state.mode === 'live';

/** `adopted`: not asked for here, so a job that is gone from the hub is no failure to report. */
async function follow(key: string, id: number, first: Job, adopted = false): Promise<void> {
  followed.add(first.id);
  let job = first;
  for (let asked = 0; current(key, id); asked++) {
    if (job.state === 'failed') {
      patch(key, id, { phase: 'failed', progress: undefined, error: job.error ?? 'Unknown error.' });
      return;
    }
    if (job.state === 'done') {
      // `removed`: withdrawn before it added anything, here or on another device.
      await settle(key, id, !(job.result as { removed?: boolean } | undefined)?.removed);
      return;
    }
    // Only a download that takes longer than a moment shows a bar.
    const queued = job.state === 'queued';
    patch(key, id, { queued, ...(asked > 1 ? { progress: job.progress } : {}) });
    let slept = 0;
    do {
      await sleep(POLL_MS);
      slept += POLL_MS;
    } while (queued && isLive() && slept < WAITING_POLL_MS && current(key, id));
    try {
      job = await api<Job>(`/jobs/${job.id}`);
    } catch (e) {
      // Gone from the hub: it will never end. Anything else is a hub out of reach for now.
      if (!(e instanceof ApiFailure && e.status === 404)) continue;
      if (adopted) clear(key, id);
      else job = { ...job, state: 'failed', error: 'The hub no longer has the download.' };
    }
  }
}

/**
 * Show the matches the hub is already adding: those asked for before a reload, or on another device. A family this
 * device is busy with keeps its own request. A family the rows still say is matched is followed as well: just after a
 * reload they are this device's copy, which may be older than the job (`fontStand` lets the rows decide meanwhile).
 */
export function adoptMatchJobs(jobs: readonly Job[]): void {
  for (const job of jobs) {
    if (job.kind !== FONT_MATCH_JOB || !job.family || followed.has(job.id)) continue;
    if (job.state !== 'queued' && job.state !== 'running') continue;
    const key = fontKey(job.family);
    const phase = useFontMatches.getState().entries[key]?.phase;
    if (phase === 'adding' || phase === 'cancelling' || phase === 'undoing') continue;
    const id = ++lastId;
    put(key, { id, phase: 'adding', queued: job.state === 'queued' });
    void follow(key, id, job, true);
  }
}

let reading: Promise<void> | undefined;

/** Read the hub's jobs once for every view that opens now. Never rejects: a reconnect asks again. */
export function readMatchJobs(): Promise<void> {
  reading ??= api<Job[]>(ROUTES.jobs)
    .then((jobs) => adoptMatchJobs(jobs))
    .catch(() => undefined)
    .finally(() => {
      reading = undefined;
    });
  return reading;
}

/** For a view with match rows: they show the matches on their way, whoever asked for them and when. */
export function useMatchJobs(may: boolean): void {
  const connected = useLive((s) => s.hubConnected);
  const jobs = useLibrary((s) => s.data.jobs);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again on a reconnect
  useEffect(() => {
    if (may) void readMatchJobs();
  }, [may, connected]);
  useEffect(() => {
    if (may) adoptMatchJobs(Object.values(jobs));
  }, [may, jobs]);
}

/** Use the match of each of `families` (a click). Never rejects: each row says how its family ended. */
export async function addMatches(families: readonly string[]): Promise<void> {
  if (!families.length) return;
  const ids = new Map<string, number>();
  for (const family of families) {
    const id = ++lastId;
    ids.set(fontKey(family), id);
    put(fontKey(family), { id, phase: 'adding' });
  }
  useFontMatches.setState({ batch: families.length > 1 ? [...ids.keys()] : [] });
  try {
    const answer = api<FontMatchesRes>(ROUTES.fontMatches, { method: 'POST', json: { families } });
    const answered = answer.catch(() => undefined);
    for (const id of ids.values()) asking.set(id, answered);
    const res = await answer;
    const answers = new Map(res.map((a) => [fontKey(a.family), a]));
    await Promise.all(
      [...ids].map(async ([key, id]) => {
        const a = answers.get(key);
        if (a?.state === 'ready') await settle(key, id, true);
        else if (a?.state === 'queued' && a.job) await follow(key, id, a.job);
        else patch(key, id, { phase: 'failed', error: 'The hub has no match for it.' });
      }),
    );
  } catch (e) {
    for (const [key, id] of ids) patch(key, id, { phase: 'failed', error: errorText(e) });
  } finally {
    for (const id of ids.values()) asking.delete(id);
  }
}

/**
 * Stop drawing `family` with its match, whole (a click, or after the Fonts page's confirm), or cancel the one on its
 * way. Never rejects.
 */
export async function removeMatch(family: string): Promise<void> {
  const key = fontKey(family);
  const adding = useFontMatches.getState().entries[key];
  // The request keeps its place, still followed: when the hub refuses, the match is on its way as before.
  const cancel = adding?.phase === 'adding' && !drawn(key);
  const id = cancel ? adding.id : ++lastId;
  if (cancel) {
    patch(key, id, { phase: 'cancelling', error: undefined });
    await asking.get(id);
    if (useFontMatches.getState().entries[key]?.phase !== 'cancelling') return;
  } else put(key, { id, phase: 'undoing' });
  try {
    await api(`${ROUTES.fontMatches}/${encodeURIComponent(family)}`, { method: 'DELETE' });
  } catch (e) {
    // 404: another device removed or cancelled it first.
    if (!(e instanceof ApiFailure && e.status === 404)) {
      patch(key, id, { phase: cancel ? 'adding' : 'undo-failed', error: errorText(e) });
      return;
    }
  }
  await settle(key, id, false);
}

/**
 * Whether this screen may add and remove matches: the hub has them, and this session has full access and, for a person,
 * Booth, whose slides they change too.
 */
export function useMayMatch(): boolean {
  const caps = useHubCaps();
  const full = useSession((s) => capOf(s.me) === 'full' && s.me?.person?.booth !== 'none');
  return full && caps?.fontMatches === true;
}
