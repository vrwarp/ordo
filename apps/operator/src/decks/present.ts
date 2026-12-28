import type { MenuItem } from '../components/Menu.tsx';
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
import { toast } from '../state/toasts.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { presentHash } from './route.ts';

/** Present a deck on this screen (design/31 W5), always: another place is chosen each time (`presentItems`). */
export function startPresenting(id: string, slideId?: string): void {
  void begin(id, slideId, 'here', false);
}

/** The places the slides can go, for the menus beside Present. */
export function presentItems(id: string, slideId?: string, onPair?: (id: string) => void): MenuItem[] {
  const to =
    (where: ShowWhere, repeat = false) =>
    () =>
      void begin(id, slideId, where, repeat);
  return [
    { label: 'Present on this screen', onSelect: to('here') },
    { label: 'Present on the other screen', onSelect: to('other') },
    { label: 'Present in a window for a video call', onSelect: to('window') },
    ...(onPair ? [{ label: 'Present on another computer (code)…', onSelect: () => onPair(id) }] : []),
    // By itself, over and over, until it is ended: for a screen in the lobby (design/37 §5). For this one show.
    { label: 'Repeat on this screen', onSelect: to('here', true) },
    { label: 'Repeat on the other screen', onSelect: to('other', true) },
    { label: 'Repeat in a window', onSelect: to('window', true) },
  ];
}

/** For a slow computer, where the venue's generated backgrounds move: a setting of this computer. */
export function stillItem(): MenuItem[] {
  if (!venueMoves()) return [];
  const { on } = useStillBackgrounds.getState();
  return [
    {
      label: 'Still backgrounds (for a slow computer)',
      checked: on,
      toggle: true,
      onSelect: () => setStillBackgrounds(!on),
    },
  ];
}

async function begin(
  id: string,
  slideId: string | undefined,
  where: ShowWhere,
  repeat: boolean,
): Promise<void> {
  const ctl = controller();
  if (!ctl) return;
  // At once, while the browser still takes it as the click's.
  if (where === 'here') fillScreen();
  // The draft first: the show is made from the saved deck. Both waits end well inside the click's allowance.
  const draft = useUnsaved.getState().items[`pres:${id}`];
  if (draft && !(await draft.save())) {
    leaveScreen();
    return;
  }
  // Escape, before the first slide.
  if (where === 'here' && !screenFilled()) return;
  const screens = where === 'other' ? await showScreens() : undefined;
  if (where === 'other' && (screens?.length ?? 0) < 2) {
    toast(
      'No second screen was found. Connect one and allow this page to use it, or present on this screen.',
      'warn',
    );
    return;
  }
  if (!present(ctl, id, slideId, where, screens, repeat)) {
    toast(
      'The browser blocked the window for the slides. Allow pop-ups for this page and try again.',
      'error',
      10_000,
    );
    return;
  }
  if (where !== 'here') location.hash = presentHash(id);
}
