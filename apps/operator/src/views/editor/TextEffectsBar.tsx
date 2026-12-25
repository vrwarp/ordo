import type { TextObject } from '@ordo/domain';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { BEND_LYRIC_REASON, bendName, COMMON_BENDS } from './bends.ts';
import { requestEffectsMenu, useEffectsMenu } from './effectsMenuState.ts';
import { setEditorUi, stopInlineEditing, useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { lockedWrite, setPreviewOverride } from './lockedWrite.ts';
import type { ObjectBarContext } from './objectBars.ts';
import { getSlide } from './ops.ts';
import { withWarp } from './ops/insert.ts';
import { openPanelSection } from './panelFolds.ts';
import { PresetTiles } from './PresetTiles.tsx';
import { BendTile, TextLookTiles } from './TextLook.tsx';
import { applyLook, LOOK_FIELDS } from './textLooks.ts';

/*
 * ed1 EO-8 (`TEXT_EFFECTS_MENU_ON`): the text bar's one `Effects ▾` (the same place and pattern as the shape and
 * picture bars' Effects), in place of the separate Bend ▾ and contrast menus. Its popover: the Style tiles (the
 * looks), the common bends and "More effects…", which opens the panel's Look group. A lyric box keeps the looks
 * and shows the reason for no bend. Table cells get no effects (as before).
 */

export function TextEffectsBarAction({ o, off, setObj, draft, slideId }: ObjectBarContext) {
  const tools = useEditorTools();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const openFor = useEffectsMenu((s) => s.openFor);
  useEffect(() => {
    if (openFor && openFor === o.id) {
      setOpen(true);
      requestEffectsMenu(undefined);
    }
  }, [openFor, o.id]);
  if (o.type !== 'text') return null;
  const t = o as TextObject;
  const slide = getSlide(draft, slideId);
  const isLyric =
    draft.kind === 'song' &&
    (slide?.lyricObjectId === o.id ||
      (!slide?.lyricObjectId && slide?.objects.find((x) => x.type === 'text')?.id === o.id));
  const pickLook = (id: string) => {
    setPreviewOverride(undefined);
    lockedWrite(() =>
      setObj(
        (x) => (x.type === 'text' ? ({ ...x, style: applyLook(x.style, id) } as typeof x) : x),
        undefined,
        LOOK_FIELDS.map((f) => `style.${String(f)}`),
      ),
    );
    setOpen(false);
  };
  const pickBend = (p: string | undefined) => {
    if (useEditor.getState().inlineEditingId === o.id) stopInlineEditing();
    setPreviewOverride(undefined);
    lockedWrite(() => setObj((x) => (x.type === 'text' ? withWarp(x, p) : x)));
    setOpen(false);
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="small ghost"
        data-bar-action="effects"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={off}
        title="Text looks and bends"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Effects <Icon name="chevronDown" size={12} />
      </button>
      <InsertPopover
        anchor={anchor}
        open={open && !off}
        onClose={() => setOpen(false)}
        label="Effects"
        width={380}
      >
        <div className="fx-pop text-fx-pop" data-text-effects>
          <TextLookTiles
            label="Style"
            current={t.style}
            size="row"
            fontFamily={t.style.fontFamily}
            disabled={off}
            onPick={pickLook}
          />
          {WORDART_ON && tools.wordart && !isLyric && (
            <PresetTiles<string>
              label="Bend"
              tiles={COMMON_BENDS.map((p) => ({
                id: p,
                label: bendName(p),
                value: p,
                icon: <BendTile o={t} preset={p} w={64} h={36} />,
              }))}
              current={t.warp?.preset}
              disabled={off}
              onPick={pickBend}
            />
          )}
          {isLyric && (
            <span className="bend-note small" role="note" data-bend-reason="">
              {BEND_LYRIC_REASON}
            </span>
          )}
          <button
            type="button"
            className="small ghost fx-more"
            onClick={() => {
              setOpen(false);
              setPreviewOverride(undefined);
              setEditorUi({ drawerOpen: true, tab: 'object' });
              openPanelSection(o.id, 'look');
            }}
          >
            More effects…
          </button>
        </div>
      </InsertPopover>
    </>
  );
}
