import type { TextObject } from '@ordo/domain';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { useRef, useState } from 'react';
import { BEND_LYRIC_NOTE, BEND_LYRIC_REASON, bendName, COMMON_BENDS } from './bends.ts';
import { setEditorUi, stopInlineEditing, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { lockedWrite, setPreviewOverride } from './lockedWrite.ts';
import { type ObjectBarContext, registerBarAction } from './objectBars.ts';
import { getSlide } from './ops.ts';
import { withWarp } from './ops/insert.ts';
import { PresetTiles } from './PresetTiles.tsx';
import { BendTile, requestAllBends } from './TextLook.tsx';

/*
 * Track W's bar action (design-editor-tools §3.1, §5 "Bar slot registry"): `Bend ▾` on the text bar (desktop, fine
 * pointer), registered through track I's slot registry. Its popover holds None and the six common bends and a
 * "More bends…" link that opens the Object panel's Bend row in its All bends view. A choice made while the box is
 * edited inline ends the edit first, so the bend shows at once. Not offered with WORDART_EDIT_ON or WORDART_ON off;
 * disabled under the live lock, on a locked object and on the lyric box (bends are not drawn on stage or straps).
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
  const disabled = off || isLyric;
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
        disabled={disabled}
        title={isLyric ? BEND_LYRIC_REASON : 'Bend the text'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Bend ▾
      </button>
      {isLyric && (
        // ux-9: the reason in words beside the disabled control (a tooltip is not seen on touch nor before a click).
        <span className="bend-note small" role="note" data-bend-reason="">
          {BEND_LYRIC_NOTE}
        </span>
      )}
      {editing && t.warp && (
        <span className="bend-note small" role="status">
          The bend shows when you finish typing
        </span>
      )}
      <InsertPopover
        anchor={anchor}
        open={open && !disabled}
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
            More bends…
          </button>
        </div>
      </InsertPopover>
    </>
  );
}

registerBarAction({ id: 'bend', kind: 'text', order: 100, Component: (c) => <BendBarAction {...c} /> });
