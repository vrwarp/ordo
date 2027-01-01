import { DEMO, isLocalTransport } from '@ordo/client';
import { newId, type Presentation } from '@ordo/domain';
import { choiceDialog, confirmDialog } from '../components/Confirm.tsx';
import type { MenuItem } from '../components/Menu.tsx';
import { capabilities, isManualWindowBrowser } from '../lib/capabilities.ts';
import { useGuestMode } from './guest/guestMode.ts';
import { chooseTv, presentOnTv, tvOffered } from '../services/castShow.ts';
import { controller } from '../services/controller.ts';
import {
  fillScreen,
  leaveScreen,
  present,
  setStillBackgrounds,
  screenFilled,
  showScreens,
  type ShowWhere,
  useStillBackgrounds,
  venueMoves,
} from '../services/show.ts';
import { showPageHere } from '../services/showPage.ts';
import { useLive } from '../state/live.ts';
import { toast } from '../state/toasts.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { ask } from './dialogs.ts';
import { presentHash } from './route.ts';

export const STANDALONE_DECK_NOTICE =
  'Open ordo in Safari (the web app, not the Home Screen app) to present on an external display.';

/** A deck of Guest Decks is not on the hub, where the TV gets it. */
export const castOffered = (): boolean => tvOffered() && !useGuestMode.getState().active;

/** Present a deck on this screen (design/31 W5), always: another place is chosen each time (`presentItems`). */
export function startPresenting(id: string, slideId?: string): void {
  void begin(id, slideId, 'here', false);
}

/** Present or repeat a deck on a chosen destination. */
export function startPresentingWhere(
  id: string,
  slideId: string | undefined,
  where: ShowWhere,
  repeat = false,
): void {
  void begin(id, slideId, where, repeat);
}

/** The places the slides can go, for the menus beside Present. */
export function presentItems(
  id: string,
  slideId?: string,
  onPair?: (id: string, slideId?: string) => void,
  onPractice?: (id: string) => void,
): MenuItem[] {
  const to =
    (where: ShowWhere, repeat = false) =>
    () =>
      void begin(id, slideId, where, repeat);
  const caps = capabilities();
  const otherWays: MenuItem[] = [
    ...(onPractice ? [{ label: 'Practice', onSelect: () => onPractice(id) }] : []),
    // By itself, over and over, until it is ended: for a screen in the lobby (design/37 §5). For this one show.
    { label: 'Repeat…', onSelect: () => ask({ do: 'repeat', id, slideId }) },
  ];
  if (otherWays[0]) otherWays[0] = { ...otherWays[0], heading: 'Other ways' };
  return [
    { label: 'Present on this screen', onSelect: to('here') },
    { label: 'Present on the other screen', onSelect: to('other') },
    ...(!caps.coarsePointer
      ? [{ label: 'Present in a window for a video call', onSelect: to('window') }]
      : []),
    ...(castOffered() ? [{ label: 'Present on a TV (Google Cast)…', onSelect: to('tv') }] : []),
    ...(onPair
      ? [
          {
            label: 'Present on another computer (code)…',
            onSelect: () => onPair(id, slideId),
          },
        ]
      : []),
    ...otherWays,
  ];
}

/** The places a phone can present to: this screen (full-screen landscape), a TV over Google Cast, or another computer by code. */
export function phonePresentItems(
  id: string,
  slideId?: string,
  onPair?: (id: string, slideId?: string) => void,
): MenuItem[] {
  return [
    {
      label: 'Present on this screen',
      onSelect: () => void begin(id, slideId, 'here', false),
    },
    ...(castOffered()
      ? [
          {
            label: 'Present on a TV (Google Cast)…',
            onSelect: () => void begin(id, slideId, 'tv', false),
          },
        ]
      : []),
    ...(onPair
      ? [
          {
            label: 'Present on another computer (code)…',
            onSelect: () => onPair(id, slideId),
          },
        ]
      : []),
  ];
}

/** For a slow computer, where the venue's generated backgrounds move: a setting of this computer. */
export function stillItem(): MenuItem[] {
  if (!venueMoves()) return [];
  const { on } = useStillBackgrounds.getState();
  return [
    {
      heading: 'This computer',
      label: 'Still backgrounds (for a slow computer)',
      checked: on,
      toggle: true,
      onSelect: () => setStillBackgrounds(!on),
    },
  ];
}

/** Where the hub is silent and not yet known to be gone, a save would wait for minutes. */
const SAVE_MS = 4000;
export const hubAway = (): boolean => {
  const s = useLive.getState();
  // A network that only blocks live updates: the deck is saved and its files come, as ever.
  return !s.hubConnected && !s.hubAnswers && !s.hubRefused && !DEMO && !isLocalTransport();
};
export const savedInTime = (saving: Promise<boolean>): Promise<boolean | 'silent'> =>
  Promise.race([saving, new Promise<'silent'>((r) => setTimeout(() => r('silent'), SAVE_MS))]);

/** Said before anything is on the screen: what this computer does not have. */
async function goesOn(page: boolean, lacks: readonly string[]): Promise<boolean> {
  if (!page) {
    await choiceDialog({
      title: 'This computer can’t show slides without the internet yet',
      text: 'It has not presented before, and ordo can’t be reached now. Next time, choose “Keep on this computer” for the deck while you are connected.',
      choices: [{ value: 'ok', label: 'OK', tone: 'primary', autoFocus: true }],
      cancelValue: 'ok',
    });
    return false;
  }
  const names = lacks.slice(0, 3).map((n) => `“${n}”`);
  const more = lacks.length - names.length;
  return confirmDialog(
    'Not everything is on this computer',
    `ordo can’t be reached, and this deck uses files that were not downloaded: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Where they belong, the slides stay empty.`,
    'Present anyway',
  );
}

/** A TV has its page and the slides from the hub, not from this computer (design/46). */
const notOnTv = () =>
  toast(
    'ordo can’t be reached, and a TV over Google Cast needs it. Present on this screen or a second one.',
    'error',
    10_000,
  );

async function begin(
  id: string,
  slideId: string | undefined,
  where: ShowWhere,
  repeat: boolean,
): Promise<void> {
  const ctl = controller();
  if (!ctl) return;
  const caps = capabilities();
  const manualOther = where === 'other' && isManualWindowBrowser(caps);
  if (manualOther && caps.standalone) {
    toast(STANDALONE_DECK_NOTICE, 'warn', 8000);
    return;
  }
  // At once, while the browser still takes it as the click's.
  if (where === 'here') fillScreen();
  let preopened: { id: string; win: Window } | undefined;
  if (manualOther) {
    // Open synchronously inside the click gesture so Safari's pop-up blocker never blocks after async save waits.
    const showId = `show-${newId()}`;
    const win = window.open('about:blank', `ordo-out-${showId}`);
    if (!win) {
      toast(
        'The browser blocked the window for the slides. Allow pop-ups for this page and try again.',
        'error',
        10_000,
      );
      return;
    }
    preopened = { id: showId, win };
  }
  const closePreopened = () => {
    try {
      preopened?.win.close();
    } catch {
      /* ignore */
    }
  };
  if (where === 'tv') {
    if (hubAway()) {
      notOnTv();
      return;
    }
    try {
      if (!(await chooseTv())) return;
    } catch (e) {
      toast((e as Error).message, 'error', 10_000);
      return;
    }
  }
  // The draft first: the show is made from the saved deck. Both waits end well inside the click's allowance.
  const unsaved = useUnsaved.getState().items[`pres:${id}`];
  // Without the hub it cannot be saved now, and is presented as it is (design/43).
  let draft: Presentation | undefined;
  const saved = !unsaved || (!hubAway() && (await savedInTime(unsaved.save())));
  if (saved === false && !hubAway()) {
    leaveScreen();
    closePreopened();
    return;
  }
  if (saved === 'silent' || hubAway()) {
    if (where === 'tv') {
      notOnTv();
      return;
    }
    draft = useUnsaved.getState().items[`pres:${id}`]?.draft?.();
    const page = await showPageHere();
    const lacks = page ? await ctl.showLacks(id, draft) : [];
    if (!page || lacks.length) {
      const left = where === 'here' && !screenFilled();
      leaveScreen();
      if (left || !(await goesOn(page, lacks))) {
        closePreopened();
        return;
      }
      if (where === 'here') fillScreen();
    }
  }
  // Escape, before the first slide.
  if (where === 'here' && !screenFilled()) return;
  if (where === 'tv') {
    if (presentOnTv(ctl, id, slideId, repeat)) location.hash = presentHash(id);
    return;
  }
  const screens = where === 'other' && !manualOther ? await showScreens() : undefined;
  if (where === 'other' && !manualOther && (screens?.length ?? 0) < 2) {
    toast(
      'No second screen was found. Connect one and allow this page to use it, or present on this screen.',
      'warn',
    );
    return;
  }
  if (!present(ctl, id, slideId, where, screens, repeat, draft, preopened)) {
    closePreopened();
    toast(
      'The browser blocked the window for the slides. Allow pop-ups for this page and try again.',
      'error',
      10_000,
    );
    return;
  }
  if (where !== 'here') location.hash = presentHash(id);
}
