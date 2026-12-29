import { Dialog } from '../components/Dialog.tsx';
import { keptLine } from '../lib/keptLine.ts';
import { controller } from '../services/controller.ts';
import { useShowPage } from '../services/showPage.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { keepsCopy, useSession } from '../state/session.ts';

/** "Keep on this computer" (design/43): how far it is, and the way back. */
export function KeepDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const name = useLibrary((s) => s.data.presentations.find((p) => p.id === id)?.title) ?? '';
  const keeps = useSession((s) => keepsCopy(s.me));
  const kept = useLive((s) => s.kept[id]);
  const connected = useLive((s) => s.hubConnected);
  const page = useShowPage((s) => s.state);
  if (!keeps)
    return (
      <Dialog
        title={`“${name}” can’t be kept here`}
        onClose={onClose}
        width={460}
        footer={
          <button type="button" className="primary" onClick={onClose}>
            OK
          </button>
        }
      >
        <p data-keep-says="signin">
          You are not kept signed in on this computer, so nothing of yours stays on it. If it is your own,
          sign out and sign in again with “Keep me signed in” checked. Then keep the deck.
        </p>
      </Dialog>
    );
  const l = kept && keptLine(kept, page, connected);
  return (
    <Dialog
      title={`Keep “${name}” on this computer`}
      onClose={onClose}
      width={460}
      footer={
        <>
          {kept && (
            <button
              type="button"
              data-let-go
              onClick={() => {
                controller()?.letDeckGo(id);
                onClose();
              }}
            >
              Stop keeping it
            </button>
          )}
          <button type="button" className="primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className={`keep-line ${l?.tone ?? 'busy'}`} role="status" data-keep-says={l?.tone ?? 'busy'}>
        {l?.text ?? 'Getting ready'}
      </p>
      {l?.part !== undefined && (
        <progress className="keep-bar" max={1} value={l.part} aria-label="Downloaded" />
      )}
      <p className="muted">
        {l?.tone === 'ready'
          ? 'You can switch this computer off, open Decks again without the internet, and present this deck.'
          : 'You can close this window. The download goes on while Decks is open.'}{' '}
        Changes to the deck are downloaded by themselves while you are connected.
      </p>
    </Dialog>
  );
}
