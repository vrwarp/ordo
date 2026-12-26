import { useEffect, useState } from 'react';
import { DECK_FILES, useFileDrop } from '../lib/fileDrop.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { useLibrary } from '../state/library.ts';
import { DropZone } from '../views/library/mediaShared.tsx';
import { folderAccess, folderChoices, folderShares } from './deckList.ts';
import { landing, useFolder, useHomeLists } from './homeStore.ts';
import { importFiles, SERVICE_RUNS, useImporting } from './importing.ts';

/** Bring PowerPoint and Google Slides files in, one or many, into a folder (design/31 W2, W12). */
export function ImportPage() {
  const folders = useLibrary((s) => s.data.folders);
  const serviceLive = useVenueLive((s) => !!s.live);
  const lists = useHomeLists();
  const [chosen, setFolderId] = useState(useFolder.getState().id ?? '');
  // With accounts: only a folder that may be changed, and as long as it is.
  const folderId = landing(lists, chosen) ?? '';
  const shares = lists && folderId ? folderShares(folderAccess(lists, folderId)) : undefined;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    useImporting.setState({ slot });
    return () => useImporting.setState({ slot: null });
  }, [slot]);
  const take = (files: File[]) => importFiles(files, folderId || undefined);
  useFileDrop(serviceLive ? undefined : take);
  return (
    <div className="decks-import">
      <h1>Import decks</h1>
      <p className="muted">
        Import PowerPoint files, Google Slides decks (in Google Slides, choose File → Download → Microsoft
        PowerPoint), PDFs, or deck (.ordo) files. Choose as many files as you like; slides stay editable, and
        PDF pages are imported as images.
      </p>
      {serviceLive && (
        <div className="banner amber" data-import-live>
          {SERVICE_RUNS} Your decks can still be edited and presented.
        </div>
      )}
      {folders.length > 0 && (
        <label className="field" style={{ maxWidth: 320 }}>
          <span>Save to folder</span>
          <select
            value={folderId}
            aria-describedby={shares ? 'import-shares' : undefined}
            onChange={(e) => setFolderId(e.target.value)}
          >
            <option value="">{lists ? `${lists.shelves[0]!.name}, not in a folder` : 'No folder'}</option>
            {lists
              ? folderChoices(lists).map((s) => (
                  <optgroup key={s.place} label={s.place}>
                    {s.rows.map((r) => (
                      <option key={r.folder.id} value={r.folder.id}>
                        {'\u2003'.repeat(r.depth) + r.folder.name}
                      </option>
                    ))}
                  </optgroup>
                ))
              : folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
          </select>
        </label>
      )}
      {/* Its line is kept when there is nothing to say: choosing a folder does not move the box under it. */}
      {lists && folders.length > 0 && (
        <p id="import-shares" className="muted import-shares" data-folder-shares>
          {shares ? `${shares}.` : '\u00a0'}
        </p>
      )}
      {!serviceLive && (
        <DropZone
          accept={DECK_FILES}
          touchAccept={DECK_FILES}
          label="Drop PowerPoint, Google Slides (.pptx), PDF, or deck (.ordo) files here, or click to choose"
          touchLabel="Choose files"
          onFiles={take}
        />
      )}
      <div ref={setSlot} className="import-cards" />
    </div>
  );
}
