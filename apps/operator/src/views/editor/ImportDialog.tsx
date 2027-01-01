import type { Presentation } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { DriveButton } from '../../components/DriveButton.tsx';
import { DECK_FILES, sortFiles } from '../../lib/fileDrop.ts';
import { useHubCaps } from '../../lib/hubCaps.ts';
import { DropZone } from '../library/mediaShared.tsx';

/** What becomes of the files: every slide into the open deck, some of them, or decks of their own. */
export type ImportInto = 'all' | 'some' | 'new';

/**
 * File → "Import a deck…" in the editor (design/31 §4.5): where the slides go, then the files. `blocked`: why nothing can
 * be added to the open deck now. `dropped`: files let go over the editor while this is open.
 */
export function ImportDialog({
  p,
  slideId,
  blocked,
  dropped,
  onFiles,
  onClose,
}: {
  p: Presentation;
  slideId: string | undefined;
  blocked?: string;
  dropped?: readonly File[];
  onFiles: (into: ImportInto, files: File[]) => void;
  onClose: () => void;
}) {
  const caps = useHubCaps();
  const [chosen, setChosen] = useState<ImportInto>('all');
  const [wrong, setWrong] = useState('');
  const into = blocked ? 'new' : chosen;
  const n = p.sections.flatMap((s) => s.slides).findIndex((s) => s.id === slideId) + 1;
  const take = (files: readonly File[]) => {
    if (!files.length) return;
    const { documents, decks, pictures, other } = sortFiles(files);
    const good = [...documents, ...decks];
    const bad = [...pictures, ...other];
    if (bad.length)
      setWrong(`${bad.map((f) => f.name).join(', ')}: choose PowerPoint, PDF, or deck (.ordo) files.`);
    else if (into === 'some' && good.length > 1) setWrong('To choose slides, import one file at a time.');
    else onFiles(into, good);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a drop is taken once, when it comes
  useEffect(() => {
    if (dropped) take(dropped);
  }, [dropped]);
  const option = (id: ImportInto, name: string, says: string) => (
    <label className="import-into" aria-disabled={(id !== 'new' && !!blocked) || undefined}>
      <input
        type="radio"
        name="import-into"
        checked={into === id}
        disabled={id !== 'new' && !!blocked}
        onChange={() => {
          setChosen(id);
          setWrong('');
        }}
      />
      <span>
        <b>{name}</b>
        <span className="muted small">{says}</span>
      </span>
    </label>
  );
  return (
    <Dialog title="Import a deck" onClose={onClose} width={560}>
      <div className="col" style={{ gap: 14 }}>
        <div className="col" style={{ gap: 4 }} role="radiogroup" aria-label="Where the slides go">
          {option('all', 'Add to this deck', n ? `All its slides, after slide ${n}` : 'All its slides')}
          {option('some', 'Choose slides to add', 'Pick the slides you want from the file')}
          {option('new', 'Import as a new deck', 'This deck stays as it is')}
        </div>
        {blocked && <span className="muted small">{blocked}</span>}
        <DropZone
          accept={DECK_FILES}
          touchAccept={DECK_FILES}
          label="Drop a PowerPoint, Google Slides (.pptx), PDF, or deck (.ordo) file here, or click to choose"
          touchLabel="Choose a file"
          onFiles={take}
        />
        <DriveButton leaves several={into !== 'some'} pdf={caps?.pdf !== false} onFiles={take} />
        {wrong && (
          <div className="banner red small" role="alert">
            {wrong}
          </div>
        )}
      </div>
    </Dialog>
  );
}
