import type { Presentation } from '@ordo/domain';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { Icon, type IconName } from '../components/Icons.tsx';
import { Menu, type MenuItem } from '../components/Menu.tsx';
import { useLockedIds, useMediaLookup } from '../hooks.ts';
import { mayEdit } from '../lib/access.ts';
import { matches, normalize } from '../lib/deckSearch.ts';
import { useFileDrop } from '../lib/fileDrop.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { useSession } from '../state/session.ts';
import { guardedLogout } from '../state/signOut.ts';
import { deleteFolder, patchFolder, takeOut } from './actions.ts';
import { useBibleOn } from './bibleOn.ts';
import { DeckCard } from './DeckCard.tsx';
import {
  deckAccess,
  type FolderAct,
  type FolderRow,
  folderActs,
  folderShares,
  type HomeLists,
  isInside,
  marksOf,
  mayMove,
  opened,
  type Place,
  type Shelf,
  whereIs,
} from './deckList.ts';
import { ask } from './dialogs.ts';
import { FileNewsLines } from './FileNewsLines.tsx';
import { TeamHead, TeamNews } from './TeamParts.tsx';
import { isPin, openPlace, useFolder } from './homeStore.ts';
import { importFiles, SERVICE_RUNS } from './importing.ts';
import { NewDeckStrip, PAGE } from './NewDeckStrip.tsx';

const iconOf = (place: Place): IconName =>
  place === 'mine'
    ? 'user'
    : place === 'shared'
      ? 'users'
      : place === 'booth'
        ? 'monitor'
        : place === 'everyone' || place === 'all'
          ? 'layers'
          : place === 'archive'
            ? 'backup'
            : 'users';

/** What a place holds, in one line under its name. */
function placeWords(s: Shelf): string {
  switch (s.place) {
    case 'mine':
      return 'Your own decks. Only you can open a deck until you share it.';
    case 'shared':
      return 'Decks that other people share with you or your teams.';
    case 'booth':
      return 'What Booth can use in a service.';
    case 'everyone':
      return 'Everyone in Decks can open these.';
    case 'archive':
      return 'Archived decks. They stay hidden from everyone’s lists until restored.';
    case 'all':
      return '';
    default:
      return `Everything shared with ${s.name}.`;
  }
}

/**
 * Home on a hub with accounts (design/34 §4.2): on the left the places a deck can be in, with the folders of the open one
 * under it; on the right what is there, newest first, whatever folder it is in. The search looks in all of it.
 */
export function Shelves(props: {
  lists: HomeLists;
  phone: boolean;
  q: string;
  onSearch: (q: string) => void;
}) {
  const { lists, phone, q, onSearch } = props;
  const locked = useLockedIds();
  const media = useMediaLookup();
  const pin = useSession(isPin);
  const bible = useBibleOn((s) => s.on);
  const open = useFolder();
  const { shelf, row } = opened(lists, open);
  const words = normalize(useDeferredValue(q));
  const serviceLive = useVenueLive((s) => !!s.live);
  // New things go into the open folder when it may take them, else to the first place: My decks.
  const into = row && mayEdit(row.access) ? row : undefined;
  const first = lists.shelves[0]!;
  const dropping = useFileDrop(phone ? undefined : (files) => importFiles(files, into?.folder.id));
  const [shown, setShown] = useState(PAGE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list starts at its first page
  useEffect(() => setShown(PAGE), [words, shelf.place, row?.folder.id]);
  // What was open is gone (a folder that is not shared any more, an Archive that is empty): what is shown instead stays
  // open, also when the other comes back.
  const lost = (!!open.id && !row) || (!!open.place && open.place !== shelf.place && !row);
  const place = shelf.place;
  useEffect(() => {
    if (lost) openPlace(place);
  }, [lost, place]);

  const found = useMemo(() => (words ? search(lists, words) : undefined), [lists, words]);
  const decks = found ? found.decks : (row?.decks ?? shelf.decks);
  const go = (to: Place, id?: string) => {
    onSearch('');
    openPlace(to, id);
  };
  return (
    <>
      {dropping && (
        <div className="page-drop" role="status">
          <b>
            {serviceLive
              ? SERVICE_RUNS
              : `Drop to import into ${into ? `“${into.folder.name}”` : first.name}`}
          </b>
        </div>
      )}
      {!phone && !words && <NewDeckStrip folderId={into?.folder.id} note={landingWords(lists, shelf, row)} />}
      <div className="decks-home decks-shelves">
        {pin && (
          <p className="muted decks-pin" data-pin-line>
            You signed in with a PIN.
            {!phone && ' Decks you create here belong to the church; everyone can open and edit them.'} Sign
            in with your account to see your own decks.{' '}
            <button type="button" className="share-link" onClick={() => void guardedLogout()}>
              Sign in with your account
            </button>
          </p>
        )}
        <TeamNews lists={lists} />
        <FileNewsLines />
        <Side lists={lists} shelf={shelf} row={row} searching={!!found} phone={phone} onOpen={go} />
        <section
          className="decks-main"
          aria-label={found ? 'Search results' : (row?.folder.name ?? shelf.name)}
        >
          {found ? (
            <header className="decks-head">
              <div className="grow">
                <h1>
                  {decks.length} deck{decks.length === 1 ? '' : 's'} with “{q.trim()}”
                </h1>
                {found.folders.length > 0 && (
                  <div className="decks-found">
                    {found.folders.map((f) => (
                      <button
                        key={f.row.folder.id}
                        type="button"
                        onClick={() => go(f.place, f.row.folder.id)}
                      >
                        <Icon name="folder" size={16} />
                        <span className="ellipsis">{f.row.folder.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </header>
          ) : (
            <Head lists={lists} shelf={shelf} row={row} phone={phone} onOpen={go} />
          )}
          {decks.length > 0 && (
            <div className="deck-grid">
              {decks.slice(0, shown).map((p) => (
                <DeckCard
                  key={p.id}
                  p={p}
                  media={media}
                  access={deckAccess(lists, p.id)}
                  where={found && whereIs(lists, p)}
                  folder={found ? undefined : folderOn(lists, p, row)}
                  locked={locked.has(p.id)}
                  phone={phone}
                />
              ))}
            </div>
          )}
          {decks.length === 0 && (
            <Empty lists={lists} shelf={shelf} row={row} searching={!!found} phone={phone} onOpen={go} />
          )}
          {decks.length > shown && (
            <button type="button" className="decks-more" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({decks.length - shown} left)
            </button>
          )}
          {!!found?.archived && (
            <p className="muted decks-also">
              {found.archived} more archived.{' '}
              <button type="button" className="share-link" onClick={() => go('archive')}>
                {found.archived === 1 ? 'Show it' : 'Show them'}
              </button>
            </p>
          )}
          {bible && (
            <a className="decks-legal" href="#/copyright">
              Bible copyright
            </a>
          )}
        </section>
      </div>
    </>
  );
}

type Found = {
  decks: Presentation[];
  folders: { place: Place; row: FolderRow }[];
  archived: number;
};
function search(l: HomeLists, words: string): Found {
  const each = words.split(' ');
  const seen = new Set<string>();
  const folders: Found['folders'] = [];
  for (const s of l.shelves)
    for (const row of s.folders) {
      const name = normalize(row.folder.name);
      if (seen.has(row.folder.id) || !each.every((w) => name.includes(w))) continue;
      seen.add(row.folder.id);
      folders.push({ place: s.place, row });
    }
  return {
    decks: l.decks.filter((p) => matches(p, words)),
    folders: folders.slice(0, 12),
    archived: l.archive.filter((p) => matches(p, words)).length,
  };
}

/** The folder a deck is in, said on its card when another one, or none, is open. */
const folderOn = (l: HomeLists, p: Presentation, row: FolderRow | undefined): string | undefined =>
  p.folderId && p.folderId !== row?.folder.id ? l.folders.get(p.folderId)?.name : undefined;

/** Where a new deck goes, when that is not the list on screen. Never empty: the strip is as high in every place. */
function landingWords(l: HomeLists, shelf: Shelf, row: FolderRow | undefined): string {
  const first = l.shelves[0]!;
  if (row) {
    if (!mayEdit(row.access))
      return `You can only view the folder “${row.folder.name}”. New decks go to ${first.name}.`;
    const shares = folderShares(row.access);
    return `New decks go into “${row.folder.name}”${shares ? `. ${shares}` : ''}.`;
  }
  return shelf.place === first.place
    ? 'Pick a starting point. You can change everything later.'
    : `New decks go to ${first.name}. Share them from there.`;
}

function Side(props: {
  lists: HomeLists;
  shelf: Shelf;
  row?: FolderRow;
  searching: boolean;
  phone: boolean;
  onOpen: (place: Place, id?: string) => void;
}) {
  const { lists, shelf, row, searching, phone, onOpen } = props;
  const person = useSession((s) => !!s.me?.person);
  const archive: Shelf[] =
    lists.archive.length && !phone
      ? [{ place: 'archive', name: 'Archived', decks: lists.archive, folders: [] }]
      : [];
  return (
    <nav className="decks-side" aria-label="Places and folders">
      {[...lists.shelves, ...archive].map((s) => {
        const here = !searching && s.place === shelf.place;
        return (
          <div key={s.place} className="decks-place" data-place={s.place}>
            <button
              type="button"
              className={here && !row ? 'on' : ''}
              aria-current={here && !row ? 'page' : undefined}
              title={s.name}
              onClick={() => onOpen(s.place)}
            >
              <Icon name={iconOf(s.place)} size={18} />
              <span className="grow ellipsis">{s.name}</span>
              <span className="decks-count">{s.decks.length || ''}</span>
            </button>
            {here && s.folders.length > 0 && (
              <div className="decks-tree">
                {s.folders.map((f) => (
                  <button
                    key={f.folder.id}
                    type="button"
                    className={row?.folder.id === f.folder.id ? 'on' : ''}
                    aria-current={row?.folder.id === f.folder.id ? 'page' : undefined}
                    title={f.folder.name}
                    data-folder={f.folder.id}
                    style={{ paddingInlineStart: 20 + Math.min(f.depth, 5) * 16 }}
                    onClick={() => onOpen(s.place, f.folder.id)}
                  >
                    <Icon name="folder" size={16} />
                    <span className="grow ellipsis">{f.folder.name}</span>
                    <span className="decks-count">{f.decks.length || ''}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {person && !phone && (
        <button type="button" className="decks-new-team" onClick={() => ask({ do: 'new-team' })}>
          <Icon name="plus" size={18} />
          <span className="grow ellipsis">New team…</span>
        </button>
      )}
    </nav>
  );
}

function Head(props: {
  lists: HomeLists;
  shelf: Shelf;
  row?: FolderRow;
  phone: boolean;
  onOpen: (place: Place, id?: string) => void;
}) {
  const { lists, shelf, row, phone, onOpen } = props;
  if (!row)
    return (
      <header className="decks-head">
        <div className="grow">
          <h1>{shelf.name}</h1>
          {placeWords(shelf) && <p className="muted">{placeWords(shelf)}</p>}
        </div>
        {shelf.place.startsWith('team:') && <TeamHead id={shelf.place.slice(5)} />}
        {!phone && shelf.place !== 'archive' && shelf.place !== 'shared' && (
          <button type="button" onClick={() => ask({ do: 'folder', place: shelf.place })}>
            <Icon name="plus" size={16} /> New folder
          </button>
        )}
      </header>
    );
  // The folders above it, as far as they are in this place.
  const above: FolderRow[] = [];
  for (const r of shelf.folders) if (r !== row && isInside(lists, row.folder.id, r.folder.id)) above.push(r);
  const { folder, access } = row;
  const whose = access.mine
    ? 'Your folder'
    : `${access.owner ? `${access.owner.name || 'Someone'}’s` : 'The church’s'} folder`;
  const marks = marksOf(access);
  return (
    <header className="decks-head">
      <div className="grow">
        <div className="decks-crumbs">
          <button type="button" className="share-link" onClick={() => onOpen(shelf.place)}>
            {shelf.name}
          </button>
          {above.map((r) => (
            <span key={r.folder.id}>
              {' › '}
              <button type="button" className="share-link" onClick={() => onOpen(shelf.place, r.folder.id)}>
                {r.folder.name}
              </button>
            </span>
          ))}
        </div>
        <h1 title={folder.name}>{folder.name}</h1>
        <p className="muted">
          {[
            whose,
            access.can === 'view' ? 'view-only' : '',
            marks.includes('private') ? 'only you can open it' : '',
            marks.includes('shared') ? 'shared' : '',
            marks.includes('booth') ? 'in Booth' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {!phone && (
        <>
          <button type="button" onClick={() => ask({ do: 'share', what: 'folder', id: folder.id })}>
            <Icon name="users" size={16} /> Share…
          </button>
          <span className="decks-folder-more">
            <Menu
              label="Folder"
              icon="moreHorizontal"
              align="right"
              items={folderItems(lists, shelf, row).filter((i) => i.label !== 'Share…')}
            />
          </span>
        </>
      )}
    </header>
  );
}

/** A folder's menu: what its access allows. */
export function folderItems(lists: HomeLists, shelf: Shelf, row: FolderRow): MenuItem[] {
  const { folder, access } = row;
  const one: Record<FolderAct, MenuItem> = {
    share: { label: 'Share…', onSelect: () => ask({ do: 'share', what: 'folder', id: folder.id }) },
    inside: {
      label: 'New subfolder…',
      onSelect: () => ask({ do: 'folder', inside: folder.id, place: shelf.place }),
    },
    rename: {
      label: 'Rename…',
      onSelect: () => {
        const name = prompt('Name of this folder', folder.name)?.trim();
        if (name && name !== folder.name) void patchFolder(folder, { name });
      },
    },
    takeout: {
      label: `Take out of “${lists.folders.get(folder.parentId ?? '')?.name ?? ''}”`,
      onSelect: () => void takeOut('folder', folder.id),
    },
    move: { label: 'Move…', onSelect: () => ask({ do: 'move', what: 'folder', id: folder.id }) },
    delete: {
      label: 'Delete…',
      danger: true,
      onSelect: () =>
        void confirmDialog('Delete this folder?', deleteWords(lists, row), 'Delete folder', true).then(
          (ok) => void (ok && deleteFolder(folder)),
        ),
    },
  };
  return folderActs(access, {
    moves: mayMove(lists, access, folder.parentId),
    inFolder: !!folder.parentId && lists.folders.has(folder.parentId),
  }).map((a) => one[a]);
}

/** What happens to what is inside a folder that is deleted: nothing but losing the folder, and what it gave. */
export function deleteWords(l: HomeLists, row: FolderRow): string {
  const { folder, access, decks } = row;
  const inside = [...l.folders.values()].filter((f) => f.parentId === folder.id).length;
  const what = [
    ...(decks.length ? [decks.length === 1 ? '1 deck' : `${decks.length} decks`] : []),
    ...(inside ? [inside === 1 ? '1 folder' : `${inside} folders`] : []),
  ].join(' and ');
  const one = decks.length + inside === 1;
  const alone = marksOf(access).includes('private');
  return [
    what
      ? `“${folder.name}” will be deleted. The ${what} inside ${one ? 'won’t' : 'won’t'} be deleted; ${one ? 'it stays' : 'they stay'} with ${one ? 'its owner' : 'their owners'}, outside this folder.`
      : `“${folder.name}” is empty.`,
    ...(what && !alone
      ? [
          `Anyone who only had access through this folder will no longer be able to open ${one ? 'it' : 'them'}.`,
        ]
      : []),
  ].join('\n\n');
}

function Empty(props: {
  lists: HomeLists;
  shelf: Shelf;
  row?: FolderRow;
  searching: boolean;
  phone: boolean;
  onOpen: (place: Place) => void;
}) {
  const { lists, shelf, row, searching, phone, onOpen } = props;
  if (searching)
    return (
      <div className="decks-empty">
        <p>No deck you can open matches that text in its title or slides.</p>
      </div>
    );
  const hint = phone
    ? ''
    : 'Start a new one, or drop a PowerPoint, Google Slides (.pptx), PDF, or deck (.ordo) file here.';
  if (row)
    return (
      <div className="decks-empty">
        <h2>This folder is empty</h2>
        {mayEdit(row.access) && <p className="muted">{hint}</p>}
      </div>
    );
  if (shelf.place !== 'mine' && shelf.place !== 'all')
    return (
      <div className="decks-empty">
        <h2>
          {shelf.place === 'shared' ? 'Nobody has shared a deck with you yet' : 'There are no decks here yet'}
        </h2>
        {shelf.place !== 'shared' && !phone && (
          <p className="muted">To add a deck here, open its menu and choose “Share…”.</p>
        )}
      </div>
    );
  const others = lists.shelves.filter((s) => s.place !== shelf.place && s.decks.length);
  return (
    <div className="decks-empty">
      <h2>{others.length ? 'You have no decks of your own yet' : 'Make your first deck'}</h2>
      <p className="muted">{hint}</p>
      {others.length > 0 && (
        <div className="decks-others" data-others>
          <p>These decks are here for you too:</p>
          {others.map((s) => (
            <button key={s.place} type="button" onClick={() => onOpen(s.place)}>
              <Icon name={iconOf(s.place)} size={18} /> {s.name} ({s.decks.length})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
