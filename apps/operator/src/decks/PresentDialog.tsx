import { create } from 'zustand';
import { Dialog } from '../components/Dialog.tsx';
import { controller } from '../services/controller.ts';
import {
  hasOtherScreen,
  present,
  setStillBackgrounds,
  showScreens,
  type ShowWhere,
  stillBackgrounds,
  useShow,
  venueMoves,
} from '../services/show.ts';
import { toast } from '../state/toasts.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { presentHash } from './route.ts';

const KEY = 'decks.where';

type Ask = { id: string; slideId?: string };
const useAsk = create<{ ask?: Ask }>(() => ({}));

function remembered(): ShowWhere | undefined {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'other' || v === 'here' || v === 'window' ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Present a deck (design/31 W5). The first time, and with `ask`, where the slides go is asked; after that a press
 * presents the same way at once. "The other screen" without one asks again.
 */
export function startPresenting(id: string, slideId?: string, opts: { ask?: boolean } = {}): void {
  const w = remembered();
  if (!opts.ask && w && (w !== 'other' || hasOtherScreen())) void begin(id, slideId, w);
  else useAsk.setState({ ask: { id, slideId } });
}

async function begin(id: string, slideId: string | undefined, where: ShowWhere): Promise<void> {
  const ctl = controller();
  if (!ctl) return;
  // The draft first: the show is made from the saved deck. Both waits end well inside the click's allowance.
  const draft = useUnsaved.getState().items[`pres:${id}`];
  if (draft && !(await draft.save())) return;
  const screens = where === 'other' ? await showScreens() : undefined;
  if (where === 'other' && (screens?.length ?? 0) < 2) {
    toast('No second screen was found. Choose where to show the slides.', 'warn');
    useAsk.setState({ ask: { id, slideId } });
    return;
  }
  if (!present(ctl, id, slideId, where, screens)) {
    toast(
      'The browser blocked the window for the slides. Allow pop-ups for this page and try again.',
      'error',
      10_000,
    );
    return;
  }
  location.hash = presentHash(id);
}

export function PresentHost() {
  const ask = useAsk((s) => s.ask);
  const running = useShow((s) => s.deckId);
  if (!ask) return null;
  const close = () => useAsk.setState({ ask: undefined });
  const go = (where: ShowWhere) => {
    try {
      localStorage.setItem(KEY, where);
    } catch {
      /* private mode */
    }
    close();
    void begin(ask.id, ask.slideId, where);
  };
  const two = hasOtherScreen();
  return (
    <Dialog title="Where should the slides go?" onClose={close} width={480}>
      <div className="where">
        <button type="button" className={two ? 'primary' : ''} autoFocus={two} onClick={() => go('other')}>
          <b>The other screen</b>
          <span>A projector or TV. Your notes stay on this screen.</span>
        </button>
        <button type="button" className={two ? '' : 'primary'} autoFocus={!two} onClick={() => go('here')}>
          <b>This screen</b>
          <span>Slides fill this screen. Move the mouse to show controls.</span>
        </button>
        <button type="button" onClick={() => go('window')}>
          <b>A window for a video call</b>
          <span>Share that window. Your notes stay private.</span>
        </button>
        {venueMoves() && (
          <label className="check">
            <input
              type="checkbox"
              defaultChecked={stillBackgrounds()}
              onChange={(e) => setStillBackgrounds(e.target.checked)}
            />
            Still backgrounds (for a slow computer)
          </label>
        )}
        {running && <span className="muted small">The currently running presentation will end first.</span>}
      </div>
    </Dialog>
  );
}
