import type { Media, SlideObject, Theme } from '@ordo/domain';
import { useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { useHistoryLayer } from '../../lib/useHistoryLayer.ts';
import type { EditorTools } from './editorTools.ts';
import { galleryFor } from './InsertGalleries.tsx';
import { type InsertKindId, panelEntries } from './insertKinds.ts';
import type { InsertColours } from './shapeInsert.ts';

/*
 * The Insert panel (design-editor-tools §2.3): every registry entry as a labelled tile (96 x 80, 44 px at least
 * on a coarse pointer). Text, Image and Video act at once; a gallery entry replaces the panel's content with its
 * gallery and a Back button (P5: no second popover). The coarse toolbar's Add opens it (a popover on wide
 * layouts, a bottom sheet below 700 px: InsertPopover); the desktop island's More… opens it with the entries that
 * did not fit on the island (`skip`: the ones it shows).
 */

export interface InsertPanelProps {
  readonly tools: EditorTools;
  readonly theme: Theme;
  /** Entries left out (the island's More…: what the island shows). */
  readonly skip?: readonly InsertKindId[];
  /** Open this gallery at once (the island's gallery buttons, the palette). */
  readonly initial?: InsertKindId;
  /** The button above has the gallery's name and is lit: the name is not written again (in a bottom sheet it is). */
  readonly named?: boolean;
  /** An action entry was chosen (text, image, video). */
  onAction(id: InsertKindId): void;
  /** Track S: new shape colours on this slide. */
  readonly colours?: InsertColours;
  /** A gallery inserted these objects (`edit`: type into the last, a text box). */
  onInsert(objects: SlideObject[], kind: InsertKindId, opts?: { edit?: boolean; draw?: boolean }): void;
  /** The gallery gave a countdown's media item. */
  onCountdown?(media: Media): void;
}

export function InsertPanel({
  tools,
  theme,
  skip,
  initial,
  named,
  colours,
  onAction,
  onInsert,
  onCountdown,
}: InsertPanelProps) {
  const [view, setView] = useState<InsertKindId | undefined>(initial);
  const entries = panelEntries(tools).filter((k) => !skip?.includes(k.id));
  const open = view ? entries.find((k) => k.id === view) : undefined;
  useHistoryLayer(!!open && !initial, () => setView(undefined));
  if (open) {
    const gallery = galleryFor(open.id, {
      theme,
      tools,
      colours,
      onInsert: (objs, opts) => onInsert(objs, open.id, opts),
      onCountdown,
    });
    return (
      <div className="ins-panel" data-insert-view={open.id}>
        <div className={`ins-panel-head${named ? ' named' : ''}`}>
          {!initial && (
            <button type="button" className="small ghost ins-back" onClick={() => setView(undefined)}>
              <Icon name="chevronLeft" size={14} />
              Back
            </button>
          )}
          <b>{open.tile}</b>
        </div>
        {gallery}
      </div>
    );
  }
  return (
    <div className="ins-panel" data-insert-view="">
      <div className="ins-panel-head">
        <b>Insert</b>
      </div>
      <div className="ins-tiles">
        {entries.map((k) => (
          <button
            key={k.id}
            type="button"
            className="ins-tile"
            data-insert-tile={k.id}
            aria-haspopup={k.act === 'gallery' ? 'dialog' : undefined}
            onClick={() => (k.act === 'action' ? onAction(k.id) : setView(k.id))}
          >
            <Icon name={k.icon} size={22} />
            <span>{k.tile}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
