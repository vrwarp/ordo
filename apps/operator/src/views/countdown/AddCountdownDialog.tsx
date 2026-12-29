import { newId, type PlaylistItem, withStageTimerLike } from '@ordo/domain';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { CountdownGallery } from './CountdownGallery.tsx';
import { countdownItem, timerFor } from './item.ts';
import { FIVE_MINUTES, type When } from './when.tsx';

/** A countdown for the playlist: one that fills the screens, or the small one over what they show (design/38). */
export function AddCountdownDialog(props: {
  label?: string;
  onAdd: (it: PlaylistItem) => void;
  onClose: () => void;
}) {
  const [when, setWhen] = useState<When>(FIVE_MINUTES);
  const add = (it: PlaylistItem) => {
    props.onAdd(it);
    props.onClose();
  };
  return (
    <Dialog title="Add countdown" width={760} onClose={props.onClose}>
      <CountdownGallery when={when} onWhen={setWhen} onPick={(m) => add(countdownItem(m, props.label))}>
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="grow small muted">
            These fill the audience screens. For a small one over the slides:
          </span>
          <button
            type="button"
            className="small"
            data-countdown-small
            onClick={() =>
              add(
                withStageTimerLike({
                  id: newId(),
                  kind: 'timer',
                  timer: timerFor(when, props.label ? { kind: 'elapsed', label: props.label } : undefined),
                }),
              )
            }
          >
            Add in the corner
          </button>
        </div>
      </CountdownGallery>
    </Dialog>
  );
}
