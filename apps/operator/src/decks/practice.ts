import type { Presentation } from '@ordo/domain';
import { create } from 'zustand';
import { confirmDialog } from '../components/Confirm.tsx';
import { type Controller, controller } from '../services/controller.ts';
import { endShow, practiceShow, useShow } from '../services/show.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { pageScope } from '../state/session.ts';
import { toast } from '../state/toasts.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { patchDeck } from './actions.ts';
import { savedDeck } from './download.ts';
import {
  newRun,
  pause,
  type PracticeRun,
  recall,
  remember,
  type Remembered,
  resume,
  summary,
  timed,
  toSlide,
  totalTime,
  untimed,
} from './practiceTimes.ts';
import { hubAway, savedInTime } from './present.ts';
import { practiceHash } from './route.ts';

/**
 * Practice (prd/11 J10): a show without a window for an audience, and its clock. Nothing of it leaves this device. What
 * has been timed so far is in this tab's storage, so a page that is loaded again goes on, paused.
 */
export type PracticeResult = {
  deckId: string;
  ms: Record<string, number>;
  target?: number;
  /** The last whole run before this one. */
  before?: Remembered['last'];
};
export const usePractice = create<{
  run?: PracticeRun;
  result?: PracticeResult;
}>(() => ({}));

const RUN = 'ordo.practice.run';
const MEMORY = 'ordo.practice';
/** An iPad drops a page without a word: at most this much is lost. */
const WRITE_MS = 5000;

function stored<T>(use: () => T): T | undefined {
  try {
    return use();
  } catch {
    return undefined; // private mode, or full
  }
}
const memoryKey = (deckId: string) => `${pageScope()}|${deckId}`;
export const remembered = (deckId: string): Remembered =>
  recall(stored(() => localStorage.getItem(MEMORY)) ?? null, memoryKey(deckId));
const keepInMind = (deckId: string, what: Remembered): void =>
  void stored(() =>
    localStorage.setItem(MEMORY, remember(localStorage.getItem(MEMORY), memoryKey(deckId), what)),
  );

function write(): void {
  const { run } = usePractice.getState();
  stored(() => {
    // Paused as of now: the time until somebody reads it is nobody's.
    if (run) sessionStorage.setItem(RUN, JSON.stringify(pause(run, Date.now())));
    else sessionStorage.removeItem(RUN);
  });
}
function setRun(run: PracticeRun | undefined): void {
  usePractice.setState({ run });
  write();
}
const change = (fn: (r: PracticeRun, now: number) => PracticeRun) => {
  const { run } = usePractice.getState();
  if (run) setRun(fn(run, Date.now()));
};
export const pausePractice = () => change(pause);
export const resumePractice = () => change(resume);

let stop: (() => void) | undefined;
/** Follows the slides, on whatever page of Decks the speaker is, until the show is over. */
function follow(): void {
  stop?.();
  let last = usePractice.getState().run?.slideId;
  const look = () => {
    const { cues, live } = useLive.getState().state;
    const id = live === undefined ? undefined : cues[live]?.slideId;
    if (!id || id === last) return;
    last = id;
    change((r, now) => toSlide(r, id, now));
  };
  const offs = [
    useLive.subscribe(look),
    // Ended from somewhere else: signed out, or a deck is presented.
    useShow.subscribe((s) => {
      if (s.where !== 'practice') over();
    }),
  ];
  const beat = setInterval(write, WRITE_MS);
  window.addEventListener('pagehide', write);
  stop = () => {
    for (const off of offs) off();
    clearInterval(beat);
    window.removeEventListener('pagehide', write);
    stop = undefined;
  };
  look();
}
function over(): void {
  stop?.();
  setRun(undefined);
}

/** Opens the start page: the clock runs when the speaker is ready. */
export function openPractice(id: string): void {
  if (useShow.getState().where !== 'practice') usePractice.setState({ result: undefined });
  location.hash = practiceHash(id);
}

/** The deck as it is now, also with changes that are not on the hub yet. */
async function deckNow(id: string): Promise<Presentation | undefined> {
  const unsaved = useUnsaved.getState().items[`pres:${id}`];
  const saved = !unsaved || (!hubAway() && (await savedInTime(unsaved.save())) === true);
  const draft = saved ? undefined : useUnsaved.getState().items[`pres:${id}`]?.draft?.();
  return draft ?? useLibrary.getState().data.presentations.find((p) => p.id === id);
}

export async function beginPractice(id: string, target: number | undefined): Promise<void> {
  const deck = await deckNow(id);
  const ctl = controller();
  if (!ctl || !deck) return;
  const { last } = remembered(id);
  keepInMind(id, { ...(target ? { target } : {}), ...(last ? { last } : {}) });
  if (!practiceShow(ctl, untimed(deck))) return;
  usePractice.setState({ result: undefined });
  setRun(newRun(id, target));
  follow();
}

/** After `resumeShow`: the page was loaded again in the middle of a practice. */
export function restorePractice(): void {
  const { where, deckId } = useShow.getState();
  if (where !== 'practice' || !deckId || usePractice.getState().run) return;
  const was = stored(() => JSON.parse(sessionStorage.getItem(RUN) ?? 'null') as PracticeRun | null);
  setRun(was?.deckId === deckId ? was : pause(newRun(deckId), Date.now()));
  follow();
}

/** Everything to zero, on the first slide. */
export function startOver(): void {
  const { run } = usePractice.getState();
  const ctl = controller();
  if (!run || !ctl) return;
  const first = useLive.getState().state.cues.find((c) => c.kind === 'slide' && !c.hidden)?.slideId;
  setRun(first ? toSlide(newRun(run.deckId, run.target), first, Date.now()) : newRun(run.deckId, run.target));
  ctl.dispatch({ id: 'firstSlide' });
}

export function endPractice(ctl: Controller): void {
  const { run } = usePractice.getState();
  if (run) {
    const { ms } = pause(run, Date.now());
    const { last } = remembered(run.deckId);
    const deck = useLive.getState().state.resolved?.presentations[run.deckId];
    // A run that left slides out says nothing about the next one.
    const whole = !!deck && summary(ms, deck).missed === 0;
    const total = totalTime(run, Date.now());
    const now = whole ? { ms: total, at: Date.now() } : last;
    keepInMind(run.deckId, {
      ...(run.target ? { target: run.target } : {}),
      ...(now ? { last: now } : {}),
    });
    usePractice.setState({
      result: {
        deckId: run.deckId,
        ms,
        ...(run.target ? { target: run.target } : {}),
        ...(last ? { before: last } : {}),
      },
    });
  }
  endShow(ctl);
  over();
}

/** Each slide moves on after the time it had, once the speaker has read what that means. */
export async function keepTimes(r: PracticeResult): Promise<boolean> {
  const yes = await confirmDialog(
    'Let the slides move on by themselves?',
    'Each slide you showed will move on after the time it took just now, every time this deck is presented from Decks and in loops. For a talk with an audience, you usually want to move on yourself.',
    'Use these times',
  );
  if (!yes) return false;
  const deck = await savedDeck(r.deckId);
  if (!deck || !(await patchDeck(deck, { sections: timed(deck, r.ms) }))) return false;
  toast('The slides now move on by themselves. To undo this, open Version history.', 'ok');
  return true;
}
