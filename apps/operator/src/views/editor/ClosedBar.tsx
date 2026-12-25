import type { Presentation } from '@ordo/domain';
import { useState } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { confirmDialog } from '../../components/Confirm.tsx';
import { navigate } from '../../useRoute.ts';
import { type Closed, closedWords } from './deckAccess.ts';
import { copyAndOpen, onlyMine } from './deckCopy.ts';
import { change, discardPresentationById, save } from './editorStore.ts';

/**
 * Over a deck that is only to be looked at, or that was taken away while it was open (design/33 §4.2): what it is, and
 * what can be done. Changes from before are never lost: they are offered as a copy.
 */
export function ClosedBar({
  p,
  why,
  unsaved,
  margin = 8,
}: {
  p: Presentation;
  why: Closed;
  unsaved: boolean;
  margin?: number | string;
}) {
  const { decks, copy } = useAppMode();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    if (!unsaved && copy) await copy(p);
    else await copyAndOpen(p, unsaved);
    setBusy(false);
  };
  const discard = async () => {
    if (
      !(await confirmDialog(
        'Discard your changes?',
        `Your last changes to “${p.title}” are only on this computer. They cannot be brought back.`,
        'Discard',
        true,
      ))
    )
      return;
    await discardPresentationById(p.id);
    if (why === 'gone') navigate({ name: 'library', tab: 'presentations' });
  };
  return (
    <div className="banner row wrap" style={{ margin }} role="status" data-deck-closed={why}>
      <span className="grow" style={{ flexBasis: 160 }}>
        {closedWords(why, unsaved, decks)}
      </span>
      {(why === 'view' || unsaved) && (
        <button type="button" className="small primary" disabled={busy} onClick={() => void make()}>
          {!unsaved ? 'Make a copy' : decks ? 'Save as your own copy' : 'Save as a copy'}
        </button>
      )}
      {unsaved ? (
        <button type="button" className="small" disabled={busy} onClick={() => void discard()}>
          Discard my changes
        </button>
      ) : (
        why === 'gone' && (
          <a className="btn small" href="#/library">
            {decks ? 'Back to decks' : 'Back to the library'}
          </a>
        )
      )}
    </div>
  );
}

/** A save the hub refused because the deck names something this person may not use: what it is, and the way out. */
export function NotYoursBar({ p, margin = 8 }: { p: Presentation; margin?: number | string }) {
  const mine = onlyMine(p);
  const n = mine.left;
  return (
    <div className="banner row wrap" style={{ margin }} role="status" data-deck-not-yours>
      <span className="grow" style={{ flexBasis: 160 }}>
        {n
          ? `This deck cannot be saved: ${n === 1 ? 'a picture, video or sound in it is' : `${n} pictures, videos or sounds in it are`} not shared with you. Take ${n === 1 ? 'it' : 'them'} out to save your changes.`
          : 'This deck cannot be saved: something you put into it is not shared with you. Undo your last step, then it saves again.'}
      </span>
      {n > 0 && (
        <button
          type="button"
          className="small primary"
          onClick={() => {
            change((q) => onlyMine(q).p);
            void save();
          }}
        >
          {n === 1 ? 'Take it out' : 'Take them out'}
        </button>
      )}
    </div>
  );
}
