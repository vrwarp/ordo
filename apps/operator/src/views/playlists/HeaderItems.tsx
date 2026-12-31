import { type Cue, type Playlist, type PlaylistItem, runningBackgrounds } from '@ordo/domain';
import { useMemo } from 'react';
import type { MissingDeck } from '../../lib/leftOut.ts';
import { itemNumbers, itemsUnderHeader } from '../../lib/playlistItems.ts';
import { useLibrary } from '../../state/library.ts';
import { useUi } from '../../state/ui.ts';
import { PlaylistItemSection, slideOfCue } from '../live/SlideGrid.tsx';
import type { ThumbMarks } from '../live/SlideThumb.tsx';
import { previewPlaylist } from '../live/useOperatorPlaylist.ts';

const nothing = () => {};
const marksFor = (c: Cue): ThumbMarks => ({
  live: false,
  armed: false,
  ...(c.clicks && { clicks: { of: c.clicks } }),
});

/** The part of the playlist under one header, as the Live page shows it before the service. */
export function HeaderItems(props: {
  playlist: Playlist;
  headerId: string;
  missing?: (deck: string) => MissingDeck | undefined;
  onChange: (itemId: string, fn: (it: PlaylistItem) => PlaylistItem) => void;
  onOpen: (itemId: string) => void;
}) {
  const { playlist, headerId, missing } = props;
  const lib = useLibrary((s) => s.data);
  const thumbSize = useUi((s) => s.thumbSize);
  const op = useMemo(() => previewPlaylist(playlist, lib, missing), [playlist, lib, missing]);
  const numbers = useMemo(() => itemNumbers(playlist.items), [playlist.items]);
  const behind = useMemo(() => runningBackgrounds(op.cues, op.media, playlist.items), [op, playlist.items]);
  const under = itemsUnderHeader(playlist.items, headerId);
  return (
    <div data-header-items>
      {under.length === 0 && <div className="muted small">Nothing under this header yet.</div>}
      {under.map(({ item, index }) => (
        <PlaylistItemSection
          key={item.id}
          item={item}
          itemIndex={index}
          number={numbers[index]}
          op={op}
          cues={op.cues.filter((c) => c.itemIndex === index)}
          behind={behind}
          liveHere={false}
          clickToGo={false}
          thumbSize={thumbSize}
          isLiveItem={false}
          isLooping={false}
          isActiveItem={false}
          slideOf={(c) => slideOfCue(op, c)}
          marksFor={marksFor}
          onClick={nothing}
          onDouble={() => props.onOpen(item.id)}
          onOpen={() => props.onOpen(item.id)}
          onUpdatePreviewItem={(fn) => props.onChange(item.id, fn)}
          onArrangeOpenChange={nothing}
          onStartHotfix={nothing}
        />
      ))}
    </div>
  );
}
