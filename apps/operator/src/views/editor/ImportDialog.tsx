import type { Presentation } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { DriveButton } from '../../components/DriveButton.tsx';
import { Icon } from '../../components/Icons.tsx';
import { DECK_FILES, sortFiles } from '../../lib/fileDrop.ts';
import { useHubCaps } from '../../lib/hubCaps.ts';
import { DropZone } from '../library/mediaShared.tsx';

/** What becomes of the files: every slide into the open deck, some of them, or decks of their own. */
export type ImportInto = 'all' | 'some' | 'new';

/** What a choice does, drawn: slides of the open deck in grey, those of the file in the accent colour. */
function IntoPicture({ into }: { into: ImportInto }) {
  const slide = (x: number, y: number, mine: boolean, w = 26) => (
    <rect
      key={`${x}:${y}`}
      className={mine ? 'mine' : 'theirs'}
      x={x}
      y={y}
      width={w}
      height={(w * 9) / 16}
      rx={2}
    />
  );
  const tick = (x: number, y: number) => (
    <path key={`t${x}`} className="tick" d={`M${x + 8} ${y + 8}l3.5 3.5 6.5 -7`} />
  );
  return (
    <svg viewBox="0 0 160 56" aria-hidden="true">
      {into === 'all' && [
        slide(7, 20.5, true),
        slide(37, 20.5, false),
        slide(67, 20.5, false),
        slide(97, 20.5, false),
        slide(127, 20.5, true),
      ]}
      {into === 'some' && [
        slide(37, 10, false),
        tick(37, 10),
        slide(67, 10, true),
        slide(97, 10, true),
        slide(37, 31, true),
        slide(67, 31, true),
        slide(97, 31, false),
        tick(97, 31),
      ]}
      {into === 'new' && [
        slide(18, 10, true, 40),
        slide(23, 16, true, 40),
        slide(28, 22, true, 40),
        slide(92, 10, false, 40),
        slide(97, 16, false, 40),
        slide(102, 22, false, 40),
      ]}
    </svg>
  );
}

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
  const option = (id: ImportInto, name: string, says: string) => {
    const off = id !== 'new' && !!blocked;
    return (
      <label className="import-into" aria-disabled={off || undefined}>
        <input
          type="radio"
          name="import-into"
          checked={into === id}
          disabled={off}
          onChange={() => {
            setChosen(id);
            setWrong('');
          }}
        />
        <IntoPicture into={id} />
        <b>{name}</b>
        <span className="muted small">{says}</span>
      </label>
    );
  };
  return (
    <Dialog title="Import a deck" onClose={onClose} width={680}>
      <div className="col import-dialog" style={{ gap: 12 }}>
        <div className="import-intos" role="radiogroup" aria-label="Where the slides go">
          {option('all', 'Add to this deck', n ? `All its slides, after slide ${n}` : 'All its slides')}
          {option('some', 'Choose slides', 'Only the ones you pick')}
          {option('new', 'Make a new deck', 'This deck stays as it is')}
        </div>
        {blocked && <span className="muted small">{blocked}</span>}
        <DropZone
          accept={DECK_FILES}
          touchAccept={DECK_FILES}
          label={
            <span className="import-drop">
              <Icon name="upload" size={22} />
              <b>Drop a file here, or click to choose</b>
              <span className="muted small">PowerPoint, Google Slides (.pptx), PDF, or deck (.ordo)</span>
            </span>
          }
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
