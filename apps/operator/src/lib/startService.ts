import { rehearseNext } from '../services/band.ts';
import { decksOf, mapDecks, type Room, sharingWith } from '@ordo/domain';
import type { RoomLive } from '@ordo/protocol';
import { demoWithoutHub } from '@ordo/client';
import { type ChoiceOption, choiceDialog, confirmDialog } from '../components/Confirm.tsx';
import { controller } from '../services/controller.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { loadOwnDecks, shareWithBooth } from '../state/ownDecks.ts';
import {
  askPlaylistCheck,
  askPlaylistDrafts,
  missingDeck,
  usePlaylistChecks,
  usePlaylistDrafts,
} from '../state/playlistCheck.ts';
import {
  flushPlaylist,
  refusedItems,
  updatePlaylistDraft,
  usePlaylistOutbox,
} from '../state/playlistOutbox.ts';
import { useSession } from '../state/session.ts';
import { useUi } from '../state/ui.ts';
import { type UnsavedItem, useUnsaved } from '../state/unsaved.ts';
import { endIn, liveIn, rooms, thisRoom } from '../state/room.ts';
import { errorText, toast } from '../state/toasts.ts';
import { defaultTheme } from './defaultTheme.ts';
import { waitingLines } from './waitingDrafts.ts';
import { tellLeftOut } from './whoseService.ts';
import { goLiveWithout, type LeftOutItem, leftOutItems, leftOutLine } from './leftOut.ts';

/** Collect dirty drafts that directly affect going live with `playlistId`. */
export function serviceRelevantUnsaved(playlistId: string): UnsavedItem[] {
  const items = useUnsaved.getState().items;
  const lib = useLibrary.getState().data;
  const playlist = lib.playlists.find((p) => p.id === playlistId);
  const relevant: UnsavedItem[] = [];
  const seen = new Set<string>();
  const add = (it: UnsavedItem | undefined) => {
    if (it && !it.debouncePending && !seen.has(it.key)) {
      seen.add(it.key);
      relevant.push(it);
    }
  };

  add(items[`playlist:${playlistId}`]);

  if (playlist) {
    const defaultThemeId = defaultTheme(lib.themes, lib.settings.general).id;
    let hasTitleSlide = false;
    for (const item of playlist.items.flatMap(decksOf)) {
      const p = lib.presentations.find((x) => x.id === item.presentationId);
      // A deck taken out of Booth is left out of the service, and its title is no longer Booth's to show.
      if (p || !lib.access) add(items[`pres:${item.presentationId}`]);
      if (p?.kind === 'song' && p.meta.titleSlide) hasTitleSlide = true;
      const themeId = p?.themeId ?? (p?.kind === 'song' ? defaultThemeId : undefined);
      if (themeId) add(items[`theme:${themeId}`]);
    }
    if (hasTitleSlide) add(items['settings:general']);
  }

  add(items['settings:outputs']);
  add(items['settings:looks']);
  add(items['settings:audio']);
  return relevant;
}

/** How long Go live waits to hear why decks are missing; without an answer it says what the page knows itself. */
const WHY_WAIT_MS = 1500;

type Answer = 'cancel' | 'share' | 'go';

/** Cancel, share what is one's own (when something is), or go on. Going on is always offered, and is what Enter does. */
const answers = (yours: boolean, share: string, go: string): ChoiceOption<Answer>[] => [
  { value: 'cancel', label: 'Cancel' },
  ...(yours ? [{ value: 'share' as const, label: share }] : []),
  { value: 'go', label: go, tone: 'primary', autoFocus: true },
];

const shareAll = async (items: readonly LeftOutItem[]): Promise<boolean> => {
  for (const deck of new Set(items.map((l) => l.deck))) if (!(await shareWithBooth(deck))) return false;
  return true;
};

/**
 * The hub refused the last change of the playlist, because of decks that are not shared with Booth (design/34 §4.4), so
 * what is saved is not what is on the page. False: cancelled, or still not saved.
 */
async function settleRefused(playlistId: string): Promise<boolean> {
  const stored = useLibrary.getState().data.playlists.find((p) => p.id === playlistId);
  const items = refusedItems(usePlaylistOutbox.getState().entries[playlistId]);
  if (!stored || !items.length) return true;
  const own = new Set((await soon(loadOwnDecks(), []))?.map((d) => d.id));
  const yours = items.every((l) => own.has(l.deck));
  const one = items.length === 1;
  const choice = await choiceDialog<Answer>({
    title: 'The playlist is not saved',
    text: `${one ? 'This item is' : 'These items are'} not shared with Booth, so the playlist could not be saved with ${
      one ? 'it' : 'them'
    }:\n${items.map((l) => `• ${leftOutLine(l)}`).join('\n')}`,
    cancelValue: 'cancel',
    choices: answers(
      yours,
      'Share with Booth and go live',
      one ? 'Take it out and go live' : 'Take them out and go live',
    ),
  });
  if (choice === 'cancel') return false;
  if (choice === 'share') {
    if (!(await shareAll(items))) return false;
  } else {
    const out = new Set(items.map((l) => l.itemId));
    updatePlaylistDraft(stored, (p) => ({
      ...p,
      items: p.items.flatMap((it) => mapDecks(it, (d) => (out.has(d.id) ? undefined : d)) ?? []),
    }));
  }
  return flushPlaylist(playlistId);
}

/** The answer if it comes in time, else `instead`. */
const soon = <T>(answer: Promise<T>, instead: T): Promise<T> =>
  Promise.race([answer, new Promise<T>((done) => setTimeout(() => done(instead), WHY_WAIT_MS))]);

/**
 * Items whose deck Booth does not have are left out of the service: say which, by their place, and let it go on (§4.4).
 * Nothing is asked on a hub without accounts, which refuses such a playlist as before. False: cancelled.
 */
async function agreeToLeaveOut(playlistId: string): Promise<boolean> {
  const left = () => {
    const lib = useLibrary.getState().data;
    const playlist = lib.playlists.find((p) => p.id === playlistId);
    if (!lib.access || !playlist) return [];
    const entry = usePlaylistChecks.getState()[playlistId];
    return leftOutItems(playlist, lib.presentations, (deck) => missingDeck(deck, entry)).filter(
      (l) => !l.skipped,
    );
  };
  if (!left().length) return true;
  await soon(askPlaylistCheck(playlistId), undefined);
  const items = left();
  if (!items.length) return true;
  const mine = items.filter((l) => l.missing.yours);
  const { title, text } = goLiveWithout(items);
  const choice = await choiceDialog<Answer>({
    title,
    text,
    cancelValue: 'cancel',
    choices: answers(
      mine.length > 0,
      mine.length === items.length ? 'Share with Booth and go live' : 'Share yours with Booth and go live',
      items.length === 1 ? 'Go live without it' : 'Go live without them',
    ),
  });
  return choice !== 'cancel' && (choice !== 'share' || shareAll(mine));
}

/**
 * Someone's changes to a deck are still waiting (design/28 §17.4): the service shows the deck without them, and they
 * cannot go in before it ends. Said, and never in the way. False: cancelled.
 */
async function agreeToWaiting(playlistId: string, asked: Promise<void>): Promise<boolean> {
  await asked;
  const lib = useLibrary.getState().data;
  const playlist = lib.playlists.find((p) => p.id === playlistId);
  const lines = playlist
    ? waitingLines(playlist, lib.presentations, usePlaylistDrafts.getState()[playlistId])
    : [];
  if (!lines.length) return true;
  return confirmDialog(
    'Go live without these changes?',
    `Someone has changed a deck and not put the changes in yet:\n${lines.map((l) => `• ${l}`).join('\n')}\n\nThe service shows the deck as it is now. The changes can go in after the service.`,
    'Go live',
  );
}

/**
 * A room with the same screens, speakers or lights still has a service (design/39 §4): said, with the way to end it. It
 * refuses nothing. False: cancelled.
 */
async function agreeToShare(): Promise<boolean> {
  const here = thisRoom();
  if (!here) return true;
  for (const r of sharingWith(rooms(), here.id)) {
    const l = liveIn(r.id);
    if (!l) continue;
    const { title, text, end } = stillLive(here.name, r.name, l);
    const choice = await choiceDialog<'cancel' | 'leave' | 'end'>({
      title,
      text,
      cancelValue: 'cancel',
      choices: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'leave', label: end ? 'Leave it running' : 'Go live anyway', autoFocus: !end },
        ...(end
          ? [{ value: 'end' as const, label: `End ${r.name}`, tone: 'primary' as const, autoFocus: true }]
          : []),
      ],
    });
    if (choice === 'cancel') return false;
    if (choice !== 'end') continue;
    try {
      const ended = await endIn(r.id);
      if (ended) void tellLeftOut(ended);
    } catch (e) {
      toast(`${r.name} could not be ended: ${errorText(e)}`, 'error');
      return false;
    }
  }
  return true;
}

/** What is asked when a room with shared equipment is still live. */
export function stillLive(
  here: string,
  name: string,
  l: Pick<RoomLive, 'name' | 'alone'>,
): { title: string; text: string; end: boolean } {
  const what = l.name ? ` with “${l.name}”` : '';
  return {
    title: `${name} is still live`,
    text: `${name} is live${what}, and it uses the same equipment as ${here}. Left running, it can go on playing sound and sending light cues.${
      l.alone ? `\n\nIt runs on its own computer: end it there.` : ''
    }`,
    end: !l.alone,
  };
}

/** How long Go live waits for a page that was just opened to reach the hub. */
const CONNECT_WAIT_MS = 5000;
/**
 * How long after a connection was lost Go live still waits for it. The first try to connect again is half a second after
 * the loss, so most losses are over within this time.
 */
const RECONNECT_WAIT_MS = 2000;

/**
 * A page that was just opened has no connection yet, which does not say that the hub is away: Go live waits for it, and
 * does not ask about going live without the hub. A connection lost a moment ago is waited for as well: it is usually
 * back before the question could be read. Nothing is waited for once it is known, by a connection that stays away or by
 * the sign-in, that the hub is not there.
 */
async function connection(): Promise<void> {
  const { everConnected, hubLostAt } = useLive.getState();
  const wait = !everConnected
    ? CONNECT_WAIT_MS
    : hubLostAt === undefined
      ? 0
      : Math.min(RECONNECT_WAIT_MS, hubLostAt + RECONNECT_WAIT_MS - Date.now());
  const connecting = () => {
    const { hubConnected, hubRefused } = useLive.getState();
    const { status } = useSession.getState();
    return !hubConnected && !hubRefused && status !== 'offline' && status !== 'error';
  };
  if (demoWithoutHub() || wait <= 0 || !connecting()) return;
  toast('Connecting to the hub…', 'info', wait);
  await new Promise<void>((done) => {
    const over = () => {
      clearTimeout(t);
      off();
      done();
    };
    const off = useLive.subscribe(() => {
      if (!connecting()) over();
    });
    const t = setTimeout(over, wait);
  });
}

/**
 * Every Go live button goes through here. Flushes any pending save for `playlistId` and prompts if
 * presentations/themes in `playlistId` or Screens/Looks/Audio settings have unsaved edits (going live uses
 * the hub's saved versions). Resolves `true` when service launch
 * proceeded, `false` when cancelled or a save failed. `by`: who runs the service, where the church has rooms (design/39 §4);
 * by default what is usual in this one. `rehearse`: with the band, and the audience sees nothing (prd/16 REH-1).
 */
export async function startService(
  playlistId: string,
  by?: Room['usual'],
  rehearse = false,
): Promise<boolean> {
  // Live shows this playlist from the press on: the one picked there before would still offer its own Go live.
  const before = useUi.getState().selectedPlaylistId;
  useUi.setState({ selectedPlaylistId: playlistId });
  useLive.setState({ goingLive: playlistId });
  let started = false;
  try {
    started = await askAndStart(playlistId, by, rehearse);
  } finally {
    if (!started) {
      if (useLive.getState().goingLive === playlistId) useLive.setState({ goingLive: undefined });
      if (useUi.getState().selectedPlaylistId === playlistId) useUi.setState({ selectedPlaylistId: before });
    }
  }
  return started;
}

async function askAndStart(playlistId: string, by: Room['usual'] | undefined, rehearse: boolean) {
  rehearseNext(rehearse ? playlistId : undefined);
  await flushPlaylist(playlistId);
  if (!(await settleRefused(playlistId))) return false;
  const relevant = serviceRelevantUnsaved(playlistId);
  if (relevant.length > 0) {
    const choice = await choiceDialog<'save' | 'discard' | 'cancel'>({
      title: 'Unsaved changes',
      text: `These items affect this service and have unsaved changes:\n${relevant.map((it) => `• ${it.label}`).join('\n')}`,
      cancelValue: 'cancel',
      choices: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'discard', label: 'Discard and go live', tone: 'danger' },
        { value: 'save', label: 'Save and go live', tone: 'primary', autoFocus: true },
      ],
    });
    if (choice === 'cancel') return false;
    if (choice === 'save') {
      for (const it of relevant) {
        if (!(await it.save())) return false;
      }
    } else {
      for (const it of relevant) {
        await it.discard();
      }
    }
  }

  await connection();
  const asksHub = useLive.getState().hubConnected && !demoWithoutHub();
  // Asked while the question before it is answered: a silent hub holds Go live up once, not twice.
  const drafts = asksHub ? soon(askPlaylistDrafts(playlistId), undefined) : undefined;
  // Without the hub the question is part of the one about going live from this PC (LocalGoLiveDialog).
  if ((demoWithoutHub() || asksHub) && !(await agreeToLeaveOut(playlistId))) return false;
  if (drafts && !(await agreeToWaiting(playlistId, drafts))) return false;

  if (!(await agreeToShare())) return false;

  // It may have gone while the questions were asked.
  if (asksHub) await connection();
  const s = useLive.getState();
  // The GitHub Pages demo without its VM hub: every service runs in the browser, without asking.
  if (demoWithoutHub()) {
    controller()?.goLiveLocal(playlistId);
    return true;
  }
  const alone = (by ?? thisRoom()?.usual) === 'computer';
  if (s.hubConnected && !alone) {
    controller()?.goLive(playlistId);
    return true;
  }
  useLive.setState({ localGoLive: playlistId, localAlone: alone, goingLive: undefined });
  controller()?.offlineCheck(playlistId);
  return true;
}
