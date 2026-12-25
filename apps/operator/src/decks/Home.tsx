import { dressedSlide, type Presentation, type Slide } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { api } from '@ordo/client';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icons.tsx';
import { Menu } from '../components/Menu.tsx';
import { useLockedIds, useMediaLookup, useVisible } from '../hooks.ts';
import { useFileDrop } from '../lib/fileDrop.ts';
import { matches, normalize } from '../lib/deckSearch.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { copyDeck, newDeck, patchDeck, removeDeck, restoreDeck } from './actions.ts';
import { useBibleOn } from './bibleOn.ts';
import { ago, coverSlide, listDecks, slideCount } from './deckList.ts';
import { downloadItems } from './download.ts';
import { startPresenting } from './PresentDialog.tsx';
import { importFiles, SERVICE_RUNS, useFolder } from './importing.ts';
import { editHash } from './route.ts';
import { shareDeck } from './ShareDialog.tsx';
import { STARTERS, starterDeck } from './starters.ts';

/** The cards drawn at first; "Show more" adds as many again. */
const PAGE = 24;

function DeckCard({
  p,
  locked,
  phone,
  folders,
}: {
  p: Presentation;
  locked: boolean;
  phone: boolean;
  folders: Folder[];
}) {
  const media = useMediaLookup();
  const [ref, visible] = useVisible<HTMLDivElement>();
  const slide = coverSlide(p);
  const bg = slide?.backgroundMediaId ?? p.backgroundMediaId;
  const url = useThumb(
    slide && dressedSlide(p, slide),
    { isSong: false, presentationId: p.id, media, bg: bg ? stillHash(media(bg)) : undefined, width: 480 },
    visible,
  );
  const n = slideCount(p);
  return (
    <div className="deck-card" ref={ref} data-deck={p.id}>
      <a className="deck-cover" href={editHash(p.id)} aria-label={`Edit ${p.title}`}>
        {url ? <img src={url} alt="" draggable={false} /> : <span className="ph" />}
      </a>
      <div className="deck-foot">
        <div className="grow">
          <div className="deck-name" title={p.title}>
            {p.title}
          </div>
          <div className="deck-meta">
            {n} slide{n === 1 ? '' : 's'} · {ago(p.updatedAt)}
            {locked && <span className="tag amber">in the live service</span>}
          </div>
        </div>
        {p.archived && (
          <>
            <button type="button" aria-label={`Restore ${p.title}`} onClick={() => void restoreDeck(p)}>
              Restore
            </button>
            <button
              type="button"
              className="gs-round"
              aria-label={`Delete ${p.title}`}
              title="Delete"
              disabled={locked}
              onClick={() => void removeDeck(p.id)}
            >
              <Icon name="trash" size={16} />
            </button>
          </>
        )}
        {!phone && !p.archived && (
          <>
            <button
              type="button"
              className="gs-round"
              aria-label="Present"
              title="Present"
              onClick={() => startPresenting(p.id)}
            >
              <Icon name="play" size={18} />
            </button>
            <Menu
              label="More"
              icon="moreHorizontal"
              align="right"
              items={[
                { label: 'Make a copy', onSelect: () => void copyDeck(p) },
                {
                  label: 'Rename…',
                  disabled: locked,
                  onSelect: () => {
                    const t = prompt('Name of this deck', p.title)?.trim();
                    if (t && t !== p.title) void patchDeck(p, { title: t });
                  },
                },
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
                {
                  label: 'Remove…',
                  danger: true,
                  disabled: locked,
                  onSelect: () => void removeDeck(p.id),
                },
              ]}
            />
          </>
        )}
      </div>
    </div>
  );
}

function StarterPic({ slide }: { slide: Slide }) {
  const media = useMediaLookup();
  const [ref, visible] = useVisible<HTMLSpanElement>();
  const url = useThumb(slide, { isSong: false, media, width: 320 }, visible);
  return (
    <span ref={ref} className="slide-pic">
      {url && <img src={url} alt="" draggable={false} />}
    </span>
  );
}

/** "Start a new deck": a blank one, or a starting point, as pictures of their first slides. */
function NewDeckStrip({ folderId }: { folderId?: string }) {
  const tiles = useMemo(() => STARTERS.map((s) => ({ ...s, slide: starterDeck(s.id).slides[0]! })), []);
  return (
    <section className="decks-start" aria-label="Start a new deck">
      <div>
        <h2>Start a new deck</h2>
        <div className="decks-starters">
          {tiles.map((s) => (
            <button
              key={s.id}
              type="button"
              className="starter"
              title={s.what}
              onClick={() => void newDeck(s.id, folderId)}
            >
              {s.id === 'blank' ? (
                <span className="slide-pic starter-blank">
                  <Icon name="plus" size={40} />
                </span>
              ) : (
                <StarterPic slide={s.slide} />
              )}
              <span>{s.name}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Decks' home: every deck, newest first, with folders and search. Songs are not listed (design/31 W2). */
export function Home({ phone, q }: { phone: boolean; q: string }) {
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
                <h2>{folder ? 'This folder is empty' : 'Make your first deck'}</h2>
                <p className="muted">
                  Start a new one, or drop a PowerPoint, Google Slides (.pptx) or PDF file here.
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="deck-grid">
            {decks.slice(0, shown).map((p) => (
              <DeckCard key={p.id} p={p} locked={locked.has(p.id)} phone={phone} folders={folders} />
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
