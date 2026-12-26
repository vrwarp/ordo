import type { Presentation } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { api } from '@ordo/client';
import { useEffect, useMemo, useState } from 'react';
import type { MenuItem } from '../components/Menu.tsx';
import { useLockedIds, useMediaLookup } from '../hooks.ts';
import { useFileDrop } from '../lib/fileDrop.ts';
import { matches, normalize } from '../lib/deckSearch.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { copyDeck, patchDeck, removeDeck } from './actions.ts';
import { useBibleOn } from './bibleOn.ts';
import { DeckCard, renameItem } from './DeckCard.tsx';
import { listDecks } from './deckList.ts';
import { shareDeck } from './dialogs.ts';
import { downloadItems } from './download.ts';
import { useFolder, useHomeLists } from './homeStore.ts';
import { importFiles, SERVICE_RUNS } from './importing.ts';
import { NewDeckStrip, PAGE } from './NewDeckStrip.tsx';
import { Shelves } from './Shelves.tsx';

/** What a card's menu offers on a hub without accounts: everyone may do everything. */
const plainMenu =
  (folders: readonly Folder[]) =>
  (p: Presentation, locked: boolean): MenuItem[] => [
    { label: 'Make a copy', onSelect: () => void copyDeck(p) },
    renameItem(p, locked),
    { label: 'Share a link…', onSelect: () => shareDeck(p.id) },
    ...downloadItems(p.id),
    ...(p.folderId
      ? [
          {
            label: 'Take out of its folder',
            disabled: locked,
            onSelect: () => void patchDeck(p, { folderId: undefined }),
          },
        ]
      : []),
    ...folders
      .filter((f) => f.id !== p.folderId)
      .map((f) => ({
        label: `Move to ${f.name}`,
        disabled: locked,
        onSelect: () => void patchDeck(p, { folderId: f.id }),
      })),
    { label: 'Remove…', danger: true, disabled: locked, onSelect: () => void removeDeck(p.id) },
  ];

/**
 * Decks' home. With accounts it has a place for each way a deck comes to someone (Shelves.tsx); without them it is one
 * list.
 */
export function Home(props: { phone: boolean; q: string; onSearch: (q: string) => void }) {
  const lists = useHomeLists();
  return lists ? <Shelves {...props} lists={lists} /> : <EveryDeck {...props} />;
}

/** Every deck, newest first, with folders and search. Songs are not listed (design/31 W2). */
function EveryDeck({ phone, q }: { phone: boolean; q: string }) {
  const lib = useLibrary((s) => s.data);
  const locked = useLockedIds();
  const wanted = useFolder((s) => s.id);
  // A folder someone deleted meanwhile is every deck again.
  const inFolder = lib.folders.find((f) => f.id === wanted);
  const folder = inFolder?.id;
  const [archive, setArchive] = useState(false);
  const hasArchive = useMemo(
    () => listDecks(lib.presentations, undefined, true).length > 0,
    [lib.presentations],
  );
  // With the last one restored, the decks are shown again.
  const archived = archive && hasArchive;
  const setFolder = (id: string | undefined) => {
    setArchive(false);
    useFolder.setState({ id });
  };
  const bible = useBibleOn((s) => s.on);
  const serviceLive = useVenueLive((s) => !!s.live);
  const dropping = useFileDrop(phone ? undefined : (files) => importFiles(files, folder));
  const [shown, setShown] = useState(PAGE);
  const words = normalize(q);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another search starts at the first page
  useEffect(() => setShown(PAGE), [words]);
  const decks = useMemo(() => {
    const all = archived
      ? listDecks(lib.presentations, undefined, true)
      : listDecks(lib.presentations, folder);
    return words ? all.filter((p) => matches(p, words)) : all;
  }, [lib.presentations, folder, words, archived]);
  const folders = lib.folders;
  const media = useMediaLookup();
  const menu = useMemo(() => plainMenu(folders), [folders]);
  const newFolder = async () => {
    const name = prompt('Name of the new folder')?.trim();
    if (!name) return;
    try {
      upsertLocal('folders', await api<Folder>('/folders', { method: 'POST', json: { name } }));
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <>
      {dropping && (
        <div className="page-drop" role="status">
          <b>
            {serviceLive
              ? SERVICE_RUNS
              : inFolder
                ? `Drop to import into “${inFolder.name}”`
                : 'Drop to import'}
          </b>
        </div>
      )}
      {!phone && !words && <NewDeckStrip folderId={folder} />}
      <div className="decks-home">
        <nav className="decks-folders" aria-label="Folders">
          <button
            type="button"
            className={folder === undefined && !archived ? 'on' : ''}
            onClick={() => setFolder(undefined)}
          >
            All decks
          </button>
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              className={folder === f.id && !archived ? 'on' : ''}
              onClick={() => setFolder(f.id)}
            >
              {f.name}
            </button>
          ))}
          {!phone && (
            <button type="button" className="ghost" onClick={() => void newFolder()}>
              + Folder
            </button>
          )}
          {hasArchive && (
            <button
              type="button"
              className={`archive ${archived ? 'on' : 'ghost'}`}
              onClick={() => setArchive(true)}
            >
              Archived
            </button>
          )}
        </nav>
        {decks.length === 0 ? (
          <div className="decks-empty">
            {q ? (
              <p>No deck has “{q}” in its name or on a slide.</p>
            ) : (
              <>
                <h2>
                  {folder
                    ? 'This folder is empty'
                    : phone
                      ? 'There are no decks here yet'
                      : 'Make your first deck'}
                </h2>
                <p className="muted">
                  {phone
                    ? 'Decks are made on a computer or a tablet.'
                    : 'Start a new one, or drop a PowerPoint, Google Slides (.pptx) or PDF file here.'}
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="deck-grid">
            {decks.slice(0, shown).map((p) => (
              <DeckCard key={p.id} p={p} media={media} locked={locked.has(p.id)} phone={phone} menu={menu} />
            ))}
          </div>
        )}
        {decks.length > shown && (
          <button type="button" className="decks-more" onClick={() => setShown((n) => n + PAGE)}>
            Show more ({decks.length - shown} left)
          </button>
        )}
        {bible && (
          <a className="decks-legal" href="#/copyright">
            Bible copyright
          </a>
        )}
      </div>
    </>
  );
}
