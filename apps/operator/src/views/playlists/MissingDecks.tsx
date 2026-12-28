import type { Playlist } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { type MissingDeck, missingHint } from '../../lib/leftOut.ts';
import { loadOwnDecks, shareable, shareWithBooth, useOwnDecks } from '../../state/ownDecks.ts';
import { askPlaylistCheck } from '../../state/playlistCheck.ts';
import {
  refusedItems,
  refusedText,
  updatePlaylistDraft,
  usePlaylistOutbox,
} from '../../state/playlistOutbox.ts';

/*
 * What to do about playlist items whose deck Booth does not have (design/34 §4.4), shared by the playlist editor and the
 * live view's playlist pane.
 */

/** In place of the slides and settings of an item without its deck. */
export function MissingDeckNote({
  playlistId,
  deck,
  missing,
  onRemove,
}: {
  playlistId: string;
  deck: string;
  missing: MissingDeck;
  onRemove: () => void;
}) {
  const sharing = useOwnDecks((s) => !!s.sharing[deck]);
  const { why, yours } = missing;
  const [restoring, setRestoring] = useState(false);
  const can = yours || missing.may;
  // Which one it is, for its owner and whoever can edit it only: Booth itself never has the title of a deck that is not shared with it.
  const title = useOwnDecks((s) => (can ? shareable(s, deck)?.title : undefined));
  // "Your decks" in "Add to playlist" forgets them as it closes.
  const known = useOwnDecks((s) => !!s.list);
  useEffect(() => {
    if (can && !known) void loadOwnDecks();
  }, [can, known]);
  return (
    <div className="col" style={{ gap: 10, padding: 16, maxWidth: 460 }} data-missing-deck={why ?? 'unknown'}>
      <b>
        {why === 'gone'
          ? 'This deck was deleted.'
          : why === 'trash'
            ? 'This deck is in the trash.'
            : why === 'not_shared'
              ? 'This deck is not shared with Booth.'
              : 'Booth does not have this deck. It is not shared with Booth, or it was deleted.'}
      </b>
      <span className="muted small">
        Go live leaves this item out and starts the rest of the playlist.
        {why && !can ? ` ${missingHint(missing)}.` : ''}
        {can
          ? ` ${yours ? 'This deck is yours' : `You can edit this deck${missing.owner ? ` of ${missing.owner}` : ''}`}${title ? `: “${title}”` : ''}. Share it with Booth, and it is in the playlist again.`
          : ''}
      </span>
      <div className="row wrap" style={{ gap: 6 }}>
        {missing.restore && (
          <button
            type="button"
            className="primary small"
            disabled={restoring}
            data-restore-deck
            onClick={() => {
              setRestoring(true);
              void import('../../services/trash.ts')
                .then((t) => t.restore(missing.restore!))
                .then(() => askPlaylistCheck(playlistId))
                .finally(() => setRestoring(false));
            }}
          >
            {restoring ? 'Restoring…' : 'Restore'}
          </button>
        )}
        {can && (
          <button
            type="button"
            className="primary small"
            disabled={sharing}
            data-share-with-booth
            onClick={() => void shareWithBooth(deck).then(() => askPlaylistCheck(playlistId))}
          >
            {sharing ? 'Sharing…' : 'Share with Booth'}
          </button>
        )}
        <button type="button" className="small" onClick={onRemove}>
          Take it out of the playlist
        </button>
      </div>
    </div>
  );
}

/**
 * The hub refused to save the playlist because of decks that are not shared with Booth: which items, and what can be done.
 * A line on the page and not a dialog: a service may be running on this computer while a playlist is edited.
 */
export function RefusedItems({ playlist }: { playlist: Playlist }) {
  const entry = usePlaylistOutbox((s) => s.entries[playlist.id]);
  const own = useOwnDecks((s) => s.list);
  const others = useOwnDecks((s) => s.asks);
  const sharing = useOwnDecks((s) => Object.keys(s.sharing).length > 0);
  const items = refusedItems(entry);
  // Whether one of them is the reader's own, and so theirs to share.
  const asks = items.map((l) => l.deck).join(' ');
  useEffect(() => {
    if (!asks) return;
    void loadOwnDecks();
    // "Your decks" in "Add to playlist" forgets them as it closes.
    return useOwnDecks.subscribe((s, was) => {
      if (was.list && !s.list) void loadOwnDecks();
    });
  }, [asks]);
  if (!items.length) return null;
  const mine = new Set([...(own ?? []), ...(others ?? []).filter((d) => d.may)].map((d) => d.id));
  const yours = [...new Set(items.map((l) => l.deck))].filter((d) => mine.has(d));
  const out = new Set(items.map((l) => l.itemId));
  return (
    <div
      className="banner"
      role="status"
      style={{ margin: 6, padding: '6px 8px', fontSize: 11.5 }}
      data-refused-items
    >
      <div>{refusedText(items)}</div>
      <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
        {yours.length > 0 && (
          <button
            type="button"
            className="primary small"
            disabled={sharing}
            onClick={() =>
              void (async () => {
                for (const d of yours) if (!(await shareWithBooth(d))) return;
              })()
            }
          >
            {`Share ${yours.every((d) => own?.some((x) => x.id === d)) ? 'your' : 'the'} deck${yours.length === 1 ? '' : 's'} with Booth`}
          </button>
        )}
        <button
          type="button"
          className="small"
          onClick={() =>
            updatePlaylistDraft(playlist, (p) => ({ ...p, items: p.items.filter((it) => !out.has(it.id)) }))
          }
        >
          {items.length === 1 ? 'Take it out and save' : 'Take them out and save'}
        </button>
      </div>
    </div>
  );
}
