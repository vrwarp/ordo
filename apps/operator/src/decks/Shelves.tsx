import type { Presentation } from '@ordo/domain';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { Icon, type IconName } from '../components/Icons.tsx';
import { Menu, type MenuItem } from '../components/Menu.tsx';
import { useLiveIds, useMediaLookup } from '../hooks.ts';
import { mayEdit, teamOf } from '../lib/access.ts';
import { matches, normalize } from '../lib/deckSearch.ts';
import { useFileDrop } from '../lib/fileDrop.ts';
import { useSession } from '../state/session.ts';
import { guardedLogout } from '../state/signOut.ts';
import { deleteFolder, patchFolder, takeOut, unlend } from './actions.ts';
import { useBibleOn } from './bibleOn.ts';
import { DeckCard, MARKS } from './DeckCard.tsx';
import {
  deckAccess,
  folderAccess,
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
  placeOfTeam,
  type Shelf,
  teamIn,
  TRASH,
  whereIs,
} from './deckList.ts';
import { ask } from './dialogs.ts';
import { FileNewsLines } from './FileNewsLines.tsx';
import { TeamHead, TeamNews } from './TeamParts.tsx';
import { isPin, looksAtBooth, newIn, openPlace, useFolder } from './homeStore.ts';
import { importFiles } from './importing.ts';
import { openToAll } from './templates.ts';
import { NewDeckStrip, PAGE, TemplatesFound } from './NewDeckStrip.tsx';
import { TrashList } from '../components/TrashList.tsx';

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
            : place === 'trash'
              ? 'trash'
              : 'users';

/** What a place holds, in one line under its name. */
function placeWords(s: Shelf): string {
  switch (s.place) {
    case 'mine':
      return openToAll()
        ? 'Your own decks. Each one says who else has it.'
        : 'Your own decks. Only you can open one until you share it.';
    case 'shared':
      return 'Decks that other people share with you or your teams.';
    case 'booth':
      return 'For services. Everyone who works in Booth, and the booth computer, can use and change what is here.';
    case 'everyone':
      return 'Everyone in Decks can open these.';
    case 'archive':
      return 'Decks that were put away. Nobody has them in a list until they are restored.';
    case 'all':
      return '';
    case 'trash':
      return 'What was deleted in the last 30 days. After that it goes for good.';
    default:
      return `What ${s.name} owns. Everyone in it can change it, sort it and delete it.`;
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
  const locked = useLiveIds();
  const media = useMediaLookup();
  const pin = useSession(isPin);
  const bible = useBibleOn((s) => s.on);
  const open = useFolder();
  const { shelf, row } = opened(lists, open);
  const words = normalize(useDeferredValue(q));
  // New things go into the open folder when it may take them, else to the first place: My decks.
  const into = row && mayEdit(row.access) ? row : undefined;
  const first = lists.shelves[0]!;
  const team = teamIn(shelf.place);
  const newFor = newIn(shelf.place, into?.folder.id);
  const lands = newFor ? shelf.name : first.name;
  const dropping = useFileDrop(phone ? undefined : (files) => importFiles(files, into?.folder.id, newFor));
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
          <b>{`Drop to import into ${into ? `“${into.folder.name}”` : lands}`}</b>
        </div>
      )}
      {!words && (
        <NewDeckStrip
          folderId={into?.folder.id}
          team={newFor}
          note={landingWords(lists, shelf, row)}
          phone={phone}
        />
      )}
      <div className="decks-home decks-shelves">
        {pin && (
          <p className="muted decks-pin" data-pin-line>
            You signed in with a PIN. Decks you make here belong to Booth: everyone can open and change them.
            Sign in with your account to see your own decks.{' '}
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
          {found && <TemplatesFound words={words} />}
          {!found && !row && !!shelf.lent?.decks.length && <LentLink shelf={shelf} />}
          {!found && place === 'trash' && <TrashList />}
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
                  team={found ? undefined : team}
                  lent={!found && !!team && teamOf(deckAccess(lists, p.id)) !== team}
                />
              ))}
            </div>
          )}
          {decks.length === 0 && place !== 'trash' && (
            <Empty lists={lists} shelf={shelf} row={row} searching={!!found} phone={phone} onOpen={go} />
          )}
          {decks.length > shown && (
            <button type="button" className="decks-more" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({decks.length - shown} left)
            </button>
          )}
          {!found && !row && shelf.lent && (
            <Lent lists={lists} shelf={shelf} phone={phone} media={media} locked={locked} onOpen={go} />
          )}
          {!!found?.archived && (
            <p className="muted decks-also">
              {found.archived} more archived.{' '}
              <button type="button" className="share-link" onClick={() => go('archive')}>
                Show them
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

const LENT = 'shared-with-team';
const toLent = () => document.getElementById(LENT)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** At the top of a team's page: what is shared with it is below everything it owns, and Sunday's sermon may be there. */
function LentLink({ shelf }: { shelf: Shelf }) {
  const n = shelf.lent!.decks.length;
  return (
    <p className="decks-lent-link">
      <button type="button" className="share-link" onClick={toLent} data-to-lent>
        {n === 1 ? '1 deck is' : `${n} decks are`} shared with {shelf.name}
      </button>
    </p>
  );
}

/** "Shared with Youth": what other people let the team use, which stays theirs (design/35 §6). */
function Lent(props: {
  lists: HomeLists;
  shelf: Shelf;
  phone: boolean;
  media: ReturnType<typeof useMediaLookup>;
  locked: ReadonlySet<string>;
  onOpen: (place: Place, id?: string) => void;
}) {
  const { lists, shelf, phone, media, locked, onOpen } = props;
  const { decks, folders } = shelf.lent!;
  const [shown, setShown] = useState(PAGE);
  if (!decks.length && !folders.length) return null;
  return (
    <section id={LENT} className="decks-lent" aria-labelledby="lent-title" data-lent>
      <h2 id="lent-title">Shared with {shelf.name}</h2>
      <p className="muted">These belong to other people, who let {shelf.name} use them.</p>
      {folders.length > 0 && (
        <div className="decks-found">
          {folders.map((f) => (
            <button
              key={f.folder.id}
              type="button"
              title={f.folder.name}
              data-folder={f.folder.id}
              onClick={() => onOpen(shelf.place, f.folder.id)}
            >
              <Icon name="folder" size={16} />
              <span className="ellipsis">{f.folder.name}</span>
              <span className="muted small">
                {f.access.mine ? 'yours' : `from ${f.access.owner?.name || 'someone'}`}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="deck-grid">
        {decks.slice(0, shown).map((p) => (
          <DeckCard
            key={p.id}
            p={p}
            media={media}
            access={deckAccess(lists, p.id)}
            folder={folderOn(lists, p, undefined)}
            locked={locked.has(p.id)}
            phone={phone}
            team={teamIn(shelf.place)}
            lent
          />
        ))}
      </div>
      {decks.length > shown && (
        <button type="button" className="decks-more" onClick={() => setShown((n) => n + PAGE)}>
          Show more ({decks.length - shown} left)
        </button>
      )}
    </section>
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
    for (const row of [...s.folders, ...(s.lent?.folders ?? [])]) {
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
  if (newIn(shelf.place))
    return `New decks belong to ${shelf.name}: everyone in it can open and change them.`;
  const open = first.place === 'mine' ? openToAll() : '';
  return shelf.place === first.place
    ? open || 'Pick a starting point. You can change everything later.'
    : `New decks go to ${first.name}. ${open || 'Share them from there.'}`;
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
  const more: Shelf[] = phone
    ? []
    : [
        ...(lists.archive.length
          ? [{ place: 'archive' as const, name: 'Archived', decks: lists.archive, folders: [] }]
          : []),
        TRASH,
      ];
  const firstTeam = lists.shelves.find((s) => teamIn(s.place))?.place;
  const afterTeams = lists.shelves.find((s) => s.place === 'everyone')?.place;
  const newTeam = person && !phone && (
    <button type="button" className="decks-new-team" onClick={() => ask({ do: 'new-team' })}>
      <Icon name="plus" size={18} />
      <span className="grow ellipsis">New team…</span>
    </button>
  );
  return (
    <nav className="decks-side" aria-label="Places and folders">
      {[...lists.shelves, ...more].map((s) => {
        const here = !searching && s.place === shelf.place;
        return (
          <div key={s.place} className="decks-place" data-place={s.place}>
            {s.place === afterTeams && (
              <>
                {!firstTeam && person && <h3>Teams</h3>}
                {newTeam}
              </>
            )}
            {s.place === firstTeam && <h3>Teams</h3>}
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
            {here && (s.folders.length > 0 || !!s.lent?.decks.length) && (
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
                    {marksOf(f.access)
                      .filter((m) => m !== 'private')
                      .map((m) => (
                        <span key={m} className="decks-mark" title={MARKS[m].title} data-mark={m}>
                          <Icon name={MARKS[m].icon} size={13} />
                        </span>
                      ))}
                    <span className="decks-count">{f.decks.length || ''}</span>
                  </button>
                ))}
                {!!s.lent?.decks.length && (
                  <button
                    type="button"
                    style={{ paddingInlineStart: 20 }}
                    title={`Shared with ${s.name}`}
                    data-side-lent
                    onClick={() => {
                      onOpen(s.place);
                      requestAnimationFrame(() => requestAnimationFrame(toLent));
                    }}
                  >
                    <Icon name="users" size={16} />
                    <span className="grow ellipsis">Shared with {s.name}</span>
                    <span className="decks-count">{s.lent.decks.length}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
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
        {teamIn(shelf.place) && <TeamHead id={teamIn(shelf.place)!} />}
        {!phone && !['archive', 'shared', 'trash'].includes(shelf.place) && (
          <button type="button" onClick={() => ask({ do: 'folder', place: shelf.place })}>
            <Icon name="plus" size={16} /> New folder
          </button>
        )}
      </header>
    );
  // The folders above it, as far as they are in this place.
  const above: FolderRow[] = [];
  for (const r of [...shelf.folders, ...(shelf.lent?.folders ?? [])])
    if (r !== row && isInside(lists, row.folder.id, r.folder.id)) above.push(r);
  const { folder, access } = row;
  const team = teamOf(access);
  const owner = access.owner ? access.owner.name || 'Someone' : 'Booth';
  const whose = access.mine ? 'Your folder' : team ? `A folder of ${owner}` : `${owner}'s folder`;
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
          {whose}
          {access.can === 'view' && ', you can view it'}
          {marks.includes('private') && '. Only you can open it'}
          {marks.includes('shared') && ', shared'}
          {marks.includes('booth') && ', in Booth'}
          {'.'}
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
  const team = teamIn(shelf.place);
  const lentTo = team && teamOf(access) !== team ? team : undefined;
  const one: Record<FolderAct, MenuItem> = {
    here: {
      label: `Move to ${shelf.name}…`,
      onSelect: () => ask({ do: 'move', what: 'folder', id: folder.id, to: placeOfTeam(lentTo ?? 'booth') }),
    },
    unlend: {
      label: `Stop sharing with ${shelf.name}`,
      onSelect: () => void unlend('folder', folder.id, folder.name, lentTo!, shelf.name),
    },
    share: { label: 'Share…', onSelect: () => ask({ do: 'share', what: 'folder', id: folder.id }) },
    inside: {
      label: 'New folder in it…',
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
      label: 'Delete the folder…',
      danger: true,
      onSelect: () =>
        void confirmDialog('Delete this folder?', deleteWords(lists, row), 'Delete the folder', true).then(
          (ok) => void (ok && deleteFolder(folder)),
        ),
    },
  };
  return folderActs(access, {
    moves: mayMove(lists, access, folder.parentId),
    inFolder: !!folder.parentId && lists.folders.has(folder.parentId),
    lentTo: lentTo === 'booth' && looksAtBooth() ? undefined : lentTo,
  }).map((a) => one[a]);
}

/** What happens to a folder that is deleted: it goes to the trash with what is its owner's, and the rest stays theirs. */
export function deleteWords(l: HomeLists, row: FolderRow): string {
  const { folder, access, decks } = row;
  const team = teamOf(access);
  const same = (a: { owner?: { id: string }; mine?: true }) =>
    access.mine ? !!a.mine : !a.mine && a.owner?.id === access.owner?.id;
  const go = decks.filter((p) => same(deckAccess(l, p.id))).length;
  const inside = [...l.folders.values()].filter(
    (f) => f.id !== folder.id && isInside(l, f.id, folder.id) && same(folderAccess(l, f.id)),
  ).length;
  const stay = decks.length - go;
  const what = [
    ...(go ? [go === 1 ? '1 deck' : `${go} decks`] : []),
    ...(inside ? [inside === 1 ? '1 folder' : `${inside} folders`] : []),
  ].join(' and ');
  const who = team ? `Anyone in ${access.owner?.name ?? 'Booth'}` : 'You';
  return [
    `“${folder.name}” goes to the trash for 30 days${what ? `, with the ${what} in it` : ''}. ${who} can restore ${what ? 'all of it' : 'it'}.`,
    ...(stay
      ? [
          `${stay === 1 ? '1 deck in it belongs' : `${stay} decks in it belong`} to other people and ${stay === 1 ? 'stays' : 'stay'} theirs, outside this folder.`,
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
        <p>No deck that you can open has these words in its name or on a slide.</p>
      </div>
    );
  const hint = phone
    ? 'Start a new one above.'
    : 'Start a new one, or drop a PowerPoint, Google Slides (.pptx) or PDF file here.';
  if (row)
    return (
      <div className="decks-empty">
        <h2>This folder is empty</h2>
        {mayEdit(row.access) && <p className="muted">{hint}</p>}
      </div>
    );
  if (teamIn(shelf.place))
    return (
      <div className="decks-empty">
        <h2>{shelf.name} has no decks yet</h2>
        <p className="muted">
          {hint || 'Decks made here on a computer belong to it.'} You can also move one of yours here.
        </p>
      </div>
    );
  if (shelf.place !== 'mine' && shelf.place !== 'all')
    return (
      <div className="decks-empty">
        <h2>
          {shelf.place === 'shared' ? 'Nobody has shared a deck with you yet' : 'There are no decks here yet'}
        </h2>
        {shelf.place !== 'shared' && !phone && (
          <p className="muted">To put a deck here, open its menu and choose Share.</p>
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
