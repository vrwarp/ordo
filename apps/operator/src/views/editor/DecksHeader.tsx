import { type Zoom, ZOOMS, zoomBy, zoomOf, zoomValue } from './zoom.ts';
import { isTemplate, type Presentation, type Slide, type SlideObject } from '@ordo/domain';
import { type ReactNode, useEffect, useRef } from 'react';
import { accessTo, mayManage, useHasOwners } from '../../lib/access.ts';
import { setSpelling, spellingOn } from '../../spelling/spelling.ts';
import { useLibrary } from '../../state/library.ts';
import { useAppMode } from '../../components/appMode.ts';
import {
  closeContextMenu,
  type ContextMenuEntry,
  fmtShortcut,
  openContextMenuAt,
  useOpenMenu,
} from '../../components/ContextMenu.tsx';
import { HubSaidAround } from '../../components/HubSaid.tsx';
import { Icon, type IconName } from '../../components/Icons.tsx';
import { Menu, type MenuItem } from '../../components/Menu.tsx';
import {
  alignSelection,
  copySelection,
  copySlideSelection,
  cutSelection,
  cutSlideSelection,
  deleteSelection,
  duplicateSelection,
  reorderSelection,
} from './actions.ts';
import { ungroupSelection } from './actions/groups.ts';
import { CommentsButton } from './CommentsPanel.tsx';
import type { Closed } from './deckAccess.ts';
import { EDIT_LAYOUTS, LayoutMenu, newSlideOf, pickLayout, PeopleHere } from './DeckTools.tsx';
import { change, type EditorUiState, redo, selectObjects, undo, useEditor } from './editorStore.ts';
import { composing } from './editorKeys.ts';
import { useEditorTools } from './editorTools.ts';
import { FloatingContextBar } from './FloatingContextBar.tsx';
import type { InsertKind, InsertKindId } from './insertKinds.ts';
import { editLayouts } from './LayoutsPanel.tsx';
import { isLocked } from './ops/group.ts';
import { pairSelected } from './ops/shapeText.ts';
import { canFlip, withFlip } from './ops/shapes.ts';
import { insertMenuLines } from './insertMenu.ts';
import { ToolRow } from './ToolRow.tsx';
import { ORDER_ICON, ORDER_KEY, ORDERS } from './ObjectActions.tsx';
import { groupCommandFor } from './actions/groups.ts';
import { turnSelection } from './actions/selection.ts';
import { groupSelection } from './actions.ts';
import { writeObject } from './objectWrite.ts';
import { BoxAlignIcon } from '../../components/AlignIcons.tsx';
import { isBackdrop } from './ops/deckLook.ts';
import { stanzaSlides } from './ops/deckSongs.ts';
import { hasNumbers, setNumbers } from './ops/layouts.ts';
import { lockRefusals, userLockOf } from './ops/userLock.ts';
import { FORMATS } from './formatMenu.ts';
import {
  canShiftSlide,
  deleteSlides,
  duplicateSlides,
  pickAllSlides,
  pickedSlides,
  shiftSlide,
  skipSlides,
  useSlidePicks,
} from './slidePicks.ts';
import { nextMistake } from './spellingMenu.ts';
import {
  spreadable,
  copyLook,
  pasteLook,
  spreadSelection,
  startPaint,
  stopPaint,
  usePaint,
} from './textCommands.ts';
import type { AlignTo } from './placement.ts';
import { openPanelSection } from './panelFolds.ts';

type Entry = ContextMenuEntry | false | undefined;
const LINE: Entry = { kind: 'separator' };
/** Pictures for the lines the app gives the File menu, by their words. */
const FILE_ICON: Record<string, IconName> = {
  'New deck': 'plus',
  'Import a deck…': 'import',
  'Make a copy': 'copy',
  'Save as template…': 'slides',
  'Keep on this computer…': 'download',
};
const fromItem = (it: MenuItem): Entry => ({
  label: it.name ?? String(it.label),
  icon: FILE_ICON[typeof it.label === 'string' ? it.label : (it.name ?? '')],
  checked: it.checked,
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

/** Where a new guide goes: `at`, or beside the guides already there. */
function free(taken: readonly number[], at: number): number {
  let v = at;
  while (taken.some((t) => Math.abs(t - v) < 10)) v += 40;
  return v;
}

/** With a menu open, how long the pointer rests on another name before that one opens: on its way to an item it does not. */
const MENU_REST_MS = 120;
/** A click this soon after the pointer opened a menu meant to open it. */
const MENU_CLICK_MS = 600;

/** The deck title field's width in `ch`: Chinese, Japanese, Korean and emoji are about two digits wide. */
export function titleWidth(title: string): number {
  let n = 2;
  for (const c of title)
    n += /[\u1100-\u115f\u2e80-\ud7ff\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60]|[^\0-\uffff]/u.test(c) ? 2 : 1;
  return Math.min(46, Math.max(8, n));
}

/** The menus over the toolbar: a click opens one, and with one open the pointer opens the next. */
function MenuBar({ menus }: { menus: readonly { name: string; items: () => Entry[] }[] }) {
  const open = useOpenMenu();
  // The press that opens a menu again is the one that just closed it: it stays closed.
  const wasOpen = useRef<string | undefined>(undefined);
  const openNow = useRef(open);
  openNow.current = open;
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rested = useRef<{ name: string; at: number } | undefined>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);
  const show = (el: HTMLElement, name: string, items: () => Entry[], focusFirst = false) => {
    const r = el.getBoundingClientRect();
    openContextMenuAt(r.left, r.bottom + 2, items(), name, { focusFirst });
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
            clearTimeout(rest.current);
            const r = rested.current;
            const justNow = r?.name === m.name && performance.now() - r.at < MENU_CLICK_MS;
            wasOpen.current = justNow ? undefined : open;
            rested.current = undefined;
          }}
          onPointerEnter={(e) => {
            if (!open || open === m.name || !names.includes(open)) return;
            const el = e.currentTarget;
            clearTimeout(rest.current);
            rest.current = setTimeout(() => {
              const now = openNow.current;
              if (!now || now === m.name || !names.includes(now)) return;
              rested.current = { name: m.name, at: performance.now() };
              show(el, m.name, m.items);
            }, MENU_REST_MS);
          }}
          onPointerLeave={() => clearTimeout(rest.current)}
          onClick={(e) => {
            const again = wasOpen.current === m.name;
            wasOpen.current = undefined;
            if (again) closeContextMenu();
            else show(e.currentTarget, m.name, m.items, e.detail === 0);
          }}
        >
          {m.name}
        </button>
      ))}
    </div>
  );
}

export type DeckTool =
  | 'look'
  | 'find'
  | 'import'
  | 'bible'
  | 'song'
  | 'link'
  | 'alt'
  | 'characters'
  | 'shortcuts';

export type DecksHeaderProps = {
  p: Presentation;
  slide: Slide | undefined;
  obj: SlideObject | undefined;
  /** Nothing in the deck can be changed: the live service has it, or it is `closed` to this person. */
  deckLocked: boolean;
  closed: Closed | undefined;
  /** The open slide cannot be changed: the deck is locked, or someone else has the slide. */
  readOnly: boolean;
  saveWord: string;
  /** What it says is not about the connection (`HubSaidAround`). */
  saidOff: boolean;
  /** The deck is open to look at only. */
  viewing?: boolean;
  canSave: boolean;
  onSave: () => void;
  onBack: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  canUndo: boolean;
  canRedo: boolean;
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
  comments: boolean;
  onComments: () => void;
  onHistory: () => void;
  onFind: () => void;
  onPaste: (plainOnly: boolean) => void;
  onTool: (tool: DeckTool) => void;
  /** The deck's layouts are open in place of its slides. */
  layouts: boolean;
  grid: boolean;
  onGrid: () => void;
  onBackground: () => void;
  /** The things to insert, and why none can be now. */
  inserts: readonly InsertKind[];
  insertBlocked: string | undefined;
  onInsert: (id: InsertKindId) => void;
  /** A gallery's picker, for the Insert menu (`close` closes the menu). */
  picker: (id: InsertKindId, close: () => void) => ReactNode;
  /** The slide's countdown is chosen: Delete takes it off. */
  onDeleteCountdown?: () => void;
  /** The toolbar's insert buttons. */
  island: ReactNode;
  drawer: EditorUiState['tab'] | undefined;
  onDrawer: (tab: EditorUiState['tab']) => void;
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
  const options = obj ? 'object' : 'slide';
  /** A table's cell has the words' tools and the table's: the longest bar. */
  const inCell = useEditor((s) => s.cell !== undefined || !!s.cellRange);
  // Follow-up 0.17.0 item 2 (OBJECT_LOCK_ON): what the selection's locks refuse is disabled, not refused with a toast
  // (`lockRefusals`); Link…, Description… and brightness act on one object, the first selected. Off: nothing.
  const tools = useEditorTools();
  const grouping = slide && groupCommandFor(slide.objects, objectIds, tools);
  // One shape or picture, or a shape with its words (the shape is what turns over).
  const flipped =
    pairSelected(slide?.objects ?? [], objectIds)?.shape ?? (picked.length === 1 ? picked[0] : undefined);
  const flippable = flipped && !isLocked(flipped) && canFlip(flipped) ? flipped : undefined;
  const refused = lockRefusals(picked, tools);
  const firstHeld = !!picked[0] && userLockOf(picked[0], tools) === 'all';
  const noText = readOnly || !obj || obj.type !== 'text' || refused.content;
  useSlidePicks((s) => s.ids);
  const several = pickedSlides(p, slide?.id);
  /** What changes slides waits while the layouts are open. */
  const noSlides = deckLocked || h.layouts;
  const slideWord = several.length > 1 ? `${several.length} slides` : 'slide';
  const paint = usePaint();
  const guides = p.meta.guides ?? { x: [], y: [] };
  const setGuides = (g: typeof guides | undefined) =>
    change((q) => {
      const { guides: _was, ...meta } = q.meta;
      return { ...q, meta: g ? { ...meta, guides: g } : meta };
    });
  const newSlides: Entry[] = [
    {
      label: 'New slide',
      icon: 'plus',
      shortcut: fmtShortcut('M'),
      disabled: noSlides,
      onSelect: () => newSlideOf(),
    },
    {
      label: 'New slide with layout…',
      icon: 'slides',
      disabled: noSlides || h.allNotes,
      onSelect: () => pickLayout('new'),
    },
  ];
  const slides = p.sections.flatMap((sec) => sec.slides.map((s) => ({ s, sec })));
  const canMoveUp = !!slide && canShiftSlide(p, slide.id, -1);
  const canMoveDown = !!slide && canShiftSlide(p, slide.id, 1);
  const moveUnit = slide && stanzaSlides(p, slide.id).length > 1 ? 'stanza' : 'slide';
  const move = (by: -1 | 1) => {
    if (!slide) return;
    change((q) => shiftSlide(q, slide.id, by), { lockExempt: 'slide' });
  };
  /** Others start decks from it: it is not shown to an audience itself. */
  const template = isTemplate(p);
  const present = () => !template && app.present?.(p.id, slide?.id);
  // With accounts somebody else's editor neither archives nor deletes it.
  const access = useLibrary((s) => accessTo(s.data, 'presentations', p.id));
  const removes = mayManage(access);
  const accounts = useHasOwners();

  const menus: { name: string; items: () => Entry[] }[] = [
    {
      name: 'File',
      items: () => [
        ...(app.file?.(p, () => h.onTool('import')) ?? []).map(fromItem),
        LINE,
        { label: 'Share…', icon: 'users', onSelect: () => app.share?.(p.id) },
        {
          kind: 'submenu',
          label: 'Download',
          icon: 'download',
          items: (app.downloads?.(p.id) ?? []).map(fromItem) as ContextMenuEntry[],
        },
        ...(template ? [] : (app.keep?.(p.id) ?? []).map(fromItem)),
        LINE,
        { label: 'Rename', icon: 'edit', disabled: deckLocked, onSelect: () => title.current?.select() },
        { label: 'Version history', icon: 'history', disabled: !!h.closed, onSelect: h.onHistory },
        { label: 'Deck settings', icon: 'settings', onSelect: () => h.onDrawer('presentation') },
        ...(removes
          ? ([
              LINE,
              ...(accounts && !p.archived && !template
                ? ([
                    {
                      label: 'Archive',
                      icon: 'backup',
                      disabled: deckLocked,
                      onSelect: () => app.archive?.(p.id),
                    },
                  ] as Entry[])
                : []),
              {
                label: accounts ? 'Delete…' : 'Remove…',
                icon: 'trash',
                disabled: deckLocked,
                danger: true,
                onSelect: () => app.remove?.(p.id),
              },
            ] as Entry[])
          : []),
      ],
    },
    {
      name: 'Edit',
      items: () => [
        {
          label: 'Undo',
          icon: 'undo',
          shortcut: fmtShortcut('Z'),
          disabled: readOnly || !h.canUndo,
          onSelect: undo,
        },
        {
          label: 'Redo',
          icon: 'redo',
          shortcut: fmtShortcut('Y'),
          disabled: readOnly || !h.canRedo,
          onSelect: redo,
        },
        LINE,
        {
          label: 'Cut',
          icon: 'scissors',
          shortcut: fmtShortcut('X'),
          disabled: readOnly || !slide || (!!obj && refused.delete),
          onSelect: () => void (obj ? cutSelection() : cutSlideSelection()),
        },
        {
          label: 'Copy',
          icon: 'copy',
          shortcut: fmtShortcut('C'),
          disabled: !slide,
          onSelect: () => void (obj ? copySelection() : copySlideSelection()),
        },
        {
          label: 'Paste',
          icon: 'paste',
          shortcut: fmtShortcut('V'),
          disabled: readOnly,
          onSelect: () => h.onPaste(false),
        },
        {
          label: 'Paste as plain text',
          shortcut: fmtShortcut('V', { shift: true }),
          disabled: readOnly,
          onSelect: () => h.onPaste(true),
        },
        LINE,
        { label: 'Select all slides', disabled: h.layouts, onSelect: pickAllSlides },
        {
          label: 'Select all objects',
          disabled: !slide?.objects.length,
          onSelect: () =>
            slide &&
            selectObjects(
              slide.objects.flatMap((o) => (isBackdrop(slide, o) ? [] : [o.id])),
              slide.objects.at(-1)?.id,
            ),
        },
        {
          label: 'Duplicate',
          icon: 'copy',
          shortcut: fmtShortcut('D'),
          disabled: noObj,
          onSelect: () => duplicateSelection(),
        },
        {
          label: 'Delete',
          icon: 'trash',
          shortcut: 'Del',
          disabled: readOnly || (obj ? refused.delete : !h.onDeleteCountdown),
          onSelect: () => (obj ? deleteSelection() : h.onDeleteCountdown?.()),
        },
        LINE,
        { label: 'Find and replace…', icon: 'search', shortcut: fmtShortcut('F'), onSelect: h.onFind },
      ],
    },
    {
      name: 'View',
      items: () => [
        ...(template
          ? []
          : ([{ label: 'Present', icon: 'play', shortcut: 'F5', onSelect: present }, LINE] as Entry[])),
        {
          kind: 'submenu',
          label: 'Zoom',
          icon: 'search',
          items: [
            {
              label: 'Zoom in',
              icon: 'plus',
              shortcut: fmtShortcut('+', { alt: true }),
              onSelect: () => h.onZoom(zoomBy(h.zoom, 1)),
            },
            {
              label: 'Zoom out',
              icon: 'minus',
              shortcut: fmtShortcut('−', { alt: true }),
              onSelect: () => h.onZoom(zoomBy(h.zoom, -1)),
            },
            { kind: 'separator' },
            ...ZOOMS.map(([z, label]) => ({
              label,
              checked: zoomValue(h.zoom) === zoomValue(z),
              onSelect: () => h.onZoom(z),
            })),
          ],
        },
        { label: 'Grid of slides', icon: 'grid', checked: h.grid, disabled: h.layouts, onSelect: h.onGrid },
        {
          kind: 'submenu',
          label: 'Guides',
          disabled: deckLocked,
          items: [
            {
              label: 'Add vertical guide',
              disabled: guides.x.length >= 40,
              onSelect: () => setGuides({ ...guides, x: [...guides.x, free(guides.x, 960)] }),
            },
            {
              label: 'Add horizontal guide',
              disabled: guides.y.length >= 40,
              onSelect: () => setGuides({ ...guides, y: [...guides.y, free(guides.y, 540)] }),
            },
            {
              label: 'Remove all guides',
              disabled: !guides.x.length && !guides.y.length,
              onSelect: () => setGuides(undefined),
            },
          ],
        },
        {
          label: 'Speaker notes',
          icon: 'notes',
          shortcut: 'Alt+N',
          checked: h.notesOpen && !h.allNotes,
          disabled: h.allNotes,
          onSelect: h.onNotes,
        },
        { label: 'All notes on one page', checked: h.allNotes, onSelect: h.onAllNotes },
        { label: 'Comments', icon: 'message', checked: h.comments, onSelect: h.onComments },
        LINE,
        { label: 'Full screen', icon: 'maximize', onSelect: h.onFullScreen },
      ],
    },
    {
      name: 'Insert',
      items: () => [
        ...insertMenuLines({
          entries: h.inserts,
          disabled: !!h.insertBlocked || h.allNotes,
          act: h.onInsert,
          picker: h.picker,
        }),
        { label: 'Bible passage…', icon: 'book', disabled: noSlides, onSelect: () => h.onTool('bible') },
        { label: 'Song…', icon: 'music', disabled: noSlides, onSelect: () => h.onTool('song') },
        {
          label: 'Slides from a deck or file…',
          icon: 'import',
          disabled: noSlides,
          onSelect: () => h.onTool('find'),
        },
        LINE,
        {
          label: 'Special characters and emoji…',
          icon: 'omega',
          disabled: readOnly || !slide,
          onSelect: () => h.onTool('characters'),
        },
        {
          label: 'Link…',
          icon: 'link',
          shortcut: fmtShortcut('K'),
          disabled: noObj || firstHeld,
          onSelect: () => h.onTool('link'),
        },
        LINE,
        ...newSlides,
        {
          label: 'Slide numbers',
          icon: 'hash',
          checked: hasNumbers(p),
          disabled: deckLocked,
          onSelect: () => change((q) => setNumbers(q, !hasNumbers(q), slide)),
        },
      ],
    },
    {
      name: 'Format',
      items: () => [
        ...FORMATS.map(
          (f): Entry => ({ kind: 'submenu', label: f.name, disabled: noText, items: f.items() }),
        ),
        LINE,
        {
          label: 'Copy formatting',
          icon: 'paint',
          shortcut: fmtShortcut('C', { alt: true }),
          disabled: !obj,
          onSelect: copyLook,
        },
        {
          label: 'Paste formatting',
          shortcut: fmtShortcut('V', { alt: true }),
          disabled: noObj || !paint.copied || refused.content,
          onSelect: pasteLook,
        },
        LINE,
        {
          label: 'Image brightness and contrast',
          icon: 'image',
          disabled: obj?.type !== 'image' || userLockOf(obj, tools) === 'all',
          onSelect: () => {
            if (obj) openPanelSection(obj.id, 'content');
            h.onDrawer('object');
          },
        },
        {
          label: 'Description…',
          shortcut: fmtShortcut('Y', { alt: true }),
          disabled: noObj || firstHeld,
          onSelect: () => h.onTool('alt'),
        },
        LINE,
        { label: 'Format options', icon: 'sliders', disabled: !slide, onSelect: () => h.onDrawer(options) },
      ],
    },
    {
      name: 'Slide',
      items: () => [
        ...newSlides,
        {
          label: `Duplicate ${slideWord}`,
          icon: 'copy',
          disabled: noSlides || !slide,
          onSelect: () => duplicateSlides(several),
        },
        {
          label: `Delete ${slideWord}`,
          icon: 'trash',
          disabled: readOnly || noSlides || !slide || slides.length <= several.length,
          onSelect: () => deleteSlides(several),
        },
        {
          label: `Hide ${slideWord}`,
          icon: 'eyeOff',
          checked: !!slide?.hidden,
          disabled: readOnly || noSlides || !slide,
          onSelect: () => slide && skipSlides(several, !slide.hidden),
        },
        {
          label: `Move ${moveUnit} up`,
          icon: 'arrowUp',
          disabled: deckLocked || !canMoveUp,
          onSelect: () => move(-1),
        },
        {
          label: `Move ${moveUnit} down`,
          icon: 'arrowDown',
          disabled: deckLocked || !canMoveDown,
          onSelect: () => move(1),
        },
        LINE,
        {
          label: 'Apply layout…',
          icon: 'slides',
          disabled: !!h.insertBlocked || h.layouts || h.allNotes,
          onSelect: () => pickLayout('apply'),
        },
        { label: EDIT_LAYOUTS, icon: 'grid', disabled: noSlides, onSelect: () => editLayouts() },
        {
          label: 'Change background…',
          icon: 'bgLayer',
          disabled: readOnly || !slide,
          onSelect: h.onBackground,
        },
        { label: 'Change theme…', icon: 'theme', disabled: deckLocked, onSelect: () => h.onTool('look') },
        {
          label: 'Transition and motion',
          icon: 'motion',
          disabled: !slide || h.layouts,
          onSelect: () => h.onDrawer('motion'),
        },
        LINE,
        { label: 'Slide options', icon: 'sliders', disabled: !slide, onSelect: () => h.onDrawer('slide') },
      ],
    },
    {
      name: 'Arrange',
      items: () => [
        {
          kind: 'submenu',
          label: 'Order',
          icon: 'layers',
          disabled: noObj || refused.reorder,
          items: ORDERS.map(([to, label]) => ({
            label,
            icon: ORDER_ICON[to],
            shortcut: ORDER_KEY[to],
            onSelect: () => reorderSelection(to),
          })),
        },
        {
          kind: 'submenu',
          label: 'Align to slide',
          icon: 'arrange',
          disabled: noObj || refused.move,
          items: ALIGN.map(([to, label]) => ({
            label,
            icon: <BoxAlignIcon to={to} />,
            onSelect: () => alignSelection(to),
          })),
        },
        {
          kind: 'submenu',
          label: 'Space evenly',
          icon: 'spreadX',
          disabled: readOnly || !spreadable(slide?.objects ?? [], picked, tools),
          items: [
            { label: 'Left to right', icon: 'spreadX', onSelect: () => spreadSelection('x') },
            { label: 'Top to bottom', icon: 'spreadY', onSelect: () => spreadSelection('y') },
          ],
        },
        {
          kind: 'submenu',
          label: 'Rotate',
          icon: 'rotateRight',
          disabled: noObj || refused.move || picked.some((o) => isLocked(o)),
          items: [
            {
              label: 'Clockwise 90°',
              icon: 'rotateRight',
              disabled: picked.some((o) => o.type === 'shape' && !!o.table),
              onSelect: () => turnSelection(90),
            },
            {
              label: 'Counterclockwise 90°',
              icon: 'rotateLeft',
              disabled: picked.some((o) => o.type === 'shape' && !!o.table),
              onSelect: () => turnSelection(-90),
            },
            LINE as ContextMenuEntry,
            {
              label: 'Flip horizontal',
              icon: 'flipH',
              disabled: !flippable,
              onSelect: () =>
                flippable && slide && writeObject(slide.id, flippable.id, (x) => withFlip(x, 'h')),
            },
            {
              label: 'Flip vertical',
              icon: 'flipV',
              disabled: !flippable,
              onSelect: () =>
                flippable && slide && writeObject(slide.id, flippable.id, (x) => withFlip(x, 'v')),
            },
          ],
        },
        LINE,
        {
          label: 'Group',
          icon: 'group',
          shortcut: fmtShortcut('G'),
          disabled: readOnly || grouping !== 'group',
          onSelect: () => groupSelection(),
        },
        {
          label: grouping === 'takeOut' ? 'Take out of group' : 'Ungroup',
          shortcut: fmtShortcut('G', { shift: true }),
          disabled: readOnly || (grouping !== 'ungroup' && grouping !== 'takeOut'),
          onSelect: () => ungroupSelection(),
        },
      ],
    },
    {
      name: 'Tools',
      items: () => [
        {
          label: 'Next spelling mistake',
          shortcut: 'F7',
          disabled: h.layouts,
          onSelect: () => void nextMistake(),
        },
        {
          label: 'Mark spelling mistakes',
          checked: spellingOn(),
          onSelect: () => setSpelling(!spellingOn()),
        },
        LINE,
        {
          label: 'Keyboard shortcuts',
          icon: 'keyboard',
          shortcut: fmtShortcut('/'),
          onSelect: () => h.onTool('shortcuts'),
        },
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
              aria-label={template ? 'Template name' : 'Deck title'}
              className="gs-title"
              value={p.title}
              style={{ width: `${titleWidth(p.title)}ch` }}
              disabled={deckLocked}
              onChange={(e) => change((q) => ({ ...q, title: e.target.value }), 'pres:title')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !composing(e)) e.currentTarget.blur();
              }}
            />
            <HubSaidAround word={h.saveWord} off={h.saidOff} view={h.viewing}>
              <button
                type="button"
                className="gs-saved"
                aria-label={h.saveWord}
                disabled={!h.canSave}
                onClick={h.onSave}
                title={h.closed ? undefined : 'Changes are saved automatically'}
              >
                {h.saveWord.startsWith('Saved') && <Icon name="check" size={14} />}
                {h.saveWord}
              </button>
            </HubSaidAround>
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
          disabled={!!h.closed}
          onClick={h.onHistory}
        >
          <Icon name="history" size={20} />
        </button>
        <span className="gs-round-slot">
          <CommentsButton deckId={p.id} open={h.comments} onClick={h.onComments} icon />
        </span>
        {app.present && !template && (
          <span className="gs-present-split">
            <button type="button" className="gs-present" onClick={present}>
              <Icon name="play" size={16} />
              Present
            </button>
            <Menu
              label="Where to present"
              icon="chevronDown"
              align="right"
              items={app.presentItems?.(p.id, slide?.id) ?? []}
            />
          </span>
        )}
        {app.share && (
          <button type="button" className="gs-share primary" onClick={() => app.share?.(p.id)}>
            Share
          </button>
        )}
      </div>
      {!h.allNotes && (
        <div className={`gs-tools${inCell ? ' full' : ''}`} role="toolbar" aria-label="Tools">
          <LayoutMenu
            p={p}
            disabled={noSlides}
            icon
            onFind={() => h.onTool('find')}
            onLayouts={noSlides ? undefined : () => editLayouts()}
          />
          <span className="gs-sep" />
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !h.canUndo}
            onClick={() => undo()}
            title={`Undo (${fmtShortcut('Z')})`}
            aria-label="Undo"
          >
            <Icon name="undo" size={18} />
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !h.canRedo}
            onClick={() => redo()}
            title={`Redo (${fmtShortcut('Y')})`}
            aria-label="Redo"
          >
            <Icon name="redo" size={18} />
          </button>
          <button
            type="button"
            className={`small ghost${paint.paint ? ' on' : ''}`}
            disabled={noObj}
            aria-pressed={!!paint.paint}
            onClick={(e) => {
              // The second click of a double click keeps the look for more than one thing.
              if (e.detail > 1) startPaint(true);
              else if (paint.paint) stopPaint();
              else startPaint();
            }}
            title="Copy formatting to the next object you click. Double-click to apply it multiple times."
            aria-label="Paint format"
          >
            <Icon name="paint" size={18} />
          </button>
          <select
            aria-label="Canvas zoom"
            title="Zoom"
            value={zoomValue(h.zoom)}
            onChange={(e) => {
              h.onZoom(zoomOf(e.target.value));
              // The keys are the slide's again.
              e.target.blur();
            }}
          >
            {ZOOMS.map(([z, label]) => (
              <option key={label} value={zoomValue(z)}>
                {label}
              </option>
            ))}
          </select>
          <span className="gs-sep" />
          {h.island}
          <span className="gs-sep" />
          <ToolRow about={obj?.id}>
            {obj ? (
              <FloatingContextBar docked readOnly={readOnly} onToggleDrawer={() => h.onDrawer('object')} />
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
                <LayoutMenu
                  p={p}
                  disabled={!!h.insertBlocked || h.layouts}
                  apply
                  onLayouts={noSlides ? undefined : () => editLayouts()}
                />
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
                  disabled={noSlides}
                  onClick={() => h.onTool('bible')}
                >
                  Bible passage
                </button>
                <button
                  type="button"
                  className="small ghost"
                  disabled={noSlides}
                  onClick={() => h.onTool('song')}
                >
                  Song
                </button>
                <button
                  type="button"
                  className={`small ghost${h.drawer === 'motion' ? ' on' : ''}`}
                  aria-pressed={h.drawer === 'motion'}
                  disabled={!slide || h.layouts}
                  onClick={() => h.onDrawer('motion')}
                >
                  Motion
                </button>
              </>
            )}
          </ToolRow>
          {/* Always here: the panel of what is selected, or of the slide while nothing is. */}
          <button
            type="button"
            className={`small ghost gs-format${h.drawer === options ? ' on' : ''}`}
            aria-expanded={h.drawer === options}
            disabled={!slide}
            aria-label="Format options"
            title={
              obj
                ? 'Every setting of what is selected, in the panel'
                : 'Everything about this slide, in the panel'
            }
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => h.onDrawer(options)}
          >
            <Icon name="sliders" size={18} />
            <span>Format options</span>
          </button>
        </div>
      )}
    </div>
  );
}
