# Design 30: Desktop pro-tool UX/UI overhaul

Packages and apps involved:

- `apps/operator`: design tokens, surface geometry, SVG icon set, custom desktop controls (`Select`, `DateField`, `NumberStepper`, `SplitPane`, `PropertyRow`), top chrome (`Nav`, `TopBar`), and view-level desktop workspaces across `Live`, `Playlists`, `Library`, `Editor`, `Settings`, `Setup`, and `Auth`/`Dialogs`.
- `apps/operator/test` and `e2e`: updated desktop style invariants (`styles.test.ts`), preserved iPad 44 px touch-target audits (`e2e/ipad/touch-targets.spec.ts`), and preserved compact bundle/path boundaries (`tools/bundle-report.mjs`, `pageSets.ts`).

## 1. Goal and guiding principle

Shift `ordo` on desktop (`layout === 'regular'` with a fine pointer) to a dense pro-AV desktop workspace comparable to ProPresenter, DaVinci Resolve, and Figma, while keeping the existing route split (`Playlists`, `Library`, `Live`, `Settings`, `Setup`, `Edit`) and touch/mobile surfaces intact.

Every desktop view should present docked, direct-manipulation control panels rather than a scrolling HTML settings document.

## 2. Hard invariants and non-regression rules

1. **Existing route split stays intact.** `#/playlists`, `#/library/*`, `#/live`, `#/settings/*`, `#/setup`, `#/checklist`, `#/previews`, and `#/edit/:id` keep their URLs, lazy chunk boundaries (`apps/operator/src/pages.ts`), and role/capability gates (`apps/operator/src/lib/route.ts`).
2. **Phone (`compact`) is untouched.** `apps/operator/src/compact.css`, `views/compact/*`, and `COMPACT_FORBIDDEN` bundle boundaries (`tools/bundle-report.mjs`, `apps/operator/test/compactImports.test.ts`) must not regress. Any new desktop-only primitives (`SplitPane`, desktop `Select` popover, media grid zoom) must stay out of `compact` or stay within the 8% `bundle-baseline.json` budget.
3. **iPad and tablet (`@media (pointer: coarse)`) preserve 44×44 px targets.** Every interactive control audited by `e2e/touchaudit.ts` (`e2e/ipad/touch-targets.spec.ts` and `e2e/ipad/table-targets.spec.ts`) continues to expand to `>= 44×44 px` under `@media (pointer: coarse)`, and hover-only affordances on desktop stay visible or reachable under `pointer: coarse`.
4. **WCAG AA contrast holds.** `--fg3` (`.muted`) maintains `>= 4.5:1` contrast against `--bg`, `--bg2`, `--bg3`, and `--bg4` (`apps/operator/test/styles.test.ts`).
5. **Live keyboard and modal safety (`design/15` §Keyboard).** Custom popovers (`Select`, session menu, date picker, arrangement popover) must register with `components/popupOf.ts` (`usePopupOf` / `registerPopup`) and respect `data-keys="off"` when editing text or open inside a modal, so `Space`, `Escape`, `F1–F8`, and arrow keys never leak to live outputs or get swallowed unexpectedly.
6. **Existing `data-*` E2E hooks remain stable.** Keep `data-demo-banner`, `data-unsaved-pill`, `data-live-chip`, `data-edit-device-note`, `data-live-status`, `data-hub-status`, `data-launch`, `data-playlist-slide-preview`, `data-hotfix-card`, `data-live-speaker-notes`, and `data-pptx-import-mode` intact across refactored components.

## 3. Visual foundation and design tokens (`apps/operator/src/styles.css`)

### 3.1 Palette and surfaces

Keep `ordo`'s cool dark-slate hue family and blue accent while removing rounded nested `.card` containers:

| Token / Element                         | Current                                                                          | Target (Desktop `pointer: fine`)                                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `--bg` (canvas / recessed wells)        | `#0e1013`                                                                        | `#0e1013`                                                                                                                             |
| `--bg2` (docked panes / toolbars)       | `#15181d`                                                                        | `#15181d`                                                                                                                             |
| `--bg3` (headers / raised controls)     | `#1c2027`                                                                        | `#1c2027`                                                                                                                             |
| `--bg4` (button fills / active tabs)    | `#252a33`                                                                        | `#252a33`                                                                                                                             |
| `--line` (pane splitters and hairlines) | `#2d333d`                                                                        | `#262b34` (`1px` flush dividers; `--line-strong: #333a46` on inputs and buttons)                                                      |
| `--accent` / `--accent2`                | `#3b82f6` / `#2563eb`                                                            | `#3b82f6` / `#2563eb` (reserved for active selection, focus rings, and primary mode/action emphasis, never repeated across list rows) |
| Pane geometry                           | Padded `.card` (`border-radius: 10px`, `padding: 14px`) inside scrolling `.page` | Flush `0px`-radius docked panes separated by `1px` hairlines, without nested cards                                                    |
| Control and thumb radii                 | `--radius: 8px`, `.card: 10px`, `.tag: 9999px`                                   | `--radius: 3px` (`4px` max on thumbnails and dialogs; badges use `3px` radius instead of `9999px` pills)                              |
| Scrollbars                              | Unstyled browser scrollbars                                                      | Thin dark scrollbars (`scrollbar-width: thin`, `6px` WebKit thumb in `#2f3642`, transparent track)                                    |

### 3.2 Typography and desktop control density

Gate compact sizing to desktop (`pointer: fine`), keeping `@media (pointer: coarse)` at 44 px:

| Metric                                                                                      | Current                                            | Target (`pointer: fine`)                                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base UI font size                                                                           | `14px`                                             | `12.5px` (`11px` section headers/badges, `12px` controls/lists, tabular numerals `font-variant-numeric: tabular-nums` on all clocks, timers, indices, and dB values)             |
| Standard button / input / select height                                                     | `36–40px` (`min-height: 36px` everywhere in `.op`) | `27px` (`24px` `.small` and icon-only toolbar buttons)                                                                                                                           |
| Primary live-control targets (`Go live`, `LayerBar` tally keys, `Clear all`, `End service`) | `36–40px`                                          | `34–36px` (update `apps/operator/test/styles.test.ts` to assert `>= 34px` on primary live controls rather than every `<select>`/`<input>` in `.op`)                              |
| List / rundown row height (`.pl-item`, library rows)                                        | `46–52px`                                          | `32px` (`30px` dense library/add rows)                                                                                                                                           |
| DOM text selection                                                                          | Selectable across labels/chrome                    | `user-select: none` on `.app` chrome; `user-select: text` enabled explicitly on `input`, `textarea`, `[contenteditable]`, `.live-notes-body`, `.logbox`, and diagnostics figures |

### 3.3 Unified SVG iconography (`components/Icons.tsx`)

- Replace all Unicode and emoji UI glyphs (`♪`, `⚙`, `💡`, `✕`, `▶`, `❚❚`, `⟲`, `↑`, `↓`, `▸`, `▾`, `⌫`, `♫`) with a single zero-dependency `components/Icons.tsx` sprite/component set (`14px` / `16px` viewBox, `1.5px` stroke, `currentColor`).
- Include icons for:
  - Navigation modes: `Playlists`, `Library`, `Live` (signal/broadcast), `Settings` (sliders/gear), `Setup` (displays/check), `Previews`.
  - Item and asset kinds: `Song`, `Slides/Deck`, `Loop`, `Video`, `Image`, `Audio`, `Timer`, `Action`, `Folder`, `Tag`, `Theme`, `Font`.
  - Transport and layers: `Play`, `Pause`, `Restart`, `Background`, `SlideLayer`, `BannerLayer`, `MediaLayer`, `PropsLayer`, `Lighting`, `AudioSpeaker`, `Mute`, `ClearAll`.
  - Workspace chrome: `GridView`, `ListView`, `Arrange`, `Inspector`, `Plus`, `Close`, `ChevronRight`, `ChevronDown`, `DragGrip`, `ExternalWindow`, `UserSession`, `Search`.

### 3.4 Resizable split-pane primitive (`components/SplitPane.tsx`)

- Add a lightweight desktop `<SplitPane storageKey="..." columns={[...]} min={[...]} max={[...]} />` (horizontal and vertical variants).
- Renders a `1px` `--line` divider with an invisible `5px` hit zone (`cursor: col-resize` / `row-resize`), highlights in `--accent` on drag/hover, persists sizes to `localStorage` (`ordo.split.<key>`), and resets to default widths on double-click.
- Disabled automatically on `compact` and narrow responsive breakpoints.

### 3.5 Custom desktop controls and 2-column property inspector (`components/fields.tsx`)

- **2-column `PropertyRow` (`label` left, control right):** Replace stacked `<label class="field">` and `100%`-width inputs across `ItemSettings`, `Editor` panels (`ObjectPanel`, `SlidePanel`, `PresentationPanel`), `Library` inspectors, and `Settings` pages. Left label column (`110–140px` muted `12px` text, optional tooltip hint), right control slot (`flex: 1`, `max-width: 220px` or right-aligned compact toggle/select).
- **Eliminate prose paragraphs in forms:** Move multi-sentence explanations (e.g., `Fires once when entering this item...`, `Starting this loop can automatically start...`) into concise `title` or info-icon tooltips or single-line `11px` status hints.
- **Custom dark `<Select>` popover:** On desktop (`pointer: fine`), render `<Select>` as a `27px` button and dark portal popover list registered via `usePopupOf` (keyboard type-ahead, Up/Down/Enter/Escape, checkmark on active item), replacing OS-native `<select>` menus. Keep native `<select>` on `@media (pointer: coarse)` / `compact` where iOS/iPadOS wheel/sheet pickers are expected.
- **Custom `<Checkbox>` and `<SegmentedControl>`:** Styled `15×15px` dark checkboxes (`3px` radius) and flush `26px` segmented toggle groups (`Slides | Media | Timers and actions`, `Grid | List`, etc.).
- **Custom `<DateField>` and `<NumberStepper>`:** Replace raw browser `<input type="date">` (`mm/dd/yyyy`) with a formatted date trigger and compact dark calendar popover (with a "Next Sunday" quick action). Hide WebKit/Firefox `<input type="number">` spin buttons (`appearance: textfield`), offering compact `−` / `+` steppers or drag-scrubbing where appropriate.
- **Shortcut badges (`<Kbd>`):** Render keyboard shortcuts (`Esc`, `F1`, `F2`, `Ctrl+Shift+L`) in uniform `10.5px` monospace keycaps inside menus, layer keys, and tooltips.

## 4. Global shell and top chrome (`views/Nav.tsx`, `views/live/TopBar.tsx`)

### 4.1 Application mode bar (`Nav.tsx`, `36px` height)

- Replace the `48px` web navbar with a `36px` desktop mode bar (`background: var(--bg2)`, `border-bottom: 1px solid var(--line)`):
  - **Left:** Compact `ordo` title (`12.5px` bold) and `3px`-radius `DEMO` badge (`data-demo-banner`) when in demo mode.
  - **Center-left:** Segmented workspace tabs with `14px` SVG icons and labels (`Playlists`, `Library`, `Live` with live tally dot when on air, `Settings`, `Setup`), styled as recessed/active tool tabs (`26px` height, `3px` radius) rather than web hyperlinks.
  - **Right:** `UnsavedNavControl` (`data-unsaved-pill`), `LiveChip` (`data-live-chip` on edit profile), offline indicator, and a single compact Session menu button (`Operator` with a chevron / user-shield icon) whose dark popover houses `Role: Operator / Editor`, `Edit-only device` note, and `Sign out`.

### 4.2 `Live` telemetry and tally strip (`TopBar.tsx`, in the application bar)

- On desktop, the Live view has no bar of its own; `TopBar` renders into the application bar's slot (`#nav-live-slot`), from left to right:
  - **Warnings** (`.topbar-tags`): the hub's state when disconnected (`data-hub-status`), `Check N screens`, `Sending...`, `Recovering...`, a red budget with its single action, `This page is slow: use the Stream Deck`, and `N screens not reachable: reconnect` with `Relaunch`. They sit to the left of the clock so appearing or disappearing warnings never shift buttons.
  - **Clock with tally:** `ON AIR` or `Not live` (`data-live-status`), always visible.
  - **`End service`:** Always visible, disabled when no service is running.
  - **`Launch`** (`data-launch`, accessible name `Launch screens`): right-clicking offers `Relaunch` and `Screen settings...`.
- The `Audience` and `Stage` lamps (`views/OutputLamps.tsx`) appear in the application bar on every page: green when every screen in the group is working, amber when one needs attention, and a red ring when none is open. Clicking a lamp lists the group's screens with `Relaunch`, `Screen settings...`, and `Diagnostics`.
- On touch devices, `TopBar` remains a `36px` strip above the panes with the same labels plus hub, network, and media status.

## 5. View-by-view UX/UI specifications

### 5.1 `Live` operator view (`views/live/*`)

Resizable 3-column split (`SplitPane` default `260px | 1fr | 340px`, min `200px | 420px | 280px`) above the bottom `LayerBar`:

1. **Left: `PlaylistPane.tsx` (Rundown)**
   - Flush pane header (`32px`): the playlist `<Select>` (disabled with a tooltip while a service is live), its date and item count, `New`, and `Duplicate`.
   - Fixed-height slot below the header: either the primary `Go live` button or `This playlist is live`.
   - `32px` rundown rows: index, SVG kind icon, title with compact arrangement/subtitle inline, then `Remove` (off air only) and `Skip` / `Don't skip` in fixed positions, with a red left tally bar and light red tint when on air.
   - Below the list, so nothing shifts rows: readiness lines, the inline quick-insert drawer, and `Add song, media, timer...` (disabled during a service: `End the service to add items`).

2. **Center: `SlideGrid.tsx` and `SlideThumb.tsx` (Cue canvas)**
   - **Compact `32px` canvas toolbar:** Item title on the left; bottom bar holds `Click = GO`, `Follow live` (disabled until a service is live), `Back to ON AIR` when the live item is scrolled out of view, and the `140px–280px` thumbnail size control. Each song header has an `Arrange` toggle that expands or collapses `InlineArrangementStrip` on demand instead of taking vertical space on every song.
   - **Continuous multi-column slide flow:** Within each presentation item, render one unified `.slide-grid` across all sections instead of breaking every section onto a new row (eliminating the 1-slide-per-row vertical ladder and 75% wasted space).
   - **ProPresenter-style color-coded section bands:** Assign deterministic section accent colors (`Verse` = blue `#2563eb`, `Chorus` = rose/crimson `#be123c`, `Pre-Chorus` = indigo `#4f46e5`, `Bridge` = amber `#b45309`, `Tag / Outro` = teal `#0f766e`, `Intro / Instr` = violet `#6d28d9`, `Loop / Misc` = slate `#3f4756`). Fuse the color-coded footer bar (`[V1] Verse 1` on the first slide of a section, continuation bar on subsequent slides) directly onto the bottom of `SlideThumb` (`3px` outer radius). Clicking or context-clicking the section badge retains section-jump and section-arm behavior (`prd/02` §Navigation).
   - **Alpha checkerboard on transparent slides:** Behind `.thumb .img` / `.fallback-text` when a slide has no opaque background or media backdrop, render a dark two-tone checkerboard (`#14171c` / `#1b1f26`, `8px` grid) so transparent lyric slides read as keyable overlays rather than flat black boxes.

3. **Right: `ProgramView.tsx` and `StageTools.tsx` (Zero-scroll monitor and stage dock)**
   - **Top (`ProgramView`):** Replace the 3-high vertical stack of full-width 16:9 boxes that pushes Stage tools off-screen:
     - Render one primary 16:9 Program monitor on top (defaulting to the primary Audience output; clicking a mini-monitor promotes it to the primary slot) flanked on its right edge by live dual-channel vertical LED VU meters (fed from `masterHealth.meters`).
     - Directly below the primary monitor, render remaining enabled outputs (`Stream`, `Stage`, etc.) in a 2-up horizontal grid of `16:9` mini-monitors with health LED and name overlay.
     - Replace plain `"Output not open"` centered text with a recessed monitor state (offline screen icon plus `Offline`, `Black`, `Standby`, or `No slide`). A slide is drawn in place of a missing image only for a connected window.
   - **Notices** (`Toasts.tsx`) lie over the top of the large monitor on this page, where nothing is pressed: never over the bottom bar, the slides or the stage's tools.
   - **Bottom (`StageTools` and `LiveSpeakerNotesCard`):** Fixed flex region organized into 4 flush segmented tabs (`Message` | `Timers` | `Banner` | `Notes`), each displaying an active dot badge when live (active stage message, running timer, live lower third, or current slide cue notes). Inside each tab, controls use `27px` inputs, 1-click preset chips, and tabular countdown readouts, fitting on `1080p` displays without right-rail scrolling.

4. **Bottom: `LayerBar.tsx` (`46px` switcher strip)**
   - Replace the `72px` row of five 3-line `.chip` cards with a single `46px` bar:
     - **`Clear layer` menu** (showing a count when layers besides the slide are active): background, banner, media, audio, and props, each showing its current content and shortcut; the slide has its own `Blank slide` button (`Hold blank`, `Show slide`) on the right.
     - **Inline media transport:** Compact play/pause and restart icon buttons, tabular `00:00 / -00:00` readout, and `Stop audio`, always visible.
     - **Master audio trim:** Compact `−` `0 dB` `+` `Mute` strip.
     - **`CLEAR ALL [F2]` button (`36px` height):** Crimson button on the far right with an animated `1 s` hold-progress fill bar across the button face when held (`HoldGuard`).

5. **Under a finger (an iPad, an Android tablet)**
   - Up to `1000px` wide (upright, or beside another app) the playlist runs down the left side, the slides have the rest of the width, and the monitors and the stage's tools lie side by side below the slides. These parts have no dividers. The bottom bar has two rows, `Blank slide` and `Clear all` on the lower one; nothing in it, in the top bar or in the navigation lies off the screen.
   - Wider, the three columns stay. The monitors give way so that the stage's tools keep at least `200px`, and a finger drags the dividers.

### 5.2 `Playlists` prep view (`views/playlists/*`)

Replace the scrolling stacked-card center document with a fixed 4-pane desktop workspace (`SplitPane` default `190px | 250px | 1fr | 270px`; on viewports `< 1180px`, Col 1 collapses into a header dropdown selector):

1. **Col 1: Playlists sidebar (`~190px`)**
   - Flush header (`Playlists`, a name field, and `New`, which creates next Sunday's service when left empty) plus `32px` list rows showing playlist name, short date, item count, and live dot.
2. **Col 2: Service rundown (`~250px`)**
   - Flush header with inline editable playlist title, compact `<DateField>` (`Sun Nov 29`), `Go live` button (`Open on Live` for the live playlist), and a `Playlist actions` menu; readiness lines and `Download for offline use` sit below the list.
   - `32px` draggable rundown rows (`PlaylistItemRowContent`) without trailing empty space, with desktop `↑ ↓ ✕` buttons hidden until row hover/focus (kept visible under `@media (pointer: coarse)`). Supports `Delete` / `Backspace` to remove a selected off-air item and drag-and-drop from Col 4.
3. **Col 3: Selected item workspace (`1fr`, vertical `SplitPane`)**
   - **Top pane (`SelectedItemSlidePreview`):** Flush toolbar (`Slide preview · <Title> (N cues)`, `Arrange` toggle for songs, `Edit slides...` button) over the continuous multi-column color-coded `SlideThumb` grid.
   - **Bottom pane (`ItemSettings` inspector):** Docked scrollable inspector using 2-column `PropertyRow`s (`Arrangement`, `Transition`, `Background` swatch and picker, `Keep previous bg`, `Lighting`, `Pre-service loop` compact rows), removing `.card` wrappers, full-width `<select>` bars, and multi-sentence prose blocks.
4. **Col 4: Library / insert browser (`AddItemsPanel.tsx`, `~270px`)**
   - Flush header with 3 segmented tabs: `Slides` | `Media` | `Timers and actions`.
   - Search bar with SVG search and clear icons.
   - `30px` result rows: double-click or drag into Col 2 to insert, with an icon-only `+` button revealed on hover/focus (replacing the column of primary-blue `Add` buttons). Right-click context menu and chevron slide-preview roll remain available.

### 5.3 `Library` view (`views/library/*`)

- **Top sub-bar (`34px`):** Flush segmented tab strip (`Presentations`, `Media`, `Themes`, `Fonts`, `Import`) with SVG icons and unsaved dots, plus right-aligned toolbar controls (`Search`, `Grid / List` toggle, zoom slider, `+ New` / `+ Import` buttons).
- **`PresentationsTab.tsx`:** 3-pane `SplitPane` (`190px` Folders and tags tree | `1fr` dense sortable presentation table/list with hover actions | `320px` docked right preview and metadata inspector showing slide thumbnails, arrangements, CCLI/tags, and `Edit slides` button).
- **`MediaTab.tsx`:**
  - Default to a visual 16:9 thumbnail grid (with `Grid | List` toggle and thumbnail size slider in the header).
  - Replace the permanent dashed `Drop files here` banner with whole-pane drag-and-drop (showing a drop overlay only while dragging files over the window) plus a compact `+ Import media` button in the header (`coarse` pointer keeps `Choose files` in the header).
  - Move all per-row inline form controls (`Background` checkbox, `Loop` checkbox, `Lighting` select, `Sound output` select, `Volume` input) out of the grid/list items into a docked right-side Media inspector (`280px`) using 2-column `PropertyRow`s plus a playable 16:9 preview monitor at the top of the inspector.
- **`ThemesTab.tsx`, `FontsTab.tsx`, `ImportTab.tsx`:** Convert `.card` stacks into flush split panes (`Themes` list | Theme canvas | 2-column `PropertyRow` inspector; `Import` split between structured source/options left pane and active import jobs/logs right pane).

### 5.4 `Editor` view (`views/editor/*`)

- Keep `EditorView`'s existing desktop canvas-first / docked architecture and all `e2e/editor-*.spec.ts` plus `e2e/ipad/touch-targets.spec.ts` behaviors, applying the pro-tool surface and inspector pass on `pointer: fine`:
  - Wrap left `SlidesPanel` and right `props` inspector (`ObjectPanel`, `SlidePanel`, `PresentationPanel`) in draggable `1px` `SplitPane` dividers.
  - Convert inspector controls inside `ObjectPanel`, `SlidePanel`, `PresentationPanel`, and `TableTools` to compact `27px` 2-column `PropertyRow`s on `pointer: fine` while preserving `>= 44×44 px` rules inside `@media (pointer: coarse)`.
  - Replace Unicode symbols in `EditorView`, `FloatingContextBar`, and `SlidesPanel` with `components/Icons.tsx`.
- Editor tools (0.15.0, design/15 "Insert surface"): every insert or style gallery uses `views/editor/InsertPopover.tsx` (one popover at a time, registered with `usePopupOf`, Escape returns focus, arrow-key grids via `gridMove`); style rows use `PresetTiles.tsx` ("None" first, current tile pressed, one "Options" disclosure, 80 ms hover preview on a fine pointer only); per-kind bar actions go through the bar slot registry (`registerBarAction`). Gallery tiles and preset tiles are 44 px on both pointers; desktop buttons keep the 27 px density.

### 5.5 `Settings`, `Setup`, `Auth`, and `Dialogs`

- **`SettingsView.tsx` (`views/settings/*`):** Native desktop preferences layout with a `190px` left category list with SVG icons (`Screens`, `Looks`, `Audio`, `Keyboard`, `Stream Deck`, `MIDI`, `Stage messages`, `General`, `PINs`, `Backups`, `Diagnostics`) and preference sections using `1px` hairline dividers and 2-column `PropertyRow`s (`max-width: 760px` grid without floating `.card` boxes).
- **`DeviceSetupView.tsx` (`views/setup/*`):** Compact diagnostic readiness table/checklist rows with LED status indicators and right-aligned action buttons instead of stacked web cards.
- **`LoginView.tsx` and `Dialog.tsx`:** `4px`-radius dialog frames (`--bg2`, `1px solid var(--line-strong)`, `36px` header bar, `27px` footer buttons with `<Kbd>` hints) and compact keypad for `RegularLoginView` (`PhoneLoginView` untouched).

## 6. Milestone implementation roadmap

Each phase leaves `pnpm typecheck`, `pnpm lint`, unit tests (`pnpm test`), `node tools/bundle-report.mjs --check`, and Playwright specs green before advancing.

### Phase 1: Design tokens, SVG icon system, and core desktop primitives

- Add `apps/operator/src/components/Icons.tsx` (complete stroke SVG icon set).
- Add `apps/operator/src/components/SplitPane.tsx` (persisted `1px` resizable splitters with double-click reset).
- Upgrade `apps/operator/src/components/fields.tsx`: `PropertyRow`, desktop custom `<Select>` (`usePopupOf`-registered), `<SegmentedControl>`, `<DateField>`, `<NumberStepper>`, `<Kbd>`, and styled `<Checkbox>`.
- Update `apps/operator/src/styles.css` (`pointer: fine` compact sizing `12.5px` / `27px` controls / `3–4px` radii / flush panes / thin scrollbars / `user-select: none`, preserving `@media (pointer: coarse)` 44 px overrides and `--fg3` 4.5:1 contrast).
- Update `apps/operator/test/styles.test.ts` for primary live-control heights (`>= 34px`) and contrast checks; add unit tests for `SplitPane` and desktop `Select`.

### Phase 2: Global shell and `Live` operator console (Screenshot 1)

- Refactor `views/Nav.tsx` (`36px` SVG mode tabs and compact Session menu popover).
- Refactor `views/live/TopBar.tsx` (`36px` broadcast tally/telemetry strip).
- Refactor `views/live/LiveView.tsx` and `PlaylistPane.tsx` (`SplitPane` columns, `32px` rundown rows, compact `Go live` header).
- Refactor `views/live/SlideGrid.tsx` and `SlideThumb.tsx` (continuous multi-column slide flow, ProPresenter-style color-coded section bands, dark alpha checkerboard on transparent slides, collapsible `Arrange` strip, compact toolbar controls).
- Refactor `views/live/ProgramView.tsx` and `StageTools.tsx` (1 primary monitor, dual vertical LED VU meters, 2-up secondary monitors, and 4 flush segmented Stage tool tabs without right-rail scroll).
- Refactor `views/live/LayerBar.tsx` (`46px` switcher strip with `36px` illuminated tally keys, inline media progress/timecode, compact audio trim, and hold-progress `CLEAR ALL [F2]`).

### Phase 3: `Playlists` 4-pane desktop workspace (Screenshot 2)

- Refactor `views/playlists/PlaylistsView.tsx` and `PlaylistEditor.tsx` into the fixed 4-pane `SplitPane` layout (`Playlists` | `Rundown` | `Slide preview + docked inspector` | `Library/Insert`).
- Convert `views/playlists/ItemSettings.tsx` into 2-column `PropertyRow`s with custom selects/date/time controls and concise tooltips.
- Refactor `views/playlists/AddItemsPanel.tsx` (`Slides | Media | Timers and actions` segmented tabs, double-click and drag-to-rundown insertion, hover-only `+` icon).

### Phase 4: `Library` asset browser and `Editor` / `Settings` / `Setup` alignment

- Refactor `views/library/LibraryView.tsx`, `MediaTab.tsx` (16:9 thumbnail grid, zoom, whole-pane drop, and docked right Media inspector), `PresentationsTab.tsx` (master-detail preview/inspector split), `ThemesTab.tsx`, `FontsTab.tsx`, and `ImportTab.tsx`.
- Apply `SplitPane`, SVG icons, and `pointer: fine` 2-column `PropertyRow`s across `views/editor/*` (`EditorView`, `ObjectPanel`, `SlidePanel`, `PresentationPanel`).
- Convert `views/settings/*`, `views/setup/DeviceSetupView.tsx`, `views/auth/LoginView.tsx`, and `components/Dialog.tsx` to flush desktop preferences/dialog styling.
- Full verification pass: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `node tools/bundle-report.mjs --check`, desktop E2E (`operator.spec.ts`, `live-frame.spec.ts`, `playlist-continuous-scroll.spec.ts`, `editor-*.spec.ts`), iPad touch audit (`e2e/ipad/touch-targets.spec.ts`), and phone specs (`e2e/phone/*`).
