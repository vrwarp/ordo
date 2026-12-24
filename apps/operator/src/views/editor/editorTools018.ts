/**
 * The editor switches of the roadmap's 0.18 items (tables, charts, selection and grouping), shipped in 0.16.0:
 * one compile-time constant per behaviour, like the 0.15.0 ones in `editorTools.ts`. Every reader takes its switch
 * as an injected default (`toolsOf`, `useEditorTools`) and is tested both ways; a test never edits one. With every
 * one off the editor is 0.15.0 exactly.
 *
 * | switch                   | field             | on                                                                  | off (0.15.0)                          |
 * |--------------------------|-------------------|---------------------------------------------------------------------|---------------------------------------|
 * | `TABLE_MENUS_ON`         | tableMenus        | Insert ▾ / Delete ▾ on the bar and right-click; Merge / Unmerge / Distribute only when they apply | Rows & columns menu, Split, Distribute always |
 * | `TABLE_HANDLES_ON`       | tableHandles      | numbered / lettered row and column handles with a menu, edge add buttons, mouse and touch | `⠿` rails, mouse only                 |
 * | `TABLE_TAB_ROW_ON`       | tableTabRow       | Tab with the last cell selected (not typing) adds a row             | focus leaves the canvas               |
 * | `TABLE_PANEL_ON`         | tablePanel        | revised Table section: counts, Split cell with counts               | 0.15.0 TableSection                   |
 * | `CHART_DOCK_ON`          | chartDock         | chart data docked above the notes, collapsible, resizable; bottom sheet on phones | fixed floating dock / full sheet      |
 * | `PROGRESS_CHART_ONLY_ON` | progressChartOnly | no shape Progress in Insert; the chart's Progress tile asks Goal / Raised / Prefix | both Insert paths                     |
 * | `MARQUEE_ON`             | marquee           | box select from empty space (mouse, one-finger touch), Shift adds   | a press on empty space clears         |
 * | `SELECT_ALL_ON`          | selectAll         | Ctrl/Cmd+A selects every selectable object of the slide             | nothing                               |
 * | `GROUP_CMD_ON`           | groupCmd          | Group (bar, right-click, More, Ctrl/Cmd+G), Ctrl/Cmd+Shift+G ungroups, reworded labels | no Group; 0.15.0 labels               |
 * | `GROUP_INSIDE_ON`        | groupInside       | click again selects a member, double-click text types, Esc goes up, dashed group outline | 0.15.0 selection                      |
 * | `GROUP_SCALE_ON`         | groupScale        | corner resize of a group scales text, strokes and shadows; no side handles | boxes only scale                      |
 * | `BG_FIXED_ON`            | bgFixed           | a locked imported background is not a hit target on the canvas (follow-up 0.17.0 item 1) | a click on the backdrop selects it, as in 0.16.1 |
 * | `OBJECT_LOCK_ON`         | objectLock        | Lock and Lock position only: panel, right-click, Alt+Shift+L, badge, guard (follow-up 0.17.0 item 2) | no `lock` is read or written          |
 *
 * `BG_FIXED_ON` and `OBJECT_LOCK_ON` (follow-up 0.17.0, docs/design/followup-0.17.0.md) sit here because they change
 * selection; their pure helpers are `ops/userLock.ts`. With both off the editor is 0.16.1 exactly.
 *
 * The drawn part of the progress look (a chart shape's own shadow) is `PROGRESS_LOOK_ON` in `@ordo/domain`
 * (`progressLook.ts`), since it changes pixels on every host.
 */
export const TABLE_MENUS_ON = true;
export const TABLE_HANDLES_ON = true;
export const TABLE_TAB_ROW_ON = true;
export const TABLE_PANEL_ON = true;
export const CHART_DOCK_ON = true;
export const PROGRESS_CHART_ONLY_ON = true;
export const MARQUEE_ON = true;
export const SELECT_ALL_ON = true;
export const GROUP_CMD_ON = true;
export const GROUP_INSIDE_ON = true;
export const GROUP_SCALE_ON = true;
export const BG_FIXED_ON = false;
export const OBJECT_LOCK_ON = false;

/** The 0.18 switches as fields of `EditorTools`. */
export interface EditorTools018 {
  readonly tableMenus: boolean;
  readonly tableHandles: boolean;
  readonly tableTabRow: boolean;
  readonly tablePanel: boolean;
  readonly chartDock: boolean;
  readonly progressChartOnly: boolean;
  readonly marquee: boolean;
  readonly selectAll: boolean;
  readonly groupCmd: boolean;
  readonly groupInside: boolean;
  readonly groupScale: boolean;
  readonly bgFixed: boolean;
  readonly objectLock: boolean;
}

/** The 0.18 switches a component runs with: the build's, unless a caller (a test) injects some. */
export function tools018Of(injected?: Partial<EditorTools018>): EditorTools018 {
  return {
    tableMenus: injected?.tableMenus ?? TABLE_MENUS_ON,
    tableHandles: injected?.tableHandles ?? TABLE_HANDLES_ON,
    tableTabRow: injected?.tableTabRow ?? TABLE_TAB_ROW_ON,
    tablePanel: injected?.tablePanel ?? TABLE_PANEL_ON,
    chartDock: injected?.chartDock ?? CHART_DOCK_ON,
    progressChartOnly: injected?.progressChartOnly ?? PROGRESS_CHART_ONLY_ON,
    marquee: injected?.marquee ?? MARQUEE_ON,
    selectAll: injected?.selectAll ?? SELECT_ALL_ON,
    groupCmd: injected?.groupCmd ?? GROUP_CMD_ON,
    groupInside: injected?.groupInside ?? GROUP_INSIDE_ON,
    groupScale: injected?.groupScale ?? GROUP_SCALE_ON,
    bgFixed: injected?.bgFixed ?? BG_FIXED_ON,
    objectLock: injected?.objectLock ?? OBJECT_LOCK_ON,
  };
}

/** Every 0.18 switch off: the 0.15.0 editor (characterisation tests inject this). */
export const TOOLS_018_OFF: EditorTools018 = {
  tableMenus: false,
  tableHandles: false,
  tableTabRow: false,
  tablePanel: false,
  chartDock: false,
  progressChartOnly: false,
  marquee: false,
  selectAll: false,
  groupCmd: false,
  groupInside: false,
  groupScale: false,
  bgFixed: false,
  objectLock: false,
};
