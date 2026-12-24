import type { TextObject } from '@ordo/domain';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { bendName, COMMON_BENDS } from './bends.ts';
import { setEditorUi, stopInlineEditing, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { lockedWrite, setPreviewOverride } from './lockedWrite.ts';
import type { ObjectBarContext } from './objectBars.ts';
import { getSlide } from './ops.ts';
import { withWarp } from './ops/insert.ts';
import { PresetTiles } from './PresetTiles.tsx';
import { BendTile, requestAllBends } from './TextLook.tsx';

/*
 * Track W's bar action (design-editor-tools §3.1, §5 "Bar slot registry"): a Bend button on the text bar (desktop, fine
 * pointer), registered through track I's slot registry. Its popover holds None and the six common bends and a
 * "All bends…" link that opens the Object panel's Bend row in its All bends view. A choice made while the box is
 * edited inline ends the edit first, so the bend shows at once. Not offered with WORDART_EDIT_ON or WORDART_ON off;
 * disabled under the live lock and on a locked object; not on the lyric box (bends are not drawn on stage or straps).
 */

export function BendBarAction({
  o,
  off,
  setObj,
  draft,
  slideId,
  drawn = WORDART_ON,
}: ObjectBarContext & { drawn?: boolean }) {
  const tools = useEditorTools();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const editing = useEditor((s) => s.inlineEditingId === o.id);
  if (!tools.wordart || !drawn || o.type !== 'text') return null;
  const t = o as TextObject;
  const slide = getSlide(draft, slideId);
  const isLyric =
    draft.kind === 'song' &&
    (slide?.lyricObjectId === o.id ||
      (!slide?.lyricObjectId && slide?.objects.find((x) => x.type === 'text')?.id === o.id));
  // Bends are not drawn on the stage or the straps, so the lyric box has none: the Object panel's Bend row says why.
  if (isLyric) return null;
  const pick = (p: string | undefined) => {
    if (useEditor.getState().inlineEditingId === o.id) stopInlineEditing();
    setPreviewOverride(undefined);
    lockedWrite(() => setObj((x) => (x.type === 'text' ? withWarp(x, p) : x)));
    // A style gallery closes on a click on desktop (P3).
    setOpen(false);
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="small ghost"
        data-bar-action="bend"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={off}
        title={editing && t.warp ? 'The bend shows when you finish typing' : 'Bend the text'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Bend <Icon name="chevronDown" size={12} />
      </button>
      <InsertPopover
        anchor={anchor}
        open={open && !off}
        onClose={() => setOpen(false)}
        label="Bend"
        width={360}
      >
        <div className="bend-pop">
          <PresetTiles<string>
            label="Bend"
            tiles={COMMON_BENDS.map((p) => ({
              id: p,
              label: bendName(p),
              value: p,
              icon: <BendTile o={t} preset={p} w={64} h={36} />,
            }))}
            current={t.warp?.preset}
            onPick={pick}
            onPreview={(p) =>
              setPreviewOverride(p ? { slideId, id: o.id, object: withWarp(t, p) } : undefined, tools.insert)
            }
          />
          <button
            type="button"
            className="small ghost"
            onClick={() => {
              setOpen(false);
              setEditorUi({ drawerOpen: true, tab: 'object' });
              requestAllBends(o.id);
            }}
          >
            All bends…
          </button>
        </div>
      </InsertPopover>
    </>
  );
}
