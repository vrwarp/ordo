import type { Arrangement, Presentation } from '@ordo/domain';
import { useState } from 'react';
import { ArrangementEditor } from '../../components/ArrangementEditor.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { authoringArrangement, upsertArrangement } from '../../lib/arrangement.ts';
import { change } from '../editor/editorStore.ts';

/**
 * The order a song is sung in (design/28 §17.2, step 3): the computer's own list of steps, for one of the song's
 * arrangements at a time. Its first one is what a plan sings unless the plan says otherwise. Making, naming and deleting
 * arrangements stays on computers.
 */
export default function SongOrder({
  p,
  readOnly,
  onClose,
}: {
  p: Presentation;
  readOnly: boolean;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<string>();
  // A song without an arrangement is sung as it is written; the first change makes it one.
  const [plain] = useState<Arrangement>(() => authoringArrangement(p));
  const a = p.arrangements.find((x) => x.id === chosen) ?? p.arrangements[0] ?? plain;
  return (
    <Dialog title="Order" onClose={onClose}>
      <div className="ph-settings ph-order" data-song-order>
        {p.arrangements.length > 1 && (
          <label className="field">
            <span>Arrangement</span>
            <select value={a.id} onChange={(e) => setChosen(e.target.value)}>
              {p.arrangements.map((x, i) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {i ? '' : ' (default)'}
                </option>
              ))}
            </select>
          </label>
        )}
        <ArrangementEditor
          presentation={p}
          value={a}
          disabled={readOnly}
          onChange={(next) => change((q) => upsertArrangement(q, next))}
          onAddSection={(sec) => change((q) => ({ ...q, sections: [...q.sections, sec] }))}
        />
        <p className="muted small">A plan that has its own order for this song keeps it.</p>
      </div>
    </Dialog>
  );
}
