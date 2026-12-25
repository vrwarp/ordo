import { api } from '@ordo/client';
import type { LiveState } from '@ordo/domain';
import { type LiveRes, type LiveSummaryRes, ROUTES } from '@ordo/protocol';
import { create } from 'zustand';
import { useLive } from '../state/live.ts';
import { refreshSession } from '../state/session.ts';
import { currentLayout } from './layout.ts';

/**
 * What the venue is running, as an edit-profile device sees it (design/15 "iPad editing"). Its core joins
 * the hub as an editor, and the hub sends live state only to operators and outputs, so an iPad (signed in
 * with the edit or the operate PIN) polls `GET /live/summary` instead: enough for the "Live now" chip and to
 * lock the live playlist's presentations in the editor before the hub has to refuse a save with 423. An
 * older hub without the summary answers 404: an operate session then falls back to `GET /live`. Never
 * started on the venue PC (the full profile reads the core's live state).
 */
export type VenueLive = {
  /** Absent for someone who may not open Booth: that a service runs and holds their decks is all they learn (design/34 §6). */
  playlistId?: string;
  playlistName: string;
  cueLabel?: string;
  presentationIds: string[];
};

/**
 * Where the summary stands: 'unknown' until the first answer, 'ok' after one, 'failing' after two polls in a
 * row failed (the hub unreachable or the session gone). The compact layout's Live now strip reads it
 * (lib/liveStrip.ts); the iPad's chip reads `live` only.
 */
export type VenueLiveStatus = 'unknown' | 'ok' | 'failing';

/**
 * d/svc 9a (0.16.0 track RB): while the hub is unreachable the poll backs off: after each failed poll the next waits
 * twice as long (16, 32, then 60 s, `VENUE_POLL_MAX_MS`); a success returns to `VENUE_POLL_MS`; a poll asked for
 * (`pollVenueLiveNow`: pageshow, online) or on becoming visible runs at once. The status rule is unchanged ('failing'
 * after `VENUE_FAILS` failures in a row). Off: every `VENUE_POLL_MS` forever (0.15.0). A compile-time constant read as
 * an injected default (`watchVenueLive`'s `backoff`) and tested both ways; a test never edits it.
 */
export const VENUE_POLL_BACKOFF_ON = true;
export const VENUE_POLL_MAX_MS = 60_000;

/**
 * d/svc 9b: the iPad's chip shows the last known plan marked as not current ("last seen 10:05") while the status is
 * 'failing'. Off: no mark (0.15.0). A compile-time constant read as an injected default (`venueChip`).
 */
export const LIVE_STALE_MARK_ON = true;

export const useVenueLive = create<{
  live?: VenueLive;
  seq: number;
  status: VenueLiveStatus;
  /** d/svc 9b: when the last poll was answered (ms, this device's clock); in memory only. */
  okAt?: number;
}>(() => ({
  seq: -1,
  status: 'unknown',
}));

/** The iPad chip's words (Nav.tsx `LiveChip`): the venue's plan, and its stale mark while the hub is not answering. */
export function venueChip(
  s: { live?: VenueLive; status: VenueLiveStatus; okAt?: number },
  staleOn: boolean = LIVE_STALE_MARK_ON,
): { text: string; stale?: string } {
  if (!s.live) return { text: '' };
  const text = `Live now: ${s.live.playlistName}${s.live.cueLabel ? `, ${s.live.cueLabel}` : ''}`;
  if (!staleOn || s.status !== 'failing' || s.okAt === undefined) return { text };
  const d = new Date(s.okAt);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return { text, stale: `last seen ${hhmm}` };
}

/** Polls in a row that must fail before the status reads 'failing'. */
export const VENUE_FAILS = 2;

/** The running watch's poll, for pollVenueLiveNow (undefined while none runs). */
let pollNow: (() => void) | undefined;

/**
 * Poll the summary at once if a watch runs (the compact layout calls it on `pageshow`, a restored page
 * included, and on `online`, design/28 §3.11; the iPad keeps its interval and visibility poll).
 */
export function pollVenueLiveNow(): void {
  pollNow?.();
}

/** The hub's summary as the store keeps it (undefined when idle). */
export function fromSummary(r: LiveSummaryRes): VenueLive | undefined {
  if (r.mode !== 'live') return undefined;
  return {
    ...(r.playlistId ? { playlistId: r.playlistId } : {}),
    playlistName: r.playlistName ?? '',
    cueLabel: r.liveLabel,
    presentationIds: [...r.lockedPresentationIds].sort(),
  };
}

/** The summary of a hub live state (undefined when idle); the fallback for a hub without /live/summary. */
export function summarize(state: LiveState): VenueLive | undefined {
  if (state.mode !== 'live' || !state.resolved) return undefined;
  const pl = state.resolved.playlist;
  const cue = state.live !== undefined ? state.cues?.[state.live] : undefined;
  return {
    playlistId: pl.id,
    playlistName: pl.name,
    cueLabel: cue?.label,
    presentationIds: Object.keys(state.resolved.presentations).sort(),
  };
}

function same(a: VenueLive | undefined, b: VenueLive | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export const VENUE_POLL_MS = 8000;

/** Read the summary, or the full state from a hub that predates it (operate sessions only). */
export async function fetchVenueLive(
  role: 'operate' | 'edit',
  get: <T>(path: string) => Promise<T> = api,
): Promise<{ seq: number; live: VenueLive | undefined }> {
  try {
    const r = await get<LiveSummaryRes>(ROUTES.liveSummary);
    return { seq: r.seq, live: fromSummary(r) };
  } catch (e) {
    if (role !== 'operate' || (e as { status?: number }).status !== 404) throw e;
    const r = await get<LiveRes>(ROUTES.live);
    return { seq: r.seq, live: summarize(r.state) };
  }
}

/** Whether a service runs now, on whatever computer; what this page knows of it when the hub does not say. */
export async function serviceRuns(): Promise<boolean> {
  try {
    return (await api<LiveSummaryRes>(ROUTES.liveSummary)).mode === 'live';
  } catch {
    return useLive.getState().state.mode === 'live' || !!useVenueLive.getState().live;
  }
}

/**
 * Poll the venue's live summary while the page is visible; returns the stop function. On the compact layout a
 * 401 means the hub is there but refused the session (a PIN change, an expiry): `onRefused` asks the hub who
 * this is at once (refreshSession, which brings up the sign-in) instead of counting toward 'failing', so the
 * Live now strip never says "can't reach ordo" for the 10 to 15 s before the socket's refusal (review of P0).
 * The regular layout (the iPad's chip) counts it as before.
 */
export function watchVenueLive(
  role: 'operate' | 'edit',
  intervalMs = VENUE_POLL_MS,
  opts: { onRefused?: () => void; backoff?: boolean } = {},
): () => void {
  const onRefused =
    opts.onRefused ?? (currentLayout() === 'compact' ? () => void refreshSession() : undefined);
  const backoff = opts.backoff ?? VENUE_POLL_BACKOFF_ON;
  let stopped = false;
  let busy = false;
  let fails = 0;
  const poll = async () => {
    if (stopped || busy || (typeof document !== 'undefined' && document.hidden)) return;
    busy = true;
    try {
      const { seq, live } = await fetchVenueLive(role);
      if (stopped) return;
      fails = 0;
      const st = useVenueLive.getState();
      // d/svc 9b: the time of the answer, for the chip's stale mark (not kept with the mark off: 0.15.0's store).
      const at = LIVE_STALE_MARK_ON ? { okAt: Date.now() } : {};
      // The seq counts what the service does. What this person may see of it can change between two cues (a deck they
      // were given, or lost), so an answer with the same seq is compared too.
      if (seq === st.seq && same(live, st.live)) {
        if (st.status !== 'ok') useVenueLive.setState({ status: 'ok', ...at });
        else if (LIVE_STALE_MARK_ON) useVenueLive.setState(at);
        return;
      }
      if (same(live, st.live)) useVenueLive.setState({ seq, status: 'ok', ...at });
      else useVenueLive.setState({ seq, live, status: 'ok', ...at });
    } catch (e) {
      if (stopped) return;
      if (onRefused && (e as { status?: number }).status === 401) {
        onRefused();
        return;
      }
      // Hub unreachable: keep the last known, and say so after the second failure in a row.
      fails++;
      if (fails >= VENUE_FAILS && useVenueLive.getState().status !== 'failing')
        useVenueLive.setState({ status: 'failing' });
    } finally {
      busy = false;
    }
  };
  // 0.15.0: a fixed interval. d/svc 9a: a chained timer, its gap doubled per failure in a row (capped).
  let interval: ReturnType<typeof setInterval> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gap = () => (fails ? Math.min(VENUE_POLL_MAX_MS, intervalMs * 2 ** fails) : intervalMs);
  const run = async () => {
    await poll();
    if (stopped) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void run(), gap());
  };
  const now = () => {
    if (!backoff) return void poll();
    if (busy || stopped) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    void run();
  };
  pollNow = now;
  if (backoff) void run();
  else {
    void poll();
    interval = setInterval(() => void poll(), intervalMs);
  }
  // Back from a suspension: look at once rather than at the next tick.
  const onVisible = () => {
    if (!document.hidden) now();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    stopped = true;
    if (interval !== undefined) clearInterval(interval);
    if (timer !== undefined) clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
    pollNow = undefined;
    useVenueLive.setState({ live: undefined, seq: -1, status: 'unknown', okAt: undefined });
  };
}
