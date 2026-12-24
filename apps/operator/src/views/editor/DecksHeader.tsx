import type { Presentation, Slide, SlideObject } from '@ordo/domain';
import { type ReactNode, useRef } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import {
  closeContextMenu,
  type ContextMenuEntry,
  fmtShortcut,
  openContextMenuAt,
  useOpenMenu,
} from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import type { MenuItem } from '../../components/Menu.tsx';
import {
  alignSelection,
  copySelection,
  copySlideSelection,
  cutSelection,
  cutSlideSelection,
  deleteSelection,
  duplicateSelection,
  reorderSelection,
  setSlideHidden,
  ungroupSelection,
} from './actions.ts';
import { CommentsButton } from './CommentsPanel.tsx';
import { layOutSlide, LayoutMenu, newSlideOf, PeopleHere } from './DeckTools.tsx';
import { change, redo, selectObjects, selectSlide, undo, useEditor } from './editorStore.ts';
import { FloatingContextBar } from './FloatingContextBar.tsx';
import type { InsertKind, InsertKindId } from './insertKinds.ts';
import { deleteSlide, duplicateSlide, moveSlide } from './ops.ts';
import { hasGroup } from './ops/group.ts';
import { LAYOUTS } from './ops/layouts.ts';
import type { AlignTo } from './placement.ts';

type Entry = ContextMenuEntry | false | undefined;
const LINE: Entry = { kind: 'separator' };
const fromItem = (it: MenuItem): Entry => ({
  label: it.name ?? String(it.label),
  disabled: it.disabled,
  danger: it.danger,
  onSelect: it.onSelect,
});

const ALIGN: readonly [AlignTo, string][] = [
  ['left', 'Left'],
  ['cx', 'Center'],
  ['right', 'Right'],
  ['top', 'Top'],
  ['cy', 'Middle'],
  ['bottom', 'Bottom'],
];

/** The menus over the toolbar: a click opens one, and with one open the pointer opens the next. */
function MenuBar({ menus }: { menus: readonly { name: string; items: () => Entry[] }[] }) {
  const open = useOpenMenu();
  // The press that opens a menu again is the one that just closed it: it stays closed.
  const wasOpen = useRef<string | undefined>(undefined);
  const show = (el: HTMLElement, name: string, items: () => Entry[]) => {
    const r = el.getBoundingClientRect();
    openContextMenuAt(r.left, r.bottom + 2, items(), name);
  };
  const names = menus.map((m) => m.name);
  return (
    <div className="gs-menus" role="group" aria-label="Menus">
      {menus.map((m) => (
        <button
          key={m.name}
          type="button"
          className={`gs-menu${open === m.name ? ' on' : ''}`}
          aria-haspopup="menu"
          aria-expanded={open === m.name}
          onPointerDownCapture={() => {
            wasOpen.current = open;
          }}
          onPointerEnter={(e) => {
            if (open && open !== m.name && names.includes(open)) show(e.currentTarget, m.name, m.items);
          }}
          onClick={(e) => {
            const again = wasOpen.current === m.name;
            wasOpen.current = undefined;
            if (again) closeContextMenu();
            else show(e.currentTarget, m.name, m.items);
          }}
        >
          {m.name}
        </button>
      ))}
    </div>
  );
}

export type DecksHeaderProps = {
  p: Presentation;
  slide: Slide | undefined;
  obj: SlideObject | undefined;
  /** The whole deck is locked (the live service). */
  deckLocked: boolean;
  /** The open slide cannot be changed: the deck is locked, or someone else has the slide. */
  readOnly: boolean;
  saveWord: string;
  canSave: boolean;
  onSave: () => void;
  onBack: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  canUndo: boolean;
  canRedo: boolean;
  zoom: 'fit' | 0.5 | 0.75 | 1;
  onZoom: (z: 'fit' | 0.5 | 0.75 | 1) => void;
  comments: boolean;
  onComments: () => void;
  onHistory: () => void;
  onFind: () => void;
  onPaste: (plainOnly: boolean) => void;
  onTool: (tool: 'look' | 'find' | 'bible') => void;
  onBackground: () => void;
  /** The things to insert, and why none can be now. */
  inserts: readonly InsertKind[];
  insertBlocked: string | undefined;
  onInsert: (id: InsertKindId) => void;
  /** The toolbar's insert buttons. */
  island: ReactNode;
  drawer: 'object' | 'slide' | 'presentation' | undefined;
  onDrawer: (tab: 'object' | 'slide' | 'presentation') => void;
  notesOpen: boolean;
  onNotes: () => void;
  /** All the notes on one page are shown instead of the slide. */
  allNotes: boolean;
  onAllNotes: () => void;
  onFullScreen: () => void;
};

/** Decks' top on a computer (design/31 W3): the name with the menus under it, then one toolbar. */
export function DecksHeader(h: DecksHeaderProps) {
  const app = useAppMode();
  const { p, slide, obj, readOnly, deckLocked } = h;
  const title = useRef<HTMLInputElement>(null);
  const objectIds = useEditor((s) => s.objectIds);
  const picked = slide?.objects.filter((o) => objectIds.includes(o.id)) ?? [];
  const noObj = readOnly || !obj;
  const slides = p.sections.flatMap((sec) => sec.slides.map((s) => ({ s, sec })));
  const at = slides.findIndex((x) => x.s.id === slide?.id);
  const move = (by: -1 | 1) => {
    const to = slides[at + by];
    if (!slide || !to) return;
    change((q) =>
      moveSlide(
        q,
        slide.id,
        to.sec.id,
        to.sec.slides.findIndex((x) => x.id === to.s.id),
      ),
    );
  };
  const present = () => app.present?.(p.id, slide?.id);

  const menus: { name: string; items: () => Entry[] }[] = [
    {
      name: 'File',
      items: () => [
        ...(app.file?.(p) ?? []).map(fromItem),
        LINE,
        { label: 'Share…', onSelect: () => app.share?.(p.id) },
        {
          kind: 'submenu',
          label: 'Download',
          items: (app.downloads?.(p.id) ?? []).map(fromItem) as ContextMenuEntry[],
        },
        LINE,
        { label: 'Rename', disabled: deckLocked, onSelect: () => title.current?.select() },
        { label: 'Version history', onSelect: h.onHistory },
        { label: 'Deck settings', onSelect: () => h.onDrawer('presentation') },
      ],
    },
    {
      name: 'Edit',
      items: () => [
        { label: 'Undo', shortcut: fmtShortcut('Z'), disabled: readOnly || !h.canUndo, onSelect: undo },
        { label: 'Redo', shortcut: fmtShortcut('Y'), disabled: readOnly || !h.canRedo, onSelect: redo },
        LINE,
        {
          label: 'Cut',
          shortcut: fmtShortcut('X'),
          disabled: readOnly || !slide,
          onSelect: () => void (obj ? cutSelection() : cutSlideSelection()),
        },
        {
          label: 'Copy',
          shortcut: fmtShortcut('C'),
          disabled: !slide,
          onSelect: () => void (obj ? copySelection() : copySlideSelection()),
        },
        { label: 'Paste', shortcut: fmtShortcut('V'), disabled: readOnly, onSelect: () => h.onPaste(false) },
        {
          label: 'Paste without formatting',
          shortcut: fmtShortcut('V', { shift: true }),
          disabled: readOnly,
          onSelect: () => h.onPaste(true),
        },
        LINE,
        {
          label: 'Select all',
          disabled: !slide?.objects.length,
          onSelect: () =>
            slide &&
            selectObjects(
              slide.objects.map((o) => o.id),
              slide.objects.at(-1)?.id,
            ),
        },
        {
          label: 'Duplicate',
          shortcut: fmtShortcut('D'),
          disabled: noObj,
          onSelect: () => duplicateSelection(),
        },
        { label: 'Delete', shortcut: 'Del', disabled: noObj, onSelect: () => deleteSelection() },
        LINE,
        { label: 'Find and replace', shortcut: fmtShortcut('F'), onSelect: h.onFind },
      ],
    },
    {
      name: 'View',
      items: () => [
        { label: 'Present', shortcut: 'F5', onSelect: present },
        LINE,
        {
          kind: 'submenu',
          label: 'Zoom',
          items: (
            [
              ['fit', 'Fit'],
              [0.5, '50%'],
              [0.75, '75%'],
              [1, '100%'],
            ] as const
          ).map(([z, label]) => ({ label, checked: h.zoom === z, onSelect: () => h.onZoom(z) })),
        },
        {
          label: 'Speaker notes',
          shortcut: 'Alt+N',
          checked: h.notesOpen && !h.allNotes,
          disabled: h.allNotes,
          onSelect: h.onNotes,
        },
        { label: 'All notes on one page', checked: h.allNotes, onSelect: h.onAllNotes },
        { label: 'Comments', checked: h.comments, onSelect: h.onComments },
        LINE,
        { label: 'Full screen', onSelect: h.onFullScreen },
      ],
    },
    {
      name: 'Insert',
      items: () => [
        ...h.inserts.map(
          (k): Entry => ({
            label: k.id === 'text' ? 'Text box' : `${k.tile}…`,
            disabled: !!h.insertBlocked || h.allNotes,
            onSelect: () => h.onInsert(k.id),
          }),
        ),
        LINE,
        { label: 'Bible passage…', disabled: deckLocked, onSelect: () => h.onTool('bible') },
        { label: 'Slide from another deck…', disabled: deckLocked, onSelect: () => h.onTool('find') },
        {
          kind: 'submenu',
          label: 'New slide',
          disabled: deckLocked,
          items: LAYOUTS.map((l) => ({ label: l.name, onSelect: () => newSlideOf(l.id) })),
        },
      ],
    },
    {
      name: 'Format',
      items: () => [
        { label: 'Theme…', disabled: deckLocked, onSelect: () => h.onTool('look') },
        { label: 'Background…', disabled: readOnly || !slide, onSelect: h.onBackground },
        LINE,
        { label: 'Format options', disabled: !obj, onSelect: () => h.onDrawer('object') },
      ],
    },
    {
      name: 'Slide',
      items: () => [
        {
          kind: 'submenu',
          label: 'New slide',
          disabled: deckLocked,
          items: LAYOUTS.map((l) => ({ label: l.name, onSelect: () => newSlideOf(l.id) })),
        },
        {
          label: 'Duplicate slide',
          disabled: deckLocked || !slide,
          onSelect: () => slide && change((q) => duplicateSlide(q, slide.id)),
        },
        {
          label: 'Delete slide',
          disabled: readOnly || !slide || slides.length < 2,
          onSelect: () => {
            if (!slide) return;
            change((q) => deleteSlide(q, slide.id));
            selectSlide((slides[at + 1] ?? slides[at - 1])?.s.id);
          },
        },
        {
          label: 'Skip slide',
          checked: !!slide?.hidden,
          disabled: readOnly || !slide,
          onSelect: () => slide && setSlideHidden(slide.id, !slide.hidden),
        },
        { label: 'Move slide up', disabled: deckLocked || at < 1, onSelect: () => move(-1) },
        {
          label: 'Move slide down',
          disabled: deckLocked || at < 0 || at === slides.length - 1,
          onSelect: () => move(1),
        },
        LINE,
        {
          kind: 'submenu',
          label: 'Apply layout',
          disabled: !!h.insertBlocked,
          items: LAYOUTS.map((l) => ({ label: l.name, onSelect: () => layOutSlide(l.id) })),
        },
        { label: 'Change background…', disabled: readOnly || !slide, onSelect: h.onBackground },
        { label: 'Change theme…', disabled: deckLocked, onSelect: () => h.onTool('look') },
        LINE,
        { label: 'Slide options', disabled: !slide, onSelect: () => h.onDrawer('slide') },
      ],
    },
    {
      name: 'Arrange',
      items: () => [
        {
          kind: 'submenu',
          label: 'Order',
          disabled: noObj,
          items: [
            { label: 'Bring to front', onSelect: () => reorderSelection('front') },
            { label: 'Bring forward', onSelect: () => reorderSelection('forward') },
            { label: 'Send backward', onSelect: () => reorderSelection('backward') },
            { label: 'Send to back', onSelect: () => reorderSelection('back') },
          ],
        },
        {
          kind: 'submenu',
          label: 'Align on slide',
          disabled: noObj,
          items: ALIGN.map(([to, label]) => ({ label, onSelect: () => alignSelection(to) })),
        },
        { label: 'Ungroup', disabled: noObj || !hasGroup(picked), onSelect: () => ungroupSelection() },
      ],
    },
  ];

  return (
    <div className="gs-top">
      <div className="gs-bar">
        <a className="gs-home" href="#/library" onClick={h.onBack} aria-label="Decks home" title="Decks home">
          <Icon name="slides" size={26} />
        </a>
        <div className="gs-name">
          <div className="gs-name-row">
            <input
              ref={title}
              aria-label="Presentation title"
              className="gs-title"
              value={p.title}
              style={{ width: `${Math.min(46, Math.max(8, p.title.length + 2))}ch` }}
              disabled={deckLocked}
              onChange={(e) => change((q) => ({ ...q, title: e.target.value }), 'pres:title')}
            />
            <button
              type="button"
              className="gs-saved"
              aria-label={h.saveWord}
              disabled={!h.canSave}
              onClick={h.onSave}
              title="Every change is saved by itself"
            >
              {h.saveWord === 'Saved' && <Icon name="check" size={14} />}
              {h.saveWord}
            </button>
          </div>
          <MenuBar menus={menus} />
        </div>
        <span className="spacer" />
        <PeopleHere />
        <button
          type="button"
          className="gs-round"
          aria-label="History"
          title="Version history"
          onClick={h.onHistory}
        >
          <Icon name="history" size={20} />
        </button>
        <span className="gs-round-slot">
          <CommentsButton deckId={p.id} open={h.comments} onClick={h.onComments} icon />
        </span>
        {app.present && (
          <button type="button" className="gs-present" onClick={present}>
            <Icon name="play" size={16} />
            Present
          </button>
        )}
        {app.share && (
          <button type="button" className="gs-share primary" onClick={() => app.share?.(p.id)}>
            Share
          </button>
        )}
      </div>
      {!h.allNotes && (
        <div className="gs-tools" role="toolbar" aria-label="Tools">
          <LayoutMenu p={p} disabled={deckLocked} icon />
          <span className="gs-sep" />
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !h.canUndo}
            onClick={undo}
            title={`Undo (${fmtShortcut('Z')})`}
            aria-label="Undo"
          >
            <Icon name="undo" size={18} />
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !h.canRedo}
            onClick={redo}
            title={`Redo (${fmtShortcut('Y')})`}
            aria-label="Redo"
          >
            <Icon name="redo" size={18} />
          </button>
          <select
            aria-label="Canvas zoom"
            title="Zoom"
            value={String(h.zoom)}
            onChange={(e) => {
              const v = e.target.value;
              h.onZoom(v === 'fit' ? 'fit' : (Number(v) as 0.5 | 0.75 | 1));
            }}
          >
            <option value="fit">Fit</option>
            <option value="0.5">50%</option>
            <option value="0.75">75%</option>
            <option value="1">100%</option>
          </select>
          <span className="gs-sep" />
          {h.island}
          <span className="gs-sep" />
          {obj ? (
            <FloatingContextBar
              docked
              readOnly={readOnly}
              drawerOpen={h.drawer === 'object'}
              onToggleDrawer={() => h.onDrawer('object')}
            />
          ) : (
            <>
              <button
                type="button"
                className="small ghost"
                disabled={readOnly || !slide}
                onClick={h.onBackground}
              >
                Background
              </button>
              <LayoutMenu p={p} disabled={!!h.insertBlocked} apply />
              <button
                type="button"
                className="small ghost"
                disabled={deckLocked}
                onClick={() => h.onTool('look')}
              >
                Theme
              </button>
              <button
                type="button"
                className="small ghost"
                disabled={deckLocked}
                onClick={() => h.onTool('bible')}
              >
                Bible passage
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
