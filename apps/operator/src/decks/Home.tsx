import type { Presentation } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { api } from '@ordo/client';
import { useMemo, useState } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Menu } from '../components/Menu.tsx';
import { useLockedIds, useMediaLookup, useVisible } from '../hooks.ts';
import { matches, normalize } from '../lib/deckSearch.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { copyDeck, newDeck, patchDeck, copyForNextUse } from './actions.ts';
import { ago, coverSlide, listDecks, slideCount } from './deckList.ts';
import { downloadItems } from './download.ts';
import { startPresenting } from './PresentDialog.tsx';
import { editHash } from './route.ts';
import { shareDeck } from './ShareDialog.tsx';
import { STARTERS } from './starters.ts';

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
    slide,
    { isSong: false, presentationId: p.id, media, bg: bg ? stillHash(media(bg)) : undefined, width: 480 },
    visible,
  );
  const n = slideCount(p);
  return (
    <div className="deck-card" ref={ref} data-deck={p.id}>
      <a className="deck-cover" href={editHash(p.id)} aria-label={`Edit ${p.title}`}>
        {url ? <img src={url} alt="" draggable={false} /> : <span className="ph" />}
      </a>
      <div className="deck-name" title={p.title}>
        {p.title}
      </div>
      <div className="deck-meta">
        {n} slide{n === 1 ? '' : 's'} · {ago(p.updatedAt)}
        {locked && <span className="tag amber">in the live service</span>}
      </div>
      {!phone && (
        <div className="deck-acts">
          <button type="button" className="primary" onClick={() => startPresenting(p.id)}>
            Present
          </button>
          <a className="btn" href={editHash(p.id)}>
            Edit
          </a>
          <button type="button" onClick={() => void copyForNextUse(p)} title="A copy for next time">
            Use again
          </button>
          <Menu
            label="More"
            align="right"
            items={[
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
              { label: 'Make a copy', onSelect: () => void copyDeck(p, `${p.title} (copy)`) },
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
                label: 'Archive…',
                danger: true,
                disabled: locked,
                onSelect: () =>
                  void confirmDialog(
                    'Archive this deck?',
                    `“${p.title}” leaves this page. Nothing is deleted: it can be brought back in ordo's library.`,
                    'Archive',
                  ).then((ok) => {
                    if (ok) void patchDeck(p, { archived: true });
                  }),
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

function NewDeckDialog({ folderId, onClose }: { folderId?: string; onClose: () => void }) {
  return (
    <Dialog title="New deck" onClose={onClose} width={560}>
      <div className="starter-grid">
        {STARTERS.map((s) => (
          <button
            key={s.id}
            type="button"
            className="starter"
            onClick={() => {
              onClose();
              void newDeck(s.id, folderId);
            }}
          >
            <b>{s.name}</b>
            <span className="muted">{s.what}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

/** Decks' home: every deck, newest first, with folders and search. Songs are not listed (design/31 W2). */
export function Home({ phone }: { phone: boolean }) {
  const lib = useLibrary((s) => s.data);
  const locked = useLockedIds();
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState<string>();
  const [shown, setShown] = useState(PAGE);
  const [making, setMaking] = useState(false);
  const decks = useMemo(() => {
    const words = normalize(q);
    const all = listDecks(lib.presentations, folder);
    return words ? all.filter((p) => matches(p, words)) : all;
  }, [lib.presentations, folder, q]);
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
    <div className="decks-home">
      <div className="decks-tools">
        <input
          type="search"
          aria-label="Search decks"
          placeholder="Search by name or by any words on a slide"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setShown(PAGE);
          }}
        />
        {!phone && (
          <button type="button" className="primary" onClick={() => setMaking(true)}>
            + New deck
          </button>
        )}
      </div>
      <nav className="decks-folders" aria-label="Folders">
        <button
          type="button"
          className={folder === undefined ? 'on' : ''}
          onClick={() => setFolder(undefined)}
        >
          All decks
        </button>
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            className={folder === f.id ? 'on' : ''}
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
      </nav>
      {decks.length === 0 ? (
        <div className="decks-empty">
          {q ? (
            <p>No deck has “{q}” in its name or on a slide.</p>
          ) : (
            <>
              <h2>{folder ? 'This folder is empty' : 'Make your first deck'}</h2>
              <p className="muted">Start a new one, or bring a PowerPoint or Google Slides file in.</p>
              {!phone && (
                <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
                  <button type="button" className="primary" onClick={() => setMaking(true)}>
                    + New deck
                  </button>
                  <a className="btn" href="#/import">
                    Import
                  </a>
                </div>
              )}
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
      {making && <NewDeckDialog folderId={folder} onClose={() => setMaking(false)} />}
    </div>
  );
}
