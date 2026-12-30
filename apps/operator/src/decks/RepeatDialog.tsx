import { useState } from 'react';
import { Dialog } from '../components/Dialog.tsx';
import type { ShowWhere } from '../services/show.ts';
import { useLibrary } from '../state/library.ts';
import { castOffered, startPresentingWhere } from './present.ts';

/** Repeat a deck automatically (design/37 §5): pick where it should play and start. */
export function RepeatDialog({
  id,
  slideId,
  onClose,
}: {
  id: string;
  slideId?: string;
  onClose: () => void;
}) {
  const name = useLibrary((s) => s.data.presentations.find((p) => p.id === id)?.title) ?? '';
  const [where, setWhere] = useState<ShowWhere>('here');
  const tv = castOffered();
  const choices: { value: ShowWhere; label: string; note: string }[] = [
    { value: 'here', label: 'This screen', note: 'Full screen on this computer' },
    { value: 'other', label: 'The other screen', note: 'A connected projector or monitor' },
    { value: 'window', label: 'A window', note: 'A separate window you can share or move' },
    ...(tv
      ? [{ value: 'tv' as const, label: 'A TV (Google Cast)', note: 'Cast to a Chromecast or TV' }]
      : []),
  ];
  const start = () => {
    onClose();
    startPresentingWhere(id, slideId, where, true);
  };
  return (
    <Dialog
      title={name ? `Repeat “${name}”` : 'Repeat deck'}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={start}>
            Start repeating
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Plays each slide by its timing and starts over, for a lobby or announcement screen.
      </p>
      <div className="repeat-choices" role="radiogroup" aria-label="Where to repeat">
        {choices.map((c) => (
          <label key={c.value} className="repeat-choice">
            <input
              type="radio"
              name="repeat-where"
              value={c.value}
              checked={where === c.value}
              onChange={() => setWhere(c.value)}
            />
            <span className="repeat-choice-text">
              <span>{c.label}</span>
              <span className="muted small">{c.note}</span>
            </span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}
