# Follow-up 0.23.0: fixed backgrounds, object locks, Select one, release close

Branch `claude/followup-0-17-0`, made at main `2465df57` (PR #76 merged). One pull request, titled as the 0.23.0
release, with the `APP_VERSION` bump as its last commit. It was planned as 0.17.0; main shipped 0.17.0 (Decks, #78) and
0.18.0 (generated backgrounds, #79), then 0.18.1 (#85), 0.19.0 to 0.21.0 (songs in a deck, Bible verses in boxes,
accounts; #91 to #98), 0.21.1 (#99) and 0.22.0 (teams, #100, #101) meanwhile, all merged into the branch, so it ships
as 0.23.0, the next minor after main's (owner 2026-12-25), and its record is the new ADR 0028 (item 5). Where a passage
below says 0.16.1 for the switch-off behaviour or the rollback, read the previous release (main's 0.22.0, which strips
`lock` on a re-save as 0.16.1 does). Scope as the owner approved it (2026-12-24 answers): items 1 to 6 below. Every item that changes behaviour has its own compile-time switch, read as an injected default and tested
both ways (a test never edits one). With every new switch off the editor behaves as 0.16.1. Tests are never skipped
or loosened. A test that asserts the old behaviour on the default build changes only where the owner asked for the
new behaviour, and its old case is then kept as a switch-off test.

Commit trailers, exactly:

```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01TYU2T1CCDzQoFazg5GymsM
```

No model ids anywhere else. No private deck names or slide text in code, tests, docs or commit messages. Fixtures are
the repository's own.

## Switches

| switch                | file                                  | field            | on                                                                                  | off (0.16.1)                                     |
| --------------------- | ------------------------------------- | ---------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------ |
| `BG_FIXED_ON`         | `apps/operator/.../editorTools018.ts` | `bgFixed`        | a locked imported background is not a hit target on the canvas (item 1)             | a click on the backdrop selects it, as in 0.15.0 |
| `OBJECT_LOCK_ON`      | `apps/operator/.../editorTools018.ts` | `objectLock`     | Lock and Lock position only: panel, right-click, Alt+Shift+L, badge, guard (item 2) | no `lock` is read or written                     |
| `MULTI_SELECT_ONE_ON` | `apps/operator/.../editorOptions.ts`  | `multiSelectOne` | the multi-selection panel shows "Select one" (item 3)                               | no Select one in `MultiPanel`                    |

- The first two sit with `MARQUEE_ON`, `SELECT_ALL_ON` and `GROUP_CMD_ON`, because they change selection. Add them to the
  file's table, to `EditorTools018`, `tools018Of`, `TOOLS_018_OFF` and the 0.18 "all on" constant.
- `MULTI_SELECT_ONE_ON` sits next to `MULTI_PANEL_ON` in `EditorOptions` and gets `?edopts=-multiSelectOne` like the
  others (`windowOptions`). It has no effect when `MULTI_PANEL_ON` is off: the old group note already has Select one.
- None of them changes pixels on any screen. So there is no `drawnPart` or `sigMarks` bit, and `PRERENDER_VERSION`
  stays 2.
- `editorOptions.test.ts`, `optionsPanelDefault.test.ts` and the 0.18 switch tests gain the rows for both values.

## Data change (shared by items 1 and 2)

### The field

- Add `lock: z.enum(['all', 'position', 'none']).optional().catch(undefined)` to `common` in
  `packages/domain/src/schemas.ts`, next to `locked`. A malformed value is dropped and the object is kept.
- `locked` (the content mark on imported art: move, resize, delete and z-order only) is unchanged and stays separate.
  An object can carry both.
- What each value means, through one helper `userLockOf(o)` in a new `apps/operator/src/views/editor/ops/userLock.ts`:

  | stored `lock`      | `origin.role === 'bg'` | effective lock |
  | ------------------ | ---------------------- | -------------- |
  | `'all'`            | any                    | `'all'`        |
  | `'position'`       | any                    | `'position'`   |
  | `'none'`           | yes                    | none           |
  | `'none'` or absent | no                     | none           |
  | absent             | yes                    | `'all'`        |

  The new file is named apart from `lockedWrite.ts`, which is the live lock (a presentation on air). The helper takes
  the switches: with `OBJECT_LOCK_ON` off it returns none for every object.

- "Imported backgrounds arrive locked" is therefore the default for `origin.role 'bg'`. No importer writes `lock`. So
  the pptx emit (`emit.ts` l.719), `backgroundOnWhite`, `unplace` and the Pro7 `backdrop()` are untouched, import
  digests do not move, and decks imported before 0.23.0 are covered too. `'none'` exists only so that an unlocked
  background stays unlocked after a save. Unlock of an object that is not a background deletes the field instead of
  writing `'none'`.

### Where the field must be ignored or copied

- **Not drawn:** add `'lock'` to every set that lists `'locked'` as not drawn or not compared:
  - `packages/domain/src/prerender.ts` `UNDRAWN` l.900;
  - `packages/domain/src/fitHold.ts` `OBJECT_SKIP` l.45;
  - `packages/renderer/src/units.ts` `NOT_DRAWN` l.307;
  - `packages/renderer/src/sprite.ts` l.134, l.158, l.186;
  - `packages/renderer/src/text/pictures.ts` `NOT_DRAWN` l.459;
  - the `Omit<…, 'locked'>` types in `packages/pptx-scene/src/raster.ts` l.225-227.

  Before the commit, run `grep -rn "'locked'"` over `packages` and `apps` (not tests) to find any set added since.
  `clamp.ts` does NOT copy `lock`: the renderer never needs it.

- **Copied:** `packages/domain/src/size.ts` `plainBackground` (l.425-440) copies `lock` with `locked`.
- **Re-import (`importDigest` / `digestMatches`, `packages/importers/src/pptx-core.ts` l.1457-1466):** hash the objects
  with `lock` left out, in both branches. A lock is not an edit (see Owner decisions Q3), so locking an imported object
  does not make its slide read as edited. The digests of every existing slide are unchanged, since an absent key is
  not stringified.
- **Clipboard:** `pastedObject` keeps `lock` through the schema (see the copy rules in item 2). `pastedSlide` also keeps
  `origin.role === 'bg'`, and only that part of the identity (`shapeId` and `ph` are still dropped), behind
  `BG_FIXED_ON`. That way a copied slide's background is still a background: fixed, locked, and changed by the
  Background controls. Off: `pastedSlide` keeps dropping the role, as today.

### Compat rows

- Add `packages/domain/src/schemas.prev16.test-util.ts`, a verbatim copy of 0.16.1's `schemas.ts` at `2465df57`, with
  the "one copy per release" header that `schemas.prev15.test-util.ts` carries.
- Add `packages/domain/src/schemas.compat17.test.ts` with these rows:
  - (a) `lock: 'all' | 'position' | 'none'` is kept, on every object type;
  - (b) a row without it parses unchanged;
  - (c) `lock: 'yes'`, `lock: 3` and `lock: null` are dropped and the object is kept;
  - (d) the 0.16.1 schema strips `lock` and keeps the object;
  - (e) the 0.23.0 output round-trips through parse.

### Digests

- **Protocol** (`packages/protocol/src/version.test.ts` RECORDED): `schemas.ts` is a SHARED source. The schema commit
  re-records the digest at the unchanged version `0.16.1`. It follows the precedent of the #73 and #74 merge entries:
  a comment line says what changed and that "the bump to 0.23.0, the last commit of this pull request, covers it".
  The bump commit then records `{ version: '0.23.0', digest }`. Every commit stays green.
- **Renderer** (`packages/renderer/src/prerender-version.test.ts` RECORDED): `units.ts`, `sprite.ts` and
  `text/pictures.ts` are digested. Record the digest at the same `PRERENDER_VERSION` 2 with a comment of the form
  "same pixels, PRERENDER_VERSION unchanged: `lock` is never drawn". Do not edit `content.ts` or `clamp.ts`
  (`isBackdrop` stays as it is): the new predicates live in the operator.
- **Bake keys:** `apps/operator/test/bakeKeys.test.ts` gains a row: locking and unlocking an object leaves the picture
  key unchanged.

### Rollback to 0.16.1

- 0.16.1 strips `lock` when it saves. User locks are lost.
- Backgrounds read as 0.16.1 always did. A background unlocked in 0.23.0 (`'none'`) is locked again once 0.23.0 opens
  that save.
- No data is lost otherwise. Say so in the ADR's Known limits.

## Item 1: imported backgrounds can't be moved (`BG_FIXED_ON`)

### Which objects

`fixedBackground(o, tools)` in `ops/userLock.ts` is true when:

- `o.origin?.role === 'bg'`, and
- with `OBJECT_LOCK_ON` on, `userLockOf(o)` is `'all'`; with it off, any role `'bg'` object counts.

That covers every role `'bg'` object, whatever its type and whatever `locked` says: the solid or gradient rect, the
extended-frame pair, the white rect plus picture of an alpha, cropped, tiled or effect background, the video poster
`unplace` puts back, and Pro7's backdrop. `isBackdrop` (domain, shapes only) is not changed and keeps serving the
Background ops.

### Rules (on)

- **Not a hit target.**
  - The object's Konva node gets `listening={false}` and no handlers. A press on it reaches the transparent
    `Rect name="bg"` and goes through `pressEmpty`, the same as empty space: a click clears the selection, a drag
    starts a box select (`MARQUEE_ON`), and a long press or Alt-click selects nothing.
  - The backdrop branch of `on.press` (SlideCanvas l.1392-1397) and `marqueeFrom` (l.1332) are not reached for these
    objects. They stay for role `'bg'` objects that are unlocked (`'none'`, with `OBJECT_LOCK_ON`), which behave as
    ordinary objects.
- **Never selected.** These paths drop the object from the selection: `clickSelection`, `marqueeSelection`,
  `selectAllIds` (already the case through `pickable`), `selectObjects` and the undo/redo selection restore. The
  filter goes in one place: the store's `selectObjects`. A unit test proves that no path selects one.
- **Not moved, resized, deleted or reordered on the canvas.**
  - This follows from never being selected.
  - The change guard of item 2 is the backstop when `OBJECT_LOCK_ON` is on. With only `BG_FIXED_ON` on, the backstop
    is the selection filter.
  - Bring forward or Send backward on another object may still pass over it. Z-order stays index-based, as today.
- **Changed only through the Background controls.** These do not need a selection and keep working unchanged:
  - Change background, Remove background and Use presentation background (SlidePanel `SlideBackgroundSection`, the
    empty-canvas menu, the top bar's Background button);
  - Replace on all slides (PresentationPanel);
  - dropping a picture as the background (`pictureToBackground`).

  They pass the guard's `'background'` exemption (item 2).

- **Right-click on a fixed background** opens the empty-canvas menu. With `OBJECT_LOCK_ON` on, the menu gains "Unlock
  background" when the slide has one. That item writes `lock: 'none'` on every role `'bg'` object of the slide in one
  undo step and selects the bottom one. (Since changed: only background pictures are unlocked. A plain colour or
  gradient stays fixed, and the Background section sets its colour.) The same action is a button, "Unlock background", in `SlideBackgroundSection`.
- **Cursor:** the default arrow over a fixed background, never `move`.

Off: 0.16.1 exactly, including the press path documented in `e2e/editor-group.spec.ts` l.359/376 ("a click on it
selects it").

### Tests to write first (failing on the current code with the switch injected on)

- **`apps/operator/test/bgFixed.test.ts` (new):**
  - `fixedBackground` over every role `'bg'` kind: rect, gradient, frame pair, white rect plus picture, poster, Pro7
    backdrop, with and without `locked`, with each `lock` value, both switches each way;
  - the selection filter: click, Alt-click, marquee, select all, `selectObjects` and undo restore never yield a fixed
    background id on;
  - off: the backdrop is selectable (the 0.16.1 case).
- **`apps/operator/test/canvasMarquee.test.ts`:** a press on a fixed background with no drag clears the selection; with
  a drag it box-selects what it covers, never the background.
- **`apps/operator/test/clipboard.test.ts`:** `pastedSlide` keeps `origin.role 'bg'` (only that) on; drops it off.
- **`apps/operator/test/slideOps.test.ts`:** Change, Remove and Replace on all slides still replace a fixed background,
  with the guard on.
- **e2e `e2e/editor-lock.spec.ts` (new, chromium; plus one case in `e2e/ipad/group.spec.ts` for touch).** Import the
  fixture that `editor-canvas-first.spec.ts` l.318 already uses (a slide with an imported background), then:
  - a click on the background selects nothing;
  - a drag from it draws a selection box and the background's box is unchanged in the saved deck;
  - Delete with nothing selected changes nothing;
  - Change background still works;
  - the alpha-on-white fixture of `editor-slides.spec.ts` l.285 behaves the same.
- **`e2e/editor-group.spec.ts` l.359-380.** The owner asked for this behaviour, so it changes: the comment and the
  step that clicked the backdrop now expect no selection. The old expectation stays as a switch-off unit case in
  `bgFixed.test.ts`.

## Item 2: Lock and Lock position only (`OBJECT_LOCK_ON`)

### Behaviour

Lock is stored as `lock` (see "Data change"). Both kinds can be selected by a click, a tap or Shift-click.

**Lock (`'all'`).** The object is selectable but nothing changes it:

- no drag, nudge (arrows or the touch nudge bar), resize, rotate or flip;
- no move or resize from the panel's position and size fields;
- no Align, Distribute or Place (`placeSelection`) for this object;
- no z-order (Arrange) for it;
- no Delete, Backspace, Cut or toolbar Delete;
- no inline typing (Enter or double-click does not start it);
- no crop handles, adjust handles or table cell editing;
- no content writes: text, runs, colour, fill, outline, effects, chart data, picture replace;
- Find & replace skips it, as it skips `locked`.

Copy, Duplicate and Select one work.

**Lock position only (`'position'`).**

- Box, rotation and flips are refused, as are drag, nudge, resize, rotate, Align, Distribute and Place.
- Content stays editable: text, colour, effects, chart data, crop inside the box, picture replace. Z-order works.
- Delete is refused. Canva keeps a position-locked element on the page, and "stays put" covers that.

**Selection.**

- Box select and Ctrl/Cmd+A skip both kinds: `pickable` in `group.ts` also tests `userLockOf(o) === undefined`. A group
  with a locked member is still picked by its other members, as `locked` members are today.
- A drag that starts on a Lock (`'all'`) is a box select, as from empty space (`objectHit` `'locked'`, owner,
  2027-01-01); a click or tap without a drag still selects it. Lock position only is pressed as any object.
- Group (`groupObjects`, `groupCommandFor`) leaves locked objects out. If fewer than two units remain, Group is
  disabled.
- **Mixed selection.** Move, resize, nudge, Align, Distribute and Delete act on the unlocked members only. The
  Transformer gets only the unlocked nodes (the effect at l.1352). One toast says "N locked objects stayed".
- **A locked member inside a group.** The group as a whole does not move or resize (no anchors, `draggable=false`)
  while a member's lock is `'all'` or `'position'`. Ungroup still works. Locking a whole group locks every member.

**The change guard** (the single backstop).

- `lockGuard(before, after, exempt?)` is pure, in `ops/userLock.ts`. It runs in `editorStore.ts` `change()`, right after
  `fileFormGuard`, and refuses with a toast in the same way: "Locked. Unlock it to change it."
- For every object id present on the same slide before and after, with an effective lock:
  - `'all'`: the object must be deep-equal after, ignoring `lock` itself, and still present;
  - `'position'`: `box`, `rotation`, `flipH` and `flipV` must be equal, and the object still present.
- The UI disables what the guard would refuse, so the toast is a backstop and not a flow.
- Exemptions, passed as the second argument of `change` (`{ lockExempt: '…' }`):
  - `'background'`: the Background controls on role `'bg'` objects only;
  - `'slide'`: whole-slide operations (delete, duplicate, reorder, paste of slides, re-import);
  - `'deck'`: deck-wide commands, per Q2;
  - lock and unlock themselves, which change only `lock`.
- **Layouts** (main's slide layouts; owner decision 2026-12-25): applying a layout (`relayoutSlide`, "Apply layout")
  and a layout edit that carries over to its slides (`followLayouts`) apply and skip user-locked objects, as they skip
  `locked` placeholders. A Lock or a Lock position only keeps its box and content (a locked picture box is kept, not
  dropped), and a Lock keeps its place in the stack among the others. The plain backdrop is the slide's background: it
  follows its layout's background as the Background controls change it (the guard checks what the layout carries with
  `'background'`; the edit itself is checked as any other). The same holds for main's layouts from an imported file
  (#85, `relayoutOfFile`): a locked title, box or piece of the layout's art stays where and as it is, and a layout edit
  that moves a picture place leaves a locked one where it is. An empty picture place that is a Lock takes no picture
  ("Add a picture", its double-click, and a picture dropped or inserted on the slide add it on its own; the right-click
  item is disabled); Lock position only takes one, as it takes Replace, and the picture keeps the lock. The Theme
  dialog's "Use on every slide" (main's `ThemeDialog.tsx`) is a deck-wide command and passes `'deck'`, per Q2.

**Undo.** Lock and Unlock are each one `change()` with no coalescing key, so they are one undo step each. Undo restores
the lock and keeps the selection.

**Copies.**

- Slide copies keep `lock`: Duplicate slide (`structuredClone`), in-app copy and paste of slides, and the system
  clipboard through `pastedSlide`.
- Object Copy, Paste and Duplicate drop `lock` on the copy (Q1). The new object can then be moved off the original.

**Backgrounds** arrive locked (effective `'all'`). With `BG_FIXED_ON` they cannot be clicked, so they are unlocked
through "Unlock background" (item 1). Once unlocked they behave as any object and can be locked again.

### UI

**Padlock badge** (clickable).

- A separate Konva node, `name="user-lock-badge"`, on the handles layer. It is not drawn into the object cache, unlike
  `drawLockBadge` (l.571), which is the amber content mark and stays as it is.
- It sits at the object's top-left corner, 20 screen px, with a 44 px hit area under `pointer: coarse`.
- It is shown on every user-locked object of the open slide, in the editor only (never on outputs, thumbnails or
  baked pictures).
- Its glyph: a closed padlock for `'all'`, a padlock with a small move-arrows mark for `'position'`.
- A click or tap unlocks the object (one undo step) and selects it. Its accessible name is "Unlock" or "Unlock
  position", with the tooltip "Locked: click to unlock".

**Options panel** (`ObjectPanel`, OPTIONS_PANEL layout).

- The title row's existing Arrange menu (`ObjectActions`, `arrangeItems`) ends with "Lock" (hint
  `fmtAltShiftShortcut('L')`) and "Lock position only", or "Unlock" while the object is locked. The panel gains no
  control of its own for Lock (owner, 2026-12-25: `test/lookCuts.test.ts`'s bound holds). Under a Lock the four orders
  are disabled (Q4) and Unlock is not, so Arrange stays enabled for it; under Lock position only the orders stay. The
  floating bar's Arrange is the orders alone.
- While locked, a note sits at the top of `NotesSection`: "Locked. Unlock to change it." or "Position locked. Content
  can still be changed." Both carry an "Unlock" button.
- For `'all'`, every section reads read-only: `set` refuses every path, as the `locked` path does for all but
  `'box'`. For `'position'`, the box, rotation and flip controls read read-only.
- `MultiPanel` gets a Lock button with a caret menu ("Lock", "Lock position only"). It applies to every selected object. It reads "Unlock" when
  every selected object is locked.
- Off: none of this is shown.

**Right-click menu** (`editorContextMenu.ts`).

- On an unlocked object, every per-type menu (text l.188, shape l.286, image or video l.355, table l.629) and the
  multi-select block gain a "Lock" submenu with "Lock" (shortcut hint `fmtShortcut('Alt+Shift+L')`) and "Lock position
  only".
- On a locked object the item is "Unlock" with the same hint.
- These items are disabled while the object is locked:
  - Delete and Cut;
  - `arrangeSubmenu` (for `'all'`) and `alignSubmenu`;
  - for `'all'`, the edit items: Edit text, Crop, Replace picture, Change shape.
- The empty-canvas menu gains "Unlock background" (item 1).

**Floating context bar.** A locked object shows only Unlock, Copy and Duplicate (`'all'`). For `'position'` it shows
the content tools without the position ones.

**Decks' top bar and keys** (main's object edits). `lockRefusals` in `ops/userLock.ts` says what a selection's locks
refuse, and the menus are disabled by it. When every selected object is a Lock: Link…, Description…, Picture brightness
and contrast, Paste formatting, the Format menu's text commands, Cut, Delete and Arrange (Order, Align on slide, Space
evenly). When every one is locked and some are Lock position only: Cut, Delete, Align on slide and Space evenly; z-order
and content stay. Ctrl/Cmd+K and Alt+Ctrl/Cmd+Y open nothing on a Lock. In a mixed selection the text commands, Paste
formatting, the painter and Space evenly act on the unlocked members and pass over a Lock, as they pass over `locked`.
Copy formatting and starting the painter read the object and stay enabled.

**Shortcut: Alt+Shift+L** (⌥⇧L on a Mac). It is the shortcut Canva uses for Lock.

- What it does:
  - on an unlocked selection it locks all;
  - on a selection where every member is locked (any kind) it unlocks;
  - on a mixed selection it locks the unlocked members.
- Where it applies: on the canvas only (`keyPlace === 'canvas'`); not while typing on the canvas, not in a studio, not
  on a read-only deck.
- How to read it: match `e.code === 'KeyL'` with `altKey && shiftKey && !ctrlKey && !metaKey`, as Alt+N matches
  `KeyN`. On a Mac, ⌥⇧L types "Ò", so `e.key` is useless. Call `preventDefault()`.
- It lives in `selectionKeys.ts` as a new `lockShortcut(e, ctx)` and is wired in `EditorView` after the
  `selectionShortcut` block.
- **How it was checked as free:**
  - The editor's `onKey` (`EditorView.tsx` l.520-680) binds Ctrl/Cmd+S, Alt+N (`KeyN`), Ctrl/Cmd+F,
    Ctrl/Cmd+Z/Y/Shift+Z (`editorKeys.ts historyKey`), Ctrl/Cmd+C/X/Shift+V, Ctrl/Cmd+A/G/Shift+G (`selectionKeys.ts`),
    Ctrl/Cmd+D, the table keys, Delete/Backspace, the arrows, Enter and Escape.
  - In fields: FormatBar `shortcutOf` binds Ctrl/Cmd+B/I/U; Ctrl/Cmd+Shift+V is bound in ObjectPanel, SlideCanvas and
    TableTools; `noteEditing.ts` binds Ctrl/Cmd+B and Alt+Up/Down; the Lyric Script binds Alt+Enter; RegularFrame
    binds Ctrl/Cmd+K globally.
  - The live keymap (`DEFAULT_KEYMAP`, which holds Ctrl+Shift+L "launch outputs") is detached while the editor is open
    (`Surfaces.setKeyboard(false)`). The editor never reaches it.
  - `grep -rnE "KeyL|altKey.*shiftKey|Alt\+Shift"` over `apps/operator/src` and `packages` finds no other Alt+Shift
    binding and no `KeyL`.
  - Browsers: Chrome, Edge and Firefox on Windows, macOS and Linux reserve no Alt+Shift+L. ChromeOS uses it to focus
    the shelf, as it does for Canva (Q6).
  - A failing-first unit row in `editorKeys.test.ts` asserts that no other editor key function answers Alt+Shift+L.

### Tests to write first

- **`apps/operator/test/userLock.test.ts` (new).**
  - `userLockOf`: the table above, both switches each way.
  - `lockGuard`, refused for `'all'`: box, text, runs, style, fill, effects, delete, reorder.
  - `lockGuard`, for `'position'`: box, rotation, flips and delete refused; text, style and reorder allowed.
  - `lockGuard`, allowed: the lock and unlock themselves, and every exemption.
  - Unlocked objects are never refused.
- **`apps/operator/test/editorStoreLock.test.ts` (new).** `change()` refuses a guarded write with a toast and records
  no history step. Lock and Unlock are one undo step each. Undo keeps the selection.
- **`groupOps.test.ts`, `selectAll.test.ts`, `marquee.test.ts`, `canvasMarquee.test.ts`, `groupCreate.test.ts`.**
  - Box select, select all and Group skip `'all'` and `'position'`.
  - In a mixed selection, `moveObjects`, `transformGroup`, `deleteObjects`, align and distribute
    (`moveSelectionUnits`) change only the unlocked members.
  - A group with a locked member does not move.
  - Off: 0.16.1 results.
- **`selectionKeys.test.ts` and `editorKeys.test.ts`.** `lockShortcut`: `KeyL` with Alt+Shift on the canvas (also the
  Mac "Ò" event); none in a field, a dialog, a studio, while typing, or on a read-only deck; none with Ctrl or Meta.
  No other binding answers it.
- **`contextMenu.test.ts`.** The Lock submenu and Unlock, with their hints, for each per-type menu; Delete, Cut,
  Arrange and Align disabled when locked; "Unlock background"; off: no item.
- **`objectPanelGroups.test.ts`, `multiPanel.test.ts`, `arrangeLock.test.ts`.** Arrange's Lock items (they lock and
  unlock; under a Lock only Unlock is enabled), the note with Unlock, read-only sections per kind, the MultiPanel lock;
  off: absent.
- **`layoutLock.test.ts`, `fileLayouts.test.ts`.** A layout applied and a layout edit carried over skip the locked
  objects (Ordo's layouts and those of a file); a Lock picture place takes no picture and a Lock position only one keeps
  its lock; the Theme dialog passes `'deck'`; off: main's results.
- **`songLock.test.ts`** (main's songs in a deck, #91). A lock goes to every singing of a section; in a song pasted
  into a deck one chorus typed reaches the other with no refusal (`songFollowGuard`), a locked lyric is refused in
  either; "Only this one" and "Make it match again" pass as whole-slide writes, and the Song bar passes `'slide'`
  (order, lines), `'deck'` (look) and `'background'`; off: nothing is read.
- **`clipboard.test.ts`, `clipboardSafety.test.ts`, `slideOps.test.ts`.**
  - Slide copy keeps `lock` through Duplicate slide, the in-app paste and `pastedSlide`.
  - Object paste and duplicate drop it.
  - The fuzz corpus (`clipboardHtml.fuzz.test.ts`) adds random `lock` values: malformed ones are dropped and the object
    is kept.
- **Domain.** `schemas.compat17.test.ts` (above); `prerender.test.ts` and `bakeKeys.test.ts`: lock changes no key;
  `size.test.ts`: `plainBackground` keeps `lock`.
- **Importers.** `pptx-files.test.ts`: `digestMatches` is true after a lock is set on an imported object.
- **e2e `e2e/editor-lock.spec.ts`** (chromium; touch cases in `e2e/ipad/group.spec.ts` under WebKit when
  `PLAYWRIGHT_BROWSERS_PATH=/home/user/pw-webkit` is set):
  - Lock from the panel's Arrange menu: a drag, the arrows and Delete leave the box and the object unchanged in the saved deck; the
    badge is shown; a click on the badge unlocks; Ctrl/Cmd+Z locks it again.
  - Lock position only from the right-click menu: typing still edits the text; a drag does not move it.
  - Alt+Shift+L locks and unlocks.
  - Ctrl/Cmd+A and a box select leave a locked object out.
  - Duplicate slide keeps the lock.
  - "Unlock background" makes an imported background draggable, and a later Lock makes it fixed again.

## Item 3: "Select one" in the multi-selection panel (`MULTI_SELECT_ONE_ON`)

- In `MultiPanel.tsx`, under the "N objects" heading, add `<Select label="Select one" value={primary.id}
options={selected.map((o) => ({ value: o.id, label: objectLabel(o) }))} onChange={(id) => selectObject(id)} />`.
- Reuse `objectLabel` from `GroupPanel.tsx` (export it if it is not exported) and `selectObject` from `editorStore.ts`
  l.654. This is the same control as `GroupNoteView` l.138-143.
- Picking a member selects it alone. A group member then opens with its group outline dashed (`GROUP_INSIDE_ON`), as
  Alt-click does.
- Locked objects are listed and can be selected. Fixed backgrounds are never in a selection, so never in the list.
- On iPad it is the native-size Select (44 px), so a member can be picked without a long press.
- Off, or with `MULTI_PANEL_ON` off: unchanged.

**Tests first.**

- `multiPanel.test.ts`: the Select lists the selected objects in z order with their labels; choosing one calls
  `selectObject` with that id; off: absent; with `MULTI_PANEL_ON` off, the GroupNote's Select one is still the only
  one.
- e2e: `e2e/editor-options.spec.ts` (l.242-250 block) selects two objects, picks one from Select one, and the panel
  shows that object. `e2e/ipad/group.spec.ts` (l.139-145) gets the same with a tap.

## Item 4: Bake E5 confirmation and a full e2e run (no switch)

**E5 is** `e2e/bake.spec.ts` "E5 Go live stops a picture that is being made…" (l.287-324).

- Its bound is unchanged: 500 ms "the picture stopped" at l.316, and 120 s "a picture is being made" at l.310.
- The fix under test is `27ddd0af` ("a slide reads ready only once its picture no longer shows as running", unit B16 in
  `apps/operator/test/bakeService.test.ts`).

**Confirmation.**

- Run the whole `e2e/bake.spec.ts` alone, 20 times at the branch head:
  `flock /dev/shm/b1/heavy.lock taskset -c 0,1 env CHROMIUM_KEEP_GL_SWITCHES=1 CI=1 npx playwright test e2e/bake.spec.ts --project=chromium --retries=0`.
  It is a serial spec, so E6, E8 and E7 run each time too.
- Pass: 0 failures in 20. Before the fix the head failed 3 in 13, so 0 in 20 has under 1% chance if nothing changed.
- If any run fails, keep the log. Run the base `2465df57^` (0.16.1 main) 20 times the same way, and treat the failure
  by the rule: a failure seen only on the head is a blocker, diagnosed and fixed failing-first, never retried away.

**Full e2e run.**

- Then run `pnpm e2e` (chromium projects, the standard local command above without a file filter) once at the head
  after items 1-3 and 6 land.
- WebKit iPad projects run with `PLAYWRIGHT_BROWSERS_PATH=/home/user/pw-webkit`. Never run `playwright install`
  against `/opt/pw-browsers`.
- The three known failures (`e2e/known-failures.ts`: Canvas 2D GPU crash, arm L hook, prepare.away gap) warn and pass,
  as the owner ordered. Every other failure is a blocker.

**Record** the counts, durations and log paths in the ADR's evidence section. Do not record private names.

## Item 5: The release record (0.23.0) and the bump

**Record.** (Owner 2026-12-25: ships as the next minor after main's, now 0.23.0. ADR 0020 keeps its name and its 0.16.0 wording; main owns ADRs 0021 to
0027.)

- A new ADR, `docs/adr/0028-release-0.23.0.md`, at the next free number (0024 to 0027 went to main's songs and accounts), and its row in `docs/adr/README.md`. It records:
  - that the roadmap work of ADR 0020 shipped in 0.17.0 (PR #76 with Decks, #78), and that this release adds
    fixed imported backgrounds, object locks and Select one, with the owner's decisions;
  - the switch rows for `BG_FIXED_ON`, `OBJECT_LOCK_ON` and `MULTI_SELECT_ONE_ON`;
  - the volunteer-facing lines: "Backgrounds from PowerPoint and ProPresenter stay put"; "Lock and Lock position
    only"; "Select one";
  - the rollback note;
  - the E5 and full e2e evidence;
  - the named follow-ups (the opaque flag across prepare workers at 3840; wordart envelope hinting).

**Checks before the bump.**

- `node tools/bundle-report.mjs --check`.
- If it fails, stop and ask the owner. The one extra `--write` approved on 2026-12-24 was for PR #76's close; do not
  assume it carries over.

**Last commit.**

- `APP_VERSION = '0.23.0'` (`packages/protocol/src/index.ts` l.7), the next minor after main's (check main just before;
  if it moved, merge it first and take the next minor after its version).
- `RECORDED = { version: '0.23.0', digest }` in `packages/protocol/src/version.test.ts`, with its comment entry.
- Nothing else in that commit.

## Item 6: Review findings after the PR #76 merge

- Findings that land after `2465df57` come in as their own commits on this branch, before the rename and the bump.
  That includes the known-failure wrapping review (`e2e/known-failures.ts`, `known-failures.test.ts`, the wrapped
  checks in `e2e/chaos-output.spec.ts`, `e2e/prerender-arms.ts`, `apps/output/src/prepare.away.browser.test.ts`, and
  the `docs/handoff-*.md` docs).
- Each finding gets a failing-first test where it is a behaviour, keeps the owner's rule (only the one failing check
  per test is wrapped, it still runs and warns loudly, everything else fails normally), and never widens the
  registry.
- A finding that would change a bound, a ceiling or a wrapped check's scope goes to the owner.

## Commit order

1. `docs: follow-up 0.17.0 spec` (this file; renamed in its wording to 0.23.0 at step 12).
2. Item 6 findings, each as its own commit, whenever they land (any point before step 11).
3. Item 3: `multiPanel` tests first (failing), then `MULTI_SELECT_ONE_ON` and the Select.
4. Data: the `lock` field, `schemas.prev16` and `compat17` rows, the not-drawn sets, `plainBackground`, the
   `importDigest` strip, and the protocol and renderer digests recorded at unchanged versions.
5. `ops/userLock.ts`: `userLockOf`, `fixedBackground`, `lockGuard` with their unit tests first; the switches in
   `editorTools018.ts` (both off in this commit).
6. Item 1: the selection filter, canvas `listening`, the `pastedSlide` role, the tests; `BG_FIXED_ON` on. The
   `editor-group.spec.ts` change goes in the same commit.
7. Item 2, guard and selection: `change()` guard with exemptions, `pickable` and `groupObjects` and mixed-selection
   ops, the Transformer nodes, drag and nudge, unit tests first.
8. Item 2, UI: badge, panel, MultiPanel lock, right-click menu, floating bar, `lockShortcut`, "Unlock background";
   unit tests first; `OBJECT_LOCK_ON` on.
9. Item 2, copies: slide copy keeps the lock, object copy drops it; clipboard tests.
10. e2e: `e2e/editor-lock.spec.ts`, the `editor-options` and `ipad/group` cases.
11. Item 4: E5 × 20 and the full e2e run (no code). The evidence goes into the ADR in step 12.
12. Item 5: ADR 0028 with the switch rows and the evidence, this spec's 0.23.0 wording; `bundle-report --check`.
13. `APP_VERSION 0.23.0`: the bump and protocol RECORDED, last.

Steps 3 and 4-10 are independent and can run in parallel worktrees. Merge them in this order. Every commit passes
typecheck, biome and the unit suites it touches.

## Owner decisions (2026-12-24)

The owner answered every open question on 2026-12-24. These answers are current; the items above follow them.

- **Q1. Copying a locked object.** An object Copy, Paste or Duplicate (not a slide copy) is unlocked: the copy drops
  `lock`, so it can be moved off the original. Slide copies keep locks.
- **Q2. Deck-wide commands on locked objects.** Apply theme, Replace on all slides (background) and replace a font
  everywhere change locked objects: they are deck-wide, not edits of one object, so they pass the `'deck'` exemption.
  Find & replace skips locked objects, as it skips `locked` art.
- **Q3. Re-import of a PowerPoint slide.** Locking is not an edit (the slide still reads as unedited), and a re-import
  carries `lock` over to the new object with the same `origin.shapeId`.
- **Q4. Z-order.** Lock refuses Bring forward and Send backward. Lock position only allows them.
- **Q5. Delete under Lock position only.** Refused (it "stays put").
- **Q6. Shortcut.** Alt+Shift+L (Canva's) toggles Lock. ChromeOS uses it for the shelf.
- **Q7. Opaque flag across prepare workers (3840 shadows).** Left for later: not in this PR. It stays a named
  follow-up for a later release (carry the opaque flag across prepare workers, measured at 3840 against 0.16.1, with
  the renderer digest and `PRERENDER_VERSION` handled by the pixel rule).
