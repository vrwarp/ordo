import { DEFAULT_THEME, type ImageObject, type Presentation, type Slide, type Theme } from '@ordo/domain';
import { describe, expect, it, vi } from 'vitest';
import {
  type ContextMenuEntry,
  closeContextMenu,
  fmtAltShiftShortcut,
  installTouchLongPress,
  isContextMenuOpen,
  isEditableTarget,
  LONG_PRESS_MENU_MS,
  LONG_PRESS_MOVE_PX,
  normalizeContextMenuEntries,
  openContextMenu,
  scrollClosesMenu,
} from '../src/components/ContextMenu.tsx';
import { toolsOf } from '../src/views/editor/editorTools.ts';
import { insertEntries } from '../src/views/editor/insertKinds.ts';
import { newChart } from '../src/views/editor/ops/chart.ts';
import {
  buildCanvasContextMenu,
  buildSectionHeaderContextMenu,
  buildSlideCardContextMenu,
  buildTableRailContextMenu,
  type CanvasContextMenuArgs,
} from '../src/views/editor/editorContextMenu.ts';
import { pickCountdown, useCountdownPick } from '../src/views/editor/countdownPick.ts';
import { duplicateSection, newShape, newText } from '../src/views/editor/ops.ts';
import { newTable } from '../src/views/editor/ops/index.ts';

function noop() {}

function labels(entries: readonly ContextMenuEntry[]): string[] {
  return entries.map((e) => {
    if (e.kind === 'separator') return '---';
    if (e.kind === 'label') return `[${e.label}]`;
    if (e.kind === 'submenu') return `${e.label} >`;
    return e.label;
  });
}

function makeDeck(): { p: Presentation; slide: Slide; theme: Theme } {
  const theme: Theme = structuredClone(DEFAULT_THEME);
  const textObj = newText(theme);
  textObj.id = 'txt-1';
  textObj.text = 'Amazing Grace';
  const shapeObj = newShape('rect');
  shapeObj.id = 'shp-1';
  const imgObj: ImageObject = {
    id: 'img-1',
    type: 'image',
    box: { x: 100, y: 100, w: 600, h: 400, rotation: 0 },
    mediaId: 'med-img',
    fit: 'contain',
    opacity: 1,
    radius: 0,
  };
  const vidObj: ImageObject = {
    id: 'vid-1',
    type: 'image',
    box: { x: 100, y: 100, w: 600, h: 400, rotation: 0 },
    mediaId: 'med-vid',
    fit: 'contain',
    opacity: 1,
    radius: 0,
    play: { mediaId: 'med-vid', start: 'auto', loop: false, muted: false, onEnd: 'hold' },
  };
  const tableObj = newTable(theme, { rows: 3, cols: 3 });
  tableObj.id = 'tbl-1';

  const slide: Slide = {
    id: 'sl-1',
    objects: [textObj, shapeObj, imgObj, vidObj, tableObj],
  };

  const p: Presentation = {
    id: 'pres-1',
    rev: 1,
    title: 'Test Deck',
    kind: 'slides',
    themeId: theme.id,
    meta: { tags: [] },
    sections: [
      { id: 'sec-1', label: 'Verse 1', short: 'V1', slides: [slide] },
      { id: 'sec-2', label: 'Chorus', short: 'C', slides: [{ id: 'sl-2', objects: [] }] },
    ],
    arrangements: [],
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  return { p, slide, theme };
}

function makeCanvasArgs(overrides: Partial<CanvasContextMenuArgs> = {}): CanvasContextMenuArgs {
  const { p, slide, theme } = makeDeck();
  return {
    p,
    slide,
    theme,
    readOnly: false,
    objectIds: [],
    mediaLookup: (id) =>
      id === 'med-vid'
        ? ({
            id,
            kind: 'video',
            name: 'clip.mp4',
            state: 'ready',
            size: 100,
            createdAt: 0,
            updatedAt: 0,
          } as never)
        : ({
            id,
            kind: 'image',
            name: 'pic.png',
            state: 'ready',
            size: 100,
            createdAt: 0,
            updatedAt: 0,
          } as never),
    onPaste: noop,
    onEditText: noop,
    onOpenInspector: noop,
    onOpenBackgroundPicker: noop,
    onOpenImagePicker: noop,
    onOpenVideoPicker: noop,
    onReplacePicture: noop,
    onReplaceVideo: noop,
    onAddObject: noop,
    ...overrides,
  };
}

describe('ContextMenu foundation', () => {
  it('normalizeContextMenuEntries strips leading, trailing, duplicate separators, falsy entries, and empty submenus', () => {
    const out = normalizeContextMenuEntries([
      false,
      null,
      undefined,
      { kind: 'separator' },
      { label: 'First', onSelect: noop },
      { kind: 'separator' },
      { kind: 'separator' },
      { kind: 'submenu', label: 'Empty Sub', items: [] },
      {
        kind: 'submenu',
        label: 'Valid Sub',
        items: [{ kind: 'separator' }, { label: 'Child', onSelect: noop }, { kind: 'separator' }],
      },
      { kind: 'separator' },
      { label: 'Last', onSelect: noop },
      { kind: 'separator' },
    ]);

    expect(labels(out)).toEqual(['First', '---', 'Valid Sub >', '---', 'Last']);
    const sub = out[2];
    expect(sub?.kind).toBe('submenu');
    if (sub?.kind === 'submenu') {
      expect(labels(sub.items)).toEqual(['Child']);
    }
  });

  it('isEditableTarget detects native inputs and contenteditable elements', () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(
      true,
    );
    expect(
      isEditableTarget({
        tagName: 'SPAN',
        closest: (sel: string) => (sel === '[contenteditable="true"]' ? {} : null),
      } as unknown as EventTarget),
    ).toBe(true);
  });

  it('openContextMenu respects Shift+Right-Click and editable targets', () => {
    closeContextMenu();
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();

    // Shift+Right-Click falls back to browser menu
    expect(
      openContextMenu(
        {
          shiftKey: true,
          target: { tagName: 'DIV' },
          clientX: 10,
          clientY: 20,
          preventDefault,
          stopPropagation,
        } as never,
        [{ label: 'Action', onSelect: noop }],
      ),
    ).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();

    // Editable target falls back unless allowInField is set
    expect(
      openContextMenu(
        {
          shiftKey: false,
          target: { tagName: 'INPUT' },
          clientX: 10,
          clientY: 20,
          preventDefault,
          stopPropagation,
        } as never,
        [{ label: 'Action', onSelect: noop }],
      ),
    ).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();

    // Empty menu does not hijack right-click
    expect(
      openContextMenu(
        {
          shiftKey: false,
          target: { tagName: 'DIV' },
          clientX: 10,
          clientY: 20,
          preventDefault,
          stopPropagation,
        } as never,
        [{ kind: 'separator' }],
      ),
    ).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();

    // Normal target opens menu and prevents default
    expect(
      openContextMenu(
        {
          shiftKey: false,
          target: { tagName: 'DIV' },
          clientX: 10,
          clientY: 20,
          preventDefault,
          stopPropagation,
        } as never,
        [{ label: 'Action', onSelect: noop }],
      ),
    ).toBe(true);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    closeContextMenu();
  });
});

describe('Editor context menu builders', () => {
  it('builds empty canvas menu with Paste, Insert submenu, and Slide actions', () => {
    const entries = buildCanvasContextMenu(makeCanvasArgs({ objectIds: [] }));
    const l = labels(entries);
    expect(l).toContain('Paste');
    expect(l).toContain('Paste as plain text');
    expect(l).toContain('Insert >');
    expect(l).toContain('Slide background…');
    expect(l).toContain('Duplicate slide');
    expect(l).toContain('Select all objects');
    expect(l.slice(-3)).toEqual(['Open the Slide panel', '---', 'Delete slide']);
  });

  it('offers to clear a background only when the slide has one of its own', () => {
    const { p, slide } = makeDeck();
    const at = (own: string | undefined, all: string | undefined) =>
      labels(
        buildCanvasContextMenu(
          makeCanvasArgs({
            p: { ...p, backgroundMediaId: all },
            slide: { ...slide, backgroundMediaId: own },
            objectIds: [],
          }),
        ),
      );
    // The presentation's default shows, and there is nothing of the slide's to clear.
    expect(at(undefined, 'bg')).not.toContain('Use the default background');
    expect(at(undefined, 'bg')).not.toContain('No background');
    expect(at('own', 'bg')).toContain('Use the default background');
    expect(at('own', undefined)).toContain('No background');
  });

  it('opens the Object inspector when Countdown settings is chosen from the empty-canvas menu', () => {
    const { p, slide } = makeDeck();
    const onOpenInspector = vi.fn();
    pickCountdown(undefined);
    const entries = buildCanvasContextMenu(
      makeCanvasArgs({
        p,
        slide: { ...slide, backgroundMediaId: 'med-cd' },
        objectIds: [],
        mediaLookup: (id) =>
          id === 'med-cd'
            ? ({
                id,
                kind: 'video',
                name: 'Countdown',
                state: 'ready',
                size: 0,
                countdown: { v: 1, scene: 'line', seed: 1, lengthMs: 60_000 },
              } as never)
            : undefined,
        onOpenInspector,
      }),
    );
    const item = entries.find((e) => !e.kind && e.label === 'Countdown settings');
    expect(item).toBeTruthy();
    if (!item || item.kind) throw new Error('Countdown settings missing');
    item.onSelect();
    expect(useCountdownPick.getState().slideId).toBe(slide.id);
    expect(onOpenInspector).toHaveBeenCalledWith('object');
    pickCountdown(undefined);
  });

  it('with the Insert surface on, the empty-canvas Insert submenu is the registry, through the shared insert path', () => {
    // Review finding ux-2: one list of Insert entries everywhere (insertKinds.ts), each through the island's insert
    // (visible centre, lyric and stage-text rules, the lock read at call time), never the 0.14.0 add.
    const acted: string[] = [];
    const added: unknown[] = [];
    // 0.15.0's registry (0.18 ET7's PROGRESS_CHART_ONLY_ON off: both Progress paths).
    const tools = toolsOf({
      insert: true,
      wordart: true,
      shapes: true,
      effects: true,
      charts: true,
      progressChartOnly: false,
      // ed1 TEXT_EFFECTS_MENU_ON off (injected; 0.16.0 ships it on and WordArt leaves Insert, pinned below).
      options: { textEffectsMenu: false },
    });
    const entries = buildCanvasContextMenu(
      makeCanvasArgs({
        objectIds: [],
        onAddObject: (o) => added.push(o),
        insert: { entries: insertEntries(tools), act: (k) => acted.push(k) },
      }),
    );
    const sub = entries.find((e) => e.kind === 'submenu' && e.label === 'Insert');
    if (sub?.kind !== 'submenu') throw new Error('no Insert submenu');
    expect(labels(sub.items)).toEqual(
      insertEntries(tools).map((k) => k.paletteTitle.replace(/^Insert: /, '')),
    );
    expect(labels(sub.items)).toEqual([
      'Text',
      'Image…',
      'Video…',
      'Shape…',
      'Line…',
      'Table…',
      'WordArt…',
      'Progress…',
      'Chart…',
      'Countdown…',
      'QR code…',
      'Sound…',
    ]);
    // With a picker (Decks' and Booth's editor): the Insert menu's own lines, its galleries beside the menu.
    const withPicker = buildCanvasContextMenu(
      makeCanvasArgs({
        objectIds: [],
        decks: true,
        insert: { entries: insertEntries(tools), act: () => {}, picker: (id) => id },
      }),
    );
    const insert = withPicker.find((e) => e.kind === 'submenu' && e.label === 'Insert');
    if (insert?.kind !== 'submenu') throw new Error('no Insert submenu');
    expect(insert.items.flatMap((e) => (e.kind === 'flyout' ? [e.label] : []))).toEqual([
      'Shape',
      'Line',
      'Table',
      'Chart',
    ]);
    const said = (es: typeof insert.items) => es.flatMap((e) => ('label' in e ? [e.label] : []));
    expect(said(insert.items)).toHaveLength(insertEntries(tools).length);
    expect(said(withPicker)).toContain('Format options');
    for (const item of sub.items) if (item.kind === undefined || item.kind === 'item') item.onSelect();
    expect(acted).toEqual(insertEntries(tools).map((k) => k.id));
    expect(added).toEqual([]);
    // The build's (TEXT_EFFECTS_MENU_ON on in 0.16.0): the same registry without WordArt (it is in the text bar's
    // Effects menu).
    const built = toolsOf({ ...tools, options: undefined });
    expect(insertEntries(built).map((k) => k.paletteTitle.replace(/^Insert: /, ''))).toEqual(
      labels(sub.items).filter((l) => l !== 'WordArt…'),
    );
  });

  it("with the Insert surface off, the empty-canvas Insert submenu is 0.14.0's", () => {
    const entries = buildCanvasContextMenu(makeCanvasArgs({ objectIds: [] }));
    const sub = entries.find((e) => e.kind === 'submenu' && e.label === 'Insert');
    if (sub?.kind !== 'submenu') throw new Error('no Insert submenu');
    expect(labels(sub.items)).toEqual([
      'Text box',
      'Image…',
      'Video…',
      '---',
      'Rectangle',
      'Oval',
      'Line',
      '---',
      'Table (3×3)',
    ]);
  });

  it('builds text object menu with Edit text, Screen placement, Contrast, Align, Arrange, Delete', () => {
    const entries = buildCanvasContextMenu(makeCanvasArgs({ objectIds: ['txt-1'], primaryId: 'txt-1' }));
    const l = labels(entries);
    expect(l[0]).toBe('Edit text');
    expect(l).toContain('Screen placement >');
    expect(l).toContain('Contrast >');
    expect(l).toContain('Align to slide >');
    expect(l).toContain('Arrange >');
    expect(l[l.length - 1]).toBe('Delete');
  });

  it('builds the picture menu with Crop, Replace picture, Crop to shape, Fit, Flip', () => {
    const entries = buildCanvasContextMenu(makeCanvasArgs({ objectIds: ['img-1'], primaryId: 'img-1' }));
    const l = labels(entries);
    expect(l).toContain('Crop');
    expect(l).toContain('Replace image…');
    expect(l).toContain('Crop to shape >');
    expect(l).toContain('Fit >');
    expect(l).toContain('Flip >');
    expect(l).not.toContain('Playback >');
  });

  it('offers Flip and Change shape on a plain shape, never on a chart (review finding ux-3)', () => {
    const plain = labels(
      buildCanvasContextMenu(makeCanvasArgs({ objectIds: ['shp-1'], primaryId: 'shp-1', shapes: true })),
    );
    expect(plain).toContain('Flip >');
    // Its gallery, not three names (`flyout`).
    expect(plain).toContain('Change shape');
    const base = makeCanvasArgs({ shapes: true });
    const chart = {
      ...newChart(
        'column',
        { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } },
        'Inter',
      ),
      id: 'chart-1',
    };
    const slide = { ...base.slide, objects: [...base.slide.objects, chart] };
    const l = labels(
      buildCanvasContextMenu({ ...base, slide, objectIds: ['chart-1'], primaryId: 'chart-1' }),
    );
    expect(l).not.toContain('Flip >');
    expect(l).not.toContain('Change shape >');
    expect(l).toContain('Arrange >');
  });

  it('builds video menu with Replace video, Use poster only, and Playback submenu', () => {
    const entries = buildCanvasContextMenu(makeCanvasArgs({ objectIds: ['vid-1'], primaryId: 'vid-1' }));
    const l = labels(entries);
    expect(l).toContain('Replace video…');
    expect(l).toContain('Use poster only');
    expect(l).toContain('Playback >');
    expect(l).not.toContain('Crop');
  });

  it('a picture showing the poster of a video that does not play has the picture entries, and offers to play it', () => {
    const base = makeCanvasArgs({ objectIds: ['vid-1'], primaryId: 'vid-1' });
    const still = base.slide.objects.map((o) =>
      o.id === 'vid-1' && o.type === 'image' ? { ...o, play: undefined } : o,
    );
    const l = labels(buildCanvasContextMenu({ ...base, slide: { ...base.slide, objects: still } }));
    expect(l).toContain('Crop');
    expect(l).toContain('Replace image…');
    expect(l).toContain('Play the video in the slide');
    expect(l).not.toContain('Replace video…');
    expect(l).not.toContain('Playback >');
  });

  it('builds table cell menu and whole-table menu distinctly', () => {
    const cellEntries = buildCanvasContextMenu(
      makeCanvasArgs({ objectIds: ['tbl-1'], primaryId: 'tbl-1', cell: 0 }),
    );
    const cellLabels = labels(cellEntries);
    expect(cellLabels).toContain('Cut cell');
    expect(cellLabels).toContain('Copy cell');
    expect(cellLabels).toContain('Insert >');
    expect(cellLabels).toContain('Table options >');
    expect(cellLabels).toContain('Select entire table');

    const wholeEntries = buildCanvasContextMenu(makeCanvasArgs({ objectIds: ['tbl-1'], primaryId: 'tbl-1' }));
    const wholeLabels = labels(wholeEntries);
    expect(wholeLabels).toContain('Cut table');
    expect(wholeLabels).toContain('Header row');
    expect(wholeLabels).toContain('Banded rows');
    expect(wholeLabels).toContain('Delete table');
  });

  it('builds multi-select menu with count label and disables edits in readOnly mode', () => {
    const entries = buildCanvasContextMenu(
      makeCanvasArgs({ objectIds: ['txt-1', 'shp-1'], primaryId: 'txt-1', readOnly: true }),
    );
    const l = labels(entries);
    expect(l[0]).toBe('[2 objects selected]');
    const cut = entries.find((e) => e.kind !== 'separator' && e.kind !== 'label' && e.label === 'Cut');
    expect(cut && 'disabled' in cut ? cut.disabled : false).toBe(true);
  });

  it('builds table rail context menus with boundary disabled states', () => {
    const { slide } = makeDeck();
    const tbl = slide.objects.find((o) => o.id === 'tbl-1')!;
    expect(tbl.type).toBe('shape');
    if (tbl.type !== 'shape') return;

    const row0 = buildTableRailContextMenu({ o: tbl, axis: 'row', index: 0, readOnly: false });
    expect(labels(row0)[0]).toBe('[Row 1]');
    const moveUp = row0.find(
      (e) => e.kind !== 'separator' && e.kind !== 'label' && e.label === 'Move row up',
    );
    expect(moveUp && 'disabled' in moveUp ? moveUp.disabled : false).toBe(true);

    const col2 = buildTableRailContextMenu({ o: tbl, axis: 'col', index: 2, readOnly: false });
    expect(labels(col2)[0]).toBe('[Column 3]');
    const moveRight = col2.find(
      (e) => e.kind !== 'separator' && e.kind !== 'label' && e.label === 'Move column right',
    );
    expect(moveRight && 'disabled' in moveRight ? moveRight.disabled : false).toBe(true);
  });

  it('builds slide card and section header context menus', () => {
    const { p, slide } = makeDeck();
    const slideWithOverride: Slide = { ...slide, overrides: ['box'] };
    const cardMenu = buildSlideCardContextMenu({
      slide: slideWithOverride,
      p,
      readOnly: false,
      onCopy: noop,
      onCut: noop,
      onPaste: noop,
      onDuplicate: noop,
      onNewLike: noop,
      onToggleHidden: noop,
      onResetToTheme: noop,
      onDelete: noop,
    });
    expect(labels(cardMenu)).toContain('Reset to theme');
    expect(labels(cardMenu)).toContain('Hide slide');
    // Several slides selected: the words say how many, and what is for one slide only is left out.
    const many = labels(
      buildSlideCardContextMenu({
        slide: slideWithOverride,
        p,
        readOnly: false,
        count: 3,
        onCopy: noop,
        onCut: noop,
        onPaste: noop,
        onDuplicate: noop,
        onNewLike: noop,
        onToggleHidden: noop,
        onMoveUp: noop,
        onResetToTheme: noop,
        onDelete: noop,
      }),
    );
    expect(many).toEqual(expect.arrayContaining(['Copy 3 slides', 'Hide 3 slides', 'Delete 3 slides']));
    for (const one of ['Move slide up', 'New slide like this', 'Reset to theme'])
      expect(many).not.toContain(one);
    // B4: 'Split reveal into slides' only when the panel passes it (SONG_TOOLS_ON and steps to make).
    expect(labels(cardMenu)).not.toContain('Split reveal into slides');
    const revealMenu = buildSlideCardContextMenu({
      slide,
      p,
      readOnly: false,
      onCopy: noop,
      onCut: noop,
      onPaste: noop,
      onDuplicate: noop,
      onNewLike: noop,
      onToggleHidden: noop,
      onSplitReveal: noop,
      onDelete: noop,
    });
    expect(labels(revealMenu)).toContain('Split reveal into slides');

    const secMenu = buildSectionHeaderContextMenu({
      section: p.sections[0]!,
      index: 0,
      readOnly: false,
      onAddSlide: noop,
      onDuplicateSection: noop,
      onRename: noop,
      onMoveDown: noop,
      onDelete: noop,
    });
    expect(labels(secMenu)).toEqual([
      'Add slide',
      'Duplicate section',
      'Rename section',
      '---',
      'Move section down',
      '---',
      'Delete section…',
    ]);
  });
});

describe('Lock in the canvas menus (OBJECT_LOCK_ON, follow-up 0.17.0 item 2)', () => {
  const LOCK_ON = { tools018: { objectLock: true } };
  /** The canvas args with `lock` set on the given objects of the test slide. */
  function lockedArgs(
    objectIds: string[],
    locks: Record<string, 'all' | 'position' | 'none'> = {},
    extra: Partial<CanvasContextMenuArgs> = LOCK_ON,
  ): CanvasContextMenuArgs {
    const base = makeCanvasArgs();
    const slide = {
      ...base.slide,
      objects: base.slide.objects.map((o) => (locks[o.id] ? { ...o, lock: locks[o.id] } : o)),
    };
    return { ...base, slide, objectIds, primaryId: objectIds[0], ...extra };
  }
  const find = (entries: readonly ContextMenuEntry[], label: string) =>
    entries.find((e) => e.kind !== 'separator' && e.kind !== 'label' && e.label === label);
  const enabled = (entries: readonly ContextMenuEntry[], label: string) => {
    const e = find(entries, label);
    return !!e && e.kind !== 'separator' && e.kind !== 'label' && !e.disabled;
  };
  const hint = fmtAltShiftShortcut('L');

  it('every per-type menu and the multi-select block has a Lock submenu: Lock (with its hint), Lock position only', () => {
    for (const ids of [['txt-1'], ['shp-1'], ['img-1'], ['vid-1'], ['tbl-1'], ['txt-1', 'shp-1']]) {
      const m = buildCanvasContextMenu(lockedArgs(ids));
      const lock = find(m, 'Lock');
      expect(lock?.kind, ids.join()).toBe('submenu');
      if (lock?.kind !== 'submenu') continue;
      expect(labels(lock.items), ids.join()).toEqual(['Lock', 'Lock position only']);
      expect((lock.items[0] as { shortcut?: string }).shortcut).toBe(hint);
      // Before the inspector entry.
      const at = labels(m).indexOf('Lock >');
      expect(labels(m)[at + 1], ids.join()).toMatch(/^Open /);
      expect(enabled(m, 'Delete') || enabled(m, 'Delete table') || enabled(m, 'Delete 2 objects')).toBe(true);
    }
  });

  it('a Lock: "Unlock" with the hint; Delete, Cut, Arrange, Align and the edit items disabled; Copy and Duplicate kept', () => {
    for (const id of ['txt-1', 'shp-1', 'img-1', 'tbl-1']) {
      const m = buildCanvasContextMenu(lockedArgs([id], { [id]: 'all' }));
      expect(find(m, 'Lock'), id).toBeUndefined();
      const un = find(m, 'Unlock');
      expect(un && un.kind !== 'separator' && un.kind !== 'label' && !un.disabled, id).toBe(true);
      expect((un as { shortcut?: string }).shortcut).toBe(hint);
      for (const label of ['Delete', 'Delete table', 'Cut', 'Cut table', 'Arrange', 'Align to slide'])
        if (find(m, label)) expect(enabled(m, label), `${id} ${label}`).toBe(false);
      for (const label of ['Edit text', 'Crop', 'Replace image…', 'Screen placement', 'Contrast'])
        if (find(m, label)) expect(enabled(m, label), `${id} ${label}`).toBe(false);
      expect(enabled(m, 'Copy') || enabled(m, 'Copy table'), id).toBe(true);
      expect(enabled(m, 'Duplicate') || enabled(m, 'Duplicate table'), id).toBe(true);
    }
    expect(find(buildCanvasContextMenu(lockedArgs(['txt-1'], { 'txt-1': 'all' })), 'Edit text')).toBeTruthy();
  });

  it('Lock position only: Delete, Cut, Align, Screen placement and Flip disabled; Arrange and the content kept', () => {
    const t = buildCanvasContextMenu(lockedArgs(['txt-1'], { 'txt-1': 'position' }));
    for (const label of ['Delete', 'Cut', 'Align to slide', 'Screen placement'])
      expect(enabled(t, label), label).toBe(false);
    for (const label of ['Arrange', 'Edit text', 'Contrast', 'Copy', 'Duplicate', 'Unlock'])
      expect(enabled(t, label), label).toBe(true);
    const i = buildCanvasContextMenu(lockedArgs(['img-1'], { 'img-1': 'position' }));
    expect(enabled(i, 'Flip')).toBe(false);
    expect(enabled(i, 'Crop')).toBe(true);
    expect(enabled(i, 'Replace image…')).toBe(true);
  });

  it('a mixed selection keeps its actions (they act on the unlocked members) and offers Lock; all locked, Unlock', () => {
    const mixed = buildCanvasContextMenu(lockedArgs(['txt-1', 'shp-1'], { 'txt-1': 'all' }));
    expect(enabled(mixed, 'Delete 2 objects')).toBe(true);
    expect(find(mixed, 'Lock')?.kind).toBe('submenu');
    const all = buildCanvasContextMenu(
      lockedArgs(['txt-1', 'shp-1'], { 'txt-1': 'all', 'shp-1': 'position' }),
    );
    expect(enabled(all, 'Unlock')).toBe(true);
    expect(enabled(all, 'Delete 2 objects')).toBe(false);
  });

  it('read-only: the Lock entries are there, disabled', () => {
    const m = buildCanvasContextMenu(lockedArgs(['shp-1'], {}, { ...LOCK_ON, readOnly: true }));
    const lock = find(m, 'Lock');
    expect(lock?.kind === 'submenu' && lock.disabled).toBe(true);
  });

  it('the empty-canvas menu has "Unlock background" when the slide has a locked imported background picture', () => {
    const origin = { src: 'pptx' as const, role: 'bg' as const };
    const base = makeCanvasArgs();
    const picture = base.slide.objects.find((o) => o.type === 'image')!;
    const bgPic = { ...picture, id: 'bg-1', origin };
    const withBg = { ...base, slide: { ...base.slide, objects: [bgPic, ...base.slide.objects] } };
    // A plain colour is changed in the Background section, not unlocked.
    const bgRect = { ...newShape('rect'), id: 'bg-1', origin };
    const plain = { ...base, slide: { ...base.slide, objects: [bgRect, ...base.slide.objects] } };
    expect(labels(buildCanvasContextMenu({ ...plain, ...LOCK_ON }))).not.toContain('Unlock background');
    expect(labels(buildCanvasContextMenu({ ...withBg, ...LOCK_ON }))).toContain('Unlock background');
    // An unlocked one ('none'), no imported background, or the switch off: none.
    const open = { ...withBg, slide: { ...withBg.slide, objects: [{ ...bgPic, lock: 'none' as const }] } };
    expect(labels(buildCanvasContextMenu({ ...open, ...LOCK_ON }))).not.toContain('Unlock background');
    expect(labels(buildCanvasContextMenu({ ...base, ...LOCK_ON }))).not.toContain('Unlock background');
    expect(labels(buildCanvasContextMenu(withBg))).not.toContain('Unlock background');
  });

  it('off: no Lock, Unlock or Unlock background item, and the menus as before', () => {
    for (const ids of [['txt-1'], ['img-1'], ['tbl-1'], ['txt-1', 'shp-1']]) {
      const on = { tools018: { objectLock: false } };
      const locked = buildCanvasContextMenu(lockedArgs(ids, { [ids[0]!]: 'all' }, on));
      expect(labels(locked)).toEqual(labels(buildCanvasContextMenu(lockedArgs(ids, {}, {}))));
      expect(labels(locked)).not.toContain('Unlock');
      expect(labels(locked)).not.toContain('Lock >');
      expect(enabled(locked, 'Copy') || enabled(locked, 'Copy table')).toBe(true);
    }
  });
});

describe('duplicateSection', () => {
  it('clones a section with fresh section, slide, and object IDs right after the original', () => {
    const { p } = makeDeck();
    const origSec = p.sections[0]!;
    const origSlide = origSec.slides[0]!;
    const next = duplicateSection(p, origSec.id);

    expect(next.sections.length).toBe(p.sections.length + 1);
    const cloned = next.sections[1]!;
    expect(cloned.id).not.toBe(origSec.id);
    expect(cloned.label).toBe(`${origSec.label} copy`);
    expect(cloned.slides.length).toBe(origSec.slides.length);
    expect(cloned.slides[0]!.id).not.toBe(origSlide.id);
    expect(cloned.slides[0]!.objects[0]!.id).not.toBe(origSlide.objects[0]!.id);
  });
});

describe('installTouchLongPress', () => {
  function makeMockDoc() {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const doc = {
      defaultView: null,
      body: { classList: { contains: () => false } },
      activeElement: null,
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
      emit: (type: string, ev: unknown) => {
        for (const fn of [...(listeners.get(type) ?? [])]) fn(ev);
      },
    };
    return doc;
  }

  it('dispatches a bubbling contextmenu event after LONG_PRESS_MENU_MS on touch hold', () => {
    vi.useFakeTimers();
    const origMouseEvent = globalThis.MouseEvent;
    globalThis.MouseEvent = class MockMouseEvent {
      type: string;
      clientX: number;
      clientY: number;
      defaultPrevented = false;
      constructor(type: string, init?: { clientX?: number; clientY?: number }) {
        this.type = type;
        this.clientX = init?.clientX ?? 0;
        this.clientY = init?.clientY ?? 0;
      }
      preventDefault() {
        this.defaultPrevented = true;
      }
    } as unknown as typeof MouseEvent;

    try {
      const doc = makeMockDoc();
      const uninstall = installTouchLongPress(doc as unknown as Document);
      const dispatched: unknown[] = [];
      const target = {
        tagName: 'DIV',
        closest: () => null,
        dispatchEvent: (ev: { preventDefault: () => void }) => {
          dispatched.push(ev);
          ev.preventDefault();
          return false;
        },
      };

      doc.emit('pointerdown', {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 120,
        clientY: 240,
        target,
      });

      vi.advanceTimersByTime(LONG_PRESS_MENU_MS - 10);
      expect(dispatched).toHaveLength(0);

      vi.advanceTimersByTime(20);
      expect(dispatched).toHaveLength(1);
      expect((dispatched[0] as { type: string; clientX: number; clientY: number }).type).toBe('contextmenu');
      expect((dispatched[0] as { clientX: number }).clientX).toBe(120);
      expect((dispatched[0] as { clientY: number }).clientY).toBe(240);

      // Trailing click is swallowed
      const clickEv = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
      doc.emit('click', clickEv);
      expect(clickEv.preventDefault).toHaveBeenCalledTimes(1);

      // A new touch right after a long press is a tap of its own: its click goes through.
      const touch = { pointerType: 'touch', isPrimary: true, pointerId: 2, clientX: 9, clientY: 9, target };
      doc.emit('pointerdown', touch);
      vi.advanceTimersByTime(LONG_PRESS_MENU_MS + 10);
      expect(dispatched).toHaveLength(2);
      doc.emit('pointerup', touch);
      doc.emit('pointerdown', { ...touch, pointerId: 3 });
      doc.emit('pointerup', { ...touch, pointerId: 3 });
      const tap = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
      doc.emit('click', tap);
      expect(tap.preventDefault).not.toHaveBeenCalled();

      uninstall();
    } finally {
      globalThis.MouseEvent = origMouseEvent;
      vi.useRealTimers();
    }
  });

  /** A finger pressed at `at` whose long press was made (the timer fired) before its next event was handled. */
  function lateFinger(act: (doc: ReturnType<typeof makeMockDoc>) => void) {
    vi.useFakeTimers();
    const origMouseEvent = globalThis.MouseEvent;
    globalThis.MouseEvent = class {
      type: string;
      clientX = 120;
      clientY = 240;
      defaultPrevented = false;
      target = null;
      constructor(type: string) {
        this.type = type;
      }
      preventDefault() {
        this.defaultPrevented = true;
      }
      stopPropagation() {}
    } as unknown as typeof MouseEvent;
    try {
      const doc = makeMockDoc();
      const uninstall = installTouchLongPress(doc as unknown as Document);
      const onSelect = vi.fn();
      const target = {
        tagName: 'DIV',
        closest: () => null,
        dispatchEvent: (ev: MouseEvent) => !openContextMenu(ev, [{ label: 'Cut', onSelect }]),
      };
      doc.emit('pointerdown', {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: 120,
        clientY: 240,
        timeStamp: 1000,
        target,
      });
      vi.advanceTimersByTime(LONG_PRESS_MENU_MS + 10);
      expect(isContextMenuOpen()).toBe(true);
      act(doc);
      const open = isContextMenuOpen();
      const click = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
      doc.emit('click', click);
      uninstall();
      return { open, clickSwallowed: click.preventDefault.mock.calls.length > 0 };
    } finally {
      closeContextMenu();
      globalThis.MouseEvent = origMouseEvent;
      vi.useRealTimers();
    }
  }

  it('takes its menu back when the finger had lifted sooner than the hold (a tap on a busy page)', () => {
    const tap = lateFinger((doc) => doc.emit('pointerup', { pointerId: 1, timeStamp: 1004 }));
    expect(tap).toEqual({ open: false, clickSwallowed: false });
  });

  it('takes its menu back when the finger had moved off sooner than the hold (a swipe on a busy page)', () => {
    const swipe = lateFinger((doc) =>
      doc.emit('pointermove', { pointerId: 1, clientX: 120, clientY: 300, timeStamp: 1040 }),
    );
    expect(swipe.open).toBe(false);
  });

  it('keeps its menu when the finger was held: lifted or moved after the hold, or moved a little before it', () => {
    const up = { pointerId: 1, timeStamp: 1000 + LONG_PRESS_MENU_MS + 20 };
    expect(lateFinger((doc) => doc.emit('pointerup', up))).toEqual({ open: true, clickSwallowed: true });
    const held = lateFinger((doc) => {
      doc.emit('pointermove', { pointerId: 1, clientX: 123, clientY: 240, timeStamp: 1100 });
      doc.emit('pointermove', { pointerId: 1, clientX: 120, clientY: 300, timeStamp: up.timeStamp });
      doc.emit('pointerup', { ...up, timeStamp: up.timeStamp + 40 });
    });
    expect(held.open).toBe(true);
  });

  it('cancels on movement beyond LONG_PRESS_MOVE_PX, ignores mouse, and ignores [data-sort-handle]', () => {
    vi.useFakeTimers();
    const doc = makeMockDoc();
    const uninstall = installTouchLongPress(doc as unknown as Document);
    const dispatchEvent = vi.fn();

    // Movement cancels
    const normalTarget = { tagName: 'DIV', closest: () => null, dispatchEvent };
    doc.emit('pointerdown', {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 2,
      clientX: 50,
      clientY: 50,
      target: normalTarget,
    });
    doc.emit('pointermove', {
      pointerId: 2,
      clientX: 50 + LONG_PRESS_MOVE_PX + 5,
      clientY: 50,
    });
    vi.advanceTimersByTime(LONG_PRESS_MENU_MS + 50);
    expect(dispatchEvent).not.toHaveBeenCalled();

    // Mouse pointer ignored
    doc.emit('pointerdown', {
      pointerType: 'mouse',
      isPrimary: true,
      pointerId: 3,
      clientX: 50,
      clientY: 50,
      target: normalTarget,
    });
    vi.advanceTimersByTime(LONG_PRESS_MENU_MS + 50);
    expect(dispatchEvent).not.toHaveBeenCalled();

    // Sort handle ignored (leaves 300ms drag intact)
    const handleTarget = {
      tagName: 'BUTTON',
      closest: (sel: string) => (sel === '[data-sort-handle]' ? {} : null),
      dispatchEvent,
    };
    doc.emit('pointerdown', {
      pointerType: 'touch',
      isPrimary: true,
      pointerId: 4,
      clientX: 50,
      clientY: 50,
      target: handleTarget,
    });
    vi.advanceTimersByTime(LONG_PRESS_MENU_MS + 50);
    expect(dispatchEvent).not.toHaveBeenCalled();

    uninstall();
    vi.useRealTimers();
  });
});

describe('a scroll while a menu is open', () => {
  it('closes it, but not a field’s own text going back when the menu takes its focus', () => {
    const el = (tagName: string) => ({ tagName }) as unknown as EventTarget;
    expect(scrollClosesMenu(el('DIV'))).toBe(true);
    expect(scrollClosesMenu(el('TEXTAREA'))).toBe(true);
    // The document's own scroll has no tag.
    expect(scrollClosesMenu({} as EventTarget)).toBe(true);
    expect(scrollClosesMenu(el('INPUT'))).toBe(false);
  });
});
