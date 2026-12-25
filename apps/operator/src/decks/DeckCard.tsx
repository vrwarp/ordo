import { dressedSlide, type Media, type Presentation } from '@ordo/domain';
import type { ItemAccess } from '@ordo/protocol';
import { memo } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { Icon, type IconName } from '../components/Icons.tsx';
import { Menu, type MenuItem } from '../components/Menu.tsx';
import { useVisible } from '../hooks.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { useIsPresentationDirty } from '../state/unsaved.ts';
import { copyDeck, deleteDeck, patchDeck } from './actions.ts';
import { ago, coverSlide, deckActs, type DeckAct, type Mark, marksOf, slideCount } from './deckList.ts';
import { ask, shareDeck } from './dialogs.ts';
import { downloadItems } from './download.ts';
import { startPresenting } from './PresentDialog.tsx';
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
  /** The menu of a hub without accounts. */
  menu?: (p: Presentation, locked: boolean) => MenuItem[];
}) {
  const { p, media, locked, phone, access } = props;
  const [ref, visible] = useVisible<HTMLDivElement>();
  const slide = coverSlide(p);
  const bg = slide?.backgroundMediaId ?? p.backgroundMediaId;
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
  const n = slideCount(p);
  const unsaved = useIsPresentationDirty(p.id);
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
            {n} slide{n === 1 ? '' : 's'} · {ago(p.updatedAt)}
            {locked && <span className="tag amber">in the live service</span>}
            {unsaved && (
              <span className="tag amber" title="Your last changes are only on this computer" data-not-saved>
                Not saved yet
              </span>
            )}
          </div>
          {access && <DeckAbout access={access} where={props.where} folder={props.folder} />}
        </div>
        {!phone && (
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
              items={props.menu ? props.menu(p, locked) : deckItems(p, access!, locked)}
            />
          </>
        )}
      </div>
    </div>
  );
});

export const MARKS: Record<Mark, { icon: IconName; label: string; title: string }> = {
  private: { icon: 'lock', label: 'Private', title: 'Only you can open it' },
  shared: { icon: 'users', label: 'Shared', title: 'You share it with people, a team or everyone' },
  booth: { icon: 'monitor', label: 'Booth', title: 'Shared with Booth: it can be used in a service' },
};

/** Whose it is when it is not mine, what I may only do with it, who has it, and where it is. */
export function DeckAbout(props: { access: ItemAccess; where?: string; folder?: string }) {
  const { access: a, where, folder } = props;
  const whose = a.owner?.name || 'Someone';
  return (
    <>
      <div className="deck-meta deck-about">
        {!a.mine &&
          (a.owner ? (
            <span className="ellipsis" title={`${whose} is the owner`} data-from>
              From {whose}
            </span>
          ) : (
            <span className="ellipsis" title="The church is the owner" data-from>
              The church
            </span>
          ))}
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
      {where && (
        <div className="deck-meta" title={where} data-where>
          <span className="ellipsis">{where}</span>
        </div>
      )}
    </>
  );
}

/** The menu of a deck on a hub with accounts: what its access allows, and nothing else. */
export function deckItems(p: Presentation, access: ItemAccess, locked: boolean): MenuItem[] {
  const one: Record<DeckAct, () => MenuItem[]> = {
    copy: () => [{ label: 'Make a copy', onSelect: () => void copyDeck(p) }],
    rename: () => [renameItem(p, locked)],
    share: () => [{ label: 'Share…', onSelect: () => shareDeck(p.id) }],
    downloads: () => downloadItems(p.id),
    move: () => [
      { label: 'Move…', disabled: locked, onSelect: () => ask({ do: 'move', what: 'deck', id: p.id }) },
    ],
    archive: () => [
      {
        label: 'Archive…',
        danger: true,
        disabled: locked,
        onSelect: () =>
          void confirmDialog(
            'Archive this deck?',
            `“${p.title}” leaves everyone's lists${access.booth ? ', and Booth' : ''}. Nothing is deleted: you can bring it back from Archive, at the end of the list on the left.`,
            'Archive',
          ).then((ok) => void (ok && patchDeck(p, { archived: true }))),
      },
    ],
    restore: () => [{ label: 'Bring back', onSelect: () => void patchDeck(p, { archived: false }) }],
    delete: () => [
      {
        label: 'Delete for good…',
        danger: true,
        disabled: locked,
        onSelect: () =>
          void confirmDialog(
            'Delete this deck for good?',
            `“${p.title}” is deleted for everyone who has it. It cannot be brought back.`,
            'Delete for good',
            true,
          ).then((ok) => void (ok && deleteDeck(p))),
      },
    ],
  };
  return deckActs(access, p.archived).flatMap((a) => one[a]());
}

export const renameItem = (p: Presentation, locked: boolean): MenuItem => ({
  label: 'Rename…',
  disabled: locked,
  onSelect: () => {
    const t = prompt('Name of this deck', p.title)?.trim();
    if (t && t !== p.title) void patchDeck(p, { title: t });
  },
});
