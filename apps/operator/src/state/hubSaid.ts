import { DEMO, isLocalTransport } from '@ordo/client';
import { create } from 'zustand';
import { type LiveStore, useLive } from './live.ts';
import { useUnsaved } from './unsaved.ts';

/*
 * What Decks says of its connection (design/31 §4.2): `paused`: no live updates, while the hub answers requests, so decks are
 * saved and what others change comes a little later. `offline`: no hub.
 */
export type HubSaid = 'paused' | 'offline';

/** A hub that restarts is back sooner than this: nothing is said about it. */
export const SAID_AFTER_MS = 3000;

/** One for the page: a page of Decks that opens while the hub is away says so at once. */
const useSaid = create<{ late: boolean }>(() => ({ late: false }));

/** The core runs, and its socket is down; not where the hub refuses the session: the sign-in says that. */
const down = (l: LiveStore): boolean =>
  l.look !== undefined && !l.hubConnected && !l.hubRefused && !DEMO && !isLocalTransport();

let timer: ReturnType<typeof setTimeout> | undefined;
function look(l: LiveStore): void {
  if (!down(l)) {
    clearTimeout(timer);
    timer = undefined;
    if (useSaid.getState().late) useSaid.setState({ late: false });
  } else timer ??= setTimeout(() => useSaid.setState({ late: true }), SAID_AFTER_MS);
}
useLive.subscribe(look);

/** Undefined: nothing to say, or not known yet which of the two it is. */
function say(late: boolean, l: LiveStore): HubSaid | undefined {
  if (!late || !down(l) || l.hubAnswers === undefined) return undefined;
  return l.hubAnswers ? 'paused' : 'offline';
}
export const hubSaid = (): HubSaid | undefined => say(useSaid.getState().late, useLive.getState());
export function useHubSaid(): HubSaid | undefined {
  const late = useSaid((s) => s.late);
  return useLive((l) => say(late, l));
}

/**
 * A save knows before the next question does whether the hub is there: one that went otherwise than the last answer says has the hub
 * asked at once. Returns its end.
 */
export function askWhenSavesDiffer(ask: () => void): () => void {
  return useUnsaved.subscribe((now, was) => {
    const { hubAnswers } = useLive.getState();
    if (hubAnswers === undefined) return;
    for (const [key, it] of Object.entries(was.items)) {
      const left = now.items[key];
      if (it.saving && !left?.saving && !left !== hubAnswers) return ask();
    }
  });
}
