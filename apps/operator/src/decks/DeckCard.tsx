import { ago } from '../lib/ago.ts';
import { dressedSlide, type Media, type Presentation } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import type { ItemAccess } from '@ordo/protocol';
import { memo } from 'react';
import { useAppMode } from '../components/appMode.ts';
import { Icon, type IconName } from '../components/Icons.tsx';
import { Menu, type MenuItem } from '../components/Menu.tsx';
import { useVisible } from '../hooks.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { useDeckDrafts } from '../state/deckDrafts.ts';
import { useUnsaved } from '../state/unsaved.ts';
import {
  archiveDeck,
  copyDeck,
  patchDeck,
  removeDeck,
  restoreDeck,
  takeOut,
  trashDeck,
  unlend,
} from './actions.ts';
import { teamOf } from '../lib/access.ts';
import {
  coverSlide,
  deckActs,
  type DeckAct,
  type Mark,
  marksOf,
  mayMove,
  placeOfTeam,
  hiddenCount,
  slideCount,
} from './deckList.ts';
import { homeListsNow, looksAtBooth } from './homeStore.ts';
import { ask, shareDeck } from './dialogs.ts';
import { downloadItems } from './download.ts';
import { KeptTag } from './KeptTag.tsx';
import { openPractice } from './practice.ts';
import { presentItems, startPresenting } from './present.ts';
import { editHash } from './route.ts';

/** A deck on Home: its first slide, its name, and `menu`. `about`: whose it is and who has it (accounts only). */
export const DeckCard = memo(function DeckCard(props: {
  p: Presentation;
  media: (id: string) => Media | undefined;
  locked: boolean;
  phone: boolean;
  /** Of a hub with accounts. */
  access?: ItemAccess;
  /** Where the deck is, in a search. */
  where?: string;
  /** The folder it is in, on a list that holds several. */
  folder?: string;
  /** The team whose page this is (`booth` too): that a deck is from there says nothing on it. */
  team?: string;
  /** It is on that page as shared with the team. */
  lent?: boolean;
  /** The menu of a hub without accounts. */
  menu?: (p: Presentation, locked: boolean) => MenuItem[];
}) {
  const { p, media, locked, phone, access } = props;
  const [ref, visible] = useVisible<HTMLDivElement>();
  const slide = coverSlide(p);
  const bg = slide ? shownBackground(p, slide) : p.backgroundMediaId;
  const url = useThumb(
    slide && dressedSlide(p, slide),
    {
      isSong: p.kind === 'song',
      presentationId: p.id,
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width: 480,
    },
    visible,
  );
  const app = useAppMode();
  const n = slideCount(p);
  const hidden = hiddenCount(p);
  // Archived, on a hub without accounts: its two buttons in place of the menu.
  const away = p.archived && !access;
  // On a phone a change is unsaved on purpose: it waits for Done (design/28 §17.4).
  const unsaved = useUnsaved((u) => !!u.items[`pres:${p.id}`]);
  const waits = useDeckDrafts((s) => !!s.rows?.[p.id]) || (unsaved && phone);
  return (
    <div className="deck-card" ref={ref} data-deck={p.id}>
      <a
        className="deck-cover"
        href={editHash(p.id)}
        aria-label={`${access?.can === 'view' ? 'Open' : 'Edit'} ${p.title}`}
      >
        {url ? <img src={url} alt="" draggable={false} /> : <span className="ph" />}
      </a>
      <div className="deck-foot">
        <div className="grow">
          <div className="deck-name" title={p.title}>
            {p.title}
          </div>
          <div className="deck-meta">
            {n} slide{n === 1 ? '' : 's'}
            {hidden > 0 && ` · ${hidden} hidden`} · {ago(p.updatedAt)}
            {locked && <span className="tag amber">in the live service</span>}
            <KeptTag id={p.id} />
            {waits && (
              <span
                className="tag blue"
                title="You changed it on a phone and have not pressed Done"
                data-waits
              >
                Not in the deck yet
              </span>
            )}
            {unsaved && !waits && (
              <span className="tag amber" title="Your last changes are only on this computer" data-not-saved>
                Not saved yet
              </span>
            )}
          </div>
          {access && (
            <DeckAbout access={access} where={props.where} folder={props.folder} team={props.team} />
          )}
        </div>
        {away && (
          <>
            <button type="button" aria-label={`Restore ${p.title}`} onClick={() => void restoreDeck(p)}>
              Restore
            </button>
            <button
              type="button"
              className="gs-round"
              aria-label={`Delete ${p.title}`}
              title="Delete"
              onClick={() => void removeDeck(p.id)}
            >
              <Icon name="trash" size={16} />
            </button>
          </>
        )}
        {!phone && !away && (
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
              items={(() => {
                const pres = presentItems(p.id, undefined, app.pair, openPractice);
                if (pres[0]) pres[0] = { ...pres[0], heading: 'Present' };
                const deck = [
                  ...(app.keep?.(p.id) ?? []),
                  ...(props.menu
                    ? props.menu(p, locked)
                    : deckItems(p, access!, locked, props.lent ? props.team : undefined)),
                ];
                if (deck[0]) deck[0] = { ...deck[0], heading: 'Deck' };
                return [...pres, ...deck];
              })()}
            />
          </>
        )}
        {phone &&
          !away &&
          (() => {
            const pres = app.phonePresentItems?.(p.id) ?? [];
            return pres.length > 0 ? <Menu label="Present" icon="play" align="right" items={pres} /> : null;
          })()}
      </div>
    </div>
  );
});

export const MARKS: Record<Mark, { icon: IconName; label: string; title: string }> = {
  private: { icon: 'lock', label: 'Private', title: 'Only you can open it' },
  link: { icon: 'link', label: 'Link', title: 'You can open it, and so can anyone with its link' },
  shared: {
    icon: 'users',
    label: 'Shared',
    title: 'Shared with people, a team or everyone',
  },
  booth: {
    icon: 'monitor',
    label: 'Booth',
    title: 'Shared with Booth: it can be used in a service',
  },
};

/** Whose it is when it is not mine, what I may only do with it, who has it, and where it is. */
export function DeckAbout(props: { access: ItemAccess; where?: string; folder?: string; team?: string }) {
  const { access: a, where, folder } = props;
  const team = teamOf(a);
  const whose = a.owner ? a.owner.name || 'Someone' : 'Booth';
  return (
    <>
      <div className="deck-meta deck-about">
        {!a.mine && (!team || team !== props.team) && (
          <span
            className="ellipsis"
            title={team ? `It lives in ${whose}` : `${whose} is the owner`}
            data-from
          >
            From {whose}
          </span>
        )}
        {a.can === 'view' && <span className="deck-mark">You can view</span>}
        {marksOf(a).map((m) => (
          <span key={m} className="deck-mark" title={MARKS[m].title} data-mark={m}>
            <Icon name={MARKS[m].icon} size={14} />
            {MARKS[m].label}
          </span>
        ))}
        {folder && (
          <span className="deck-mark deck-folder" title={`In the folder “${folder}”`}>
            <Icon name="folder" size={14} />
            <span className="ellipsis">{folder}</span>
          </span>
        )}
      </div>
      {/* "From Booth" says it already. */}
      {where && where !== whose && (
        <div className="deck-meta" title={where} data-where>
          <span className="ellipsis">{where}</span>
        </div>
      )}
    </>
  );
}

/** The menu of a deck on a hub with accounts: what its access allows, and nothing else. */
export function deckItems(p: Presentation, access: ItemAccess, locked: boolean, lentTo?: string): MenuItem[] {
  const lists = homeListsNow();
  const team = lists?.shelves.find((s) => !!lentTo && s.place === placeOfTeam(lentTo))?.name ?? '';
  const one: Record<DeckAct, () => MenuItem[]> = {
    copy: () => [
      { label: 'Make a copy', onSelect: () => void copyDeck(p) },
      ...(p.kind === 'song'
        ? []
        : [{ label: 'Save as template…', onSelect: () => ask({ do: 'template', id: p.id }) }]),
    ],
    rename: () => [renameItem(p, locked)],
    share: () => [{ label: 'Share…', onSelect: () => shareDeck(p.id) }],
    downloads: () => downloadItems(p.id),
    takeout: () => [
      {
        label: `Take out of “${lists?.folders.get(p.folderId!)?.name ?? ''}”`,
        onSelect: () => void takeOut('deck', p.id),
      },
    ],
    move: () => [
      {
        label: 'Move…',
        onSelect: () => ask({ do: 'move', what: 'deck', id: p.id }),
      },
    ],
    here: () => [
      {
        label: `Move to ${team}…`,
        onSelect: () => ask({ do: 'move', what: 'deck', id: p.id, to: placeOfTeam(lentTo!) }),
      },
    ],
    unlend: () => [
      {
        label: `Stop sharing with ${team}`,
        onSelect: () => void unlend('deck', p.id, p.title, lentTo!, team),
      },
    ],
    archive: () => [{ label: 'Archive', onSelect: () => void archiveDeck(p.id) }],
    restore: () => [{ label: 'Restore', onSelect: () => void restoreDeck(p) }],
    delete: () => [{ label: 'Delete…', danger: true, onSelect: () => void trashDeck(p.id) }],
  };
  return deckActs(
    access,
    p.archived,
    lists && {
      moves: mayMove(lists, access, p.folderId),
      inFolder: !!p.folderId && lists.folders.has(p.folderId),
      lentTo: lentTo === 'booth' && looksAtBooth() ? undefined : lentTo,
    },
  ).flatMap((a) => one[a]());
}

export const renameItem = (p: Presentation, locked: boolean): MenuItem => ({
  label: 'Rename…',
  onSelect: () => {
    const t = prompt('Name of this deck', p.title)?.trim();
    if (t && t !== p.title) void patchDeck(p, { title: t });
  },
});
