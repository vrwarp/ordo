# GateFix12: gate epoch 12's stop (editor-format :216 draft dialog; units-live :192 by 0.13 ms)

Worktree /home/user/wt/GateFix12, branch b1r/GateFix12 from origin/claude/gallant-cray-w126y8 at 5ab8da8; a main
4c712d2 worktree of its own at /home/user/wt/GateFix12-main for the comparisons. The stop: epoch 12 (O62) at code key
58e272b4c93afe43, tier 3, the first item e2e-chromium (with the switch, retries 0, 4 CPUs): 2 of 150 tests failed
(docs/design/29-b1/notes/gate.md, epoch 12). Stop 1 is fixed in the product, failing-first. Stop 2 was diagnosed
(below) and is not fixed: no cause in our code, and it fails on main under the same conditions. How the gate judges it
is the owner's (ask 1). APP_VERSION unchanged (0.12.5). No test, bound, timeout or tolerance was loosened, skipped or
voided. Raw logs: scratchpad b1r/GateFix12/ (`unit-red*.log`, `mut-gf12*.log`, `ef-*.log`, `ul-*.log`, `parse.py`;
the units-live debug print used below was local and is not committed).

## Stop 1: editor-format.spec.ts:216, 'Restore unsaved drafts?' after Save and reload (fixed)

Cause (the gate's reading, confirmed in code): apps/operator/src/state/draftJournal.ts removes a saved draft from the
IndexedDB journal through a 400 ms debounce and a chain of async writes. A reload right after Save (216 ms in the
gate's trace) runs before that removal. `pagehide` calls `journalFlushNow()`, but the page can unload before its
writes land. The reloaded editor then finds the older typed draft (no `autofit: 'shrink'`), which differs from the
hub's copy, and asks. A user who saves and reloads at once gets the same dialog. Restore is its default button, so they
could bring back an older draft over their saved work. Pre-existing: these files are unchanged since main 4c712d2.

Fix (ba53374): removal marks. `journalRemove` also writes `{key: Date.now()}` to localStorage (`ordo-drafts-removed`)
at once, and that write survives a reload. `journalReadAll` skips, and removes again, any entry written no later than
its key's mark. The mark is cleared only once the removal has reached IndexedDB. Two edge cases:
- `journalPut` lowers a same-millisecond mark to `updatedAt - 1`, so a draft written in the millisecond its key was
  removed is kept (opening a deck, then editing it).
- `journalClearAll` clears every mark.

Storage errors are caught, as before. Without localStorage (node), the journal behaves as before.
`setDraftJournalBackendForTests(store, marks)` takes the mark store, so a unit test can model a reload: in-memory queue
lost, IndexedDB and localStorage kept.

Tests (apps/operator/test/unsavedDrafts.test.ts), each shown red first:

- 'a reload right after Save does not offer the saved draft back, though the journal removal had not landed'. Red
  against the old draftJournal.ts (unit-red.log, unit-red2.log): `no Restore dialog for a draft that was saved:
  expected "choiceDialog" to not be called at all, but actually been called 1 times`. It also checks that the stale
  entry is removed from IndexedDB and that the mark is cleared.
- 'a reload while pagehide's flush of the removal is still in flight does not offer the saved draft back'. Its backend
  is frozen: writes never land. Red against the old draftJournal.ts (unit-red-pagehide.log) with the same message. It
  was added by the lens 4 review below.
- 'a draft written in the same millisecond as its removal is kept after a reload' (Date.now pinned).
- 'a draft edited again after Save is still offered after a reload'. This guards against over-dropping. It was green
  on the old code, as it should be, and its red is gf12c.

Mutations (tools/mutations/gf12a-e, `pnpm mutate <id> -- npx vitest run apps/operator/test/unsavedDrafts.test.ts`,
all red as expected with each Expect matched, 22:17-22:52Z):

| id    | mutation                                 | red assertion                                                                                |
| ----- | ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| gf12a | journalRemove writes no mark             | `no Restore dialog for a draft that was saved: ... been called 1 times`                      |
| gf12b | a landed removal leaves its mark         | `the removal mark is cleared once the removal has landed: expected 1 to be +0`               |
| gf12c | the read drops every marked entry        | `expected [] to deeply equal [ 'pres:p1' ]`; `expected "choiceDialog" to be called 1 times`  |
| gf12d | journalPut does not lower a same-ms mark | `expected [] to deeply equal [ 'pres:p1' ]` (the same-millisecond test)                      |
| gf12e | mark cleared when the write starts       | `no Restore dialog for a draft that was saved: ... been called 1 times` (pagehide test only) |

e2e, the unchanged spec, with the gate's flags (CHROMIUM_KEEP_GL_SWITCHES=1, retries 0, `--repeat-each=20`, 4 CPUs,
not pinned, heavy lock):

- Before the fix (22:42-22:49Z: the old draftJournal.ts built in this worktree, otherwise ba53374's tree): 1 of 20
  failed (repeat 1). It timed out behind the 'Restore unsaved drafts?' backdrop, and the dialog was in its trace.
- After the fix: 20 of 20 passed at 22:19-22:22Z (ef-x20.log), and 20 of 20 again at 22:49-22:51Z (ef-post-x20.log).
  That is 40 of 40.
- The gate's own counts: 4/10 at head and 3/10 on main. Main 4c712d2 gave 0/10 at 22:41Z here, so the race's rate
  drifts with the machine.

Checks at 27e1236: typecheck 0; `biome check .` 0 errors (31 warnings, as before); operator unit tests 126 files,
1450 passed; tools tests 50 files, 772 passed; the whole unit suite (`pnpm test`, `taskset -c 2,3 nice -n 19`,
22:57-23:10Z) 636 files, 8101 passed, 1 skipped, 0 failed. Rerun after the final rebase: see the commit that pushes
these notes.

## Stop 2: units-live.spec.ts:192, the GO 50 ms after the arm flipped 17.13 ms after its GO time (not fixed)

From the gate's trace (diag-e12a1/units-live-*/trace.zip: the API calls and the telemetry and state polls) and the
output's own log:

- The GO for cue 6 was sent at test time 622 ms (the last three digits of ms), `at` = 655. The hub answered the POST in
  9.9 ms; the other GOs in this test took 2-4 ms.
- Telemetry: `frameMs` 16.666, `lateFlips` 0, flip at 672.13. `isLateFlip` counts a flip as late only when its
  request came in earlier than `at - frameMs/2`. So the flip was not late by the product's rule: the slide the flip
  waited for was not ready at `at`.
- The output's log: `sl|...|6|...: shown with 1 part(s) drawn late (its job 79 ms: wait 0, busy 43, draw 29)`,
  stamped 658. The hurried arm job finished 3 ms after `at`. The flip went on the next frame, at 672.13 (17.13 ms).
  In the same run the jump's slide drew in 13 ms.

How the step works (asset.worker.ts `turnWait`, test mode `?unitTurnMs=40`): the arm of cue 6 makes its line art in
turns, with a 40 ms wait after each. The GO ends the wait (a hurry) and the slide is drawn without the line art. So the
flip is on time only when GO delivery, the slide's draw and the hand-over to the render worker all fit in the test's
33 ms lead plus half a frame.

A local debug print gave the same job line for every repeat, alone, gate flags, 4 CPUs, heavy lock (`parse.py`;
margin = `at` minus the job's done time):

| side (UTC)                     | failed | flip ms median (min..max) | margin ms median (min..max) | job ms | draw ms median (max) |
| ------------------------------ | ------ | ------------------------- | --------------------------- | ------ | -------------------- |
| head 33445bf+fix, 22:30-22:33Z | 0/20   | 0.7 (-8.1..10.8)          | 11 (3..18)                  | 64-86  | 13.5 (21)            |
| main 4c712d2, 22:33-22:40Z     | 1/20   | 3.2 (-8.2..13.2)          | 7 (-8..14)                  | 71-91  | 15 (25)              |

Main's failure was the jump step of the same test (`Received: 19`). Main's GO-after-arm margin was negative three times
(-7, -8 and -2 ms; the frame grid saved them). Main's head-to-head numbers are no better than the head's. So the gate's
miss is the tail of a race that main has too:

- The 33 ms lead must cover GO delivery and a slide draw of 10-29 ms.
- In the gate run the draw took 29 ms, 30 minutes into the suite. The head's alone maximum here was 21 ms, main's 25.
- The hub's answer was also slow (9.9 ms against 2-4).

Nothing in B1 makes the hurried arm slower than main's. Fix's O24 work found the same test sensitive to frame cadence
on 2 CPUs (O29: head 25/40, main 31/40).

A product change would have to draw the base slide earlier, or in parallel with unit making. That changes how an arm
works (design/29), and a test change would move the 17 ms bound or the 33 ms lead. Both are the owner's, so nothing
was changed (ask 1).

## Lens 4 (test honesty) review of the fix (guidance 26)

1. Mutations: each new test has a committed mutation, run at this head, red for the stated reason (table above). The
   runner's exit was 0 with every Expect matched; no compile error or timeout counted as red.
2. The claim is: 'after Save or Discard, a reload never offers the saved draft back, and a draft edited later still is'.
   Weakest programs checked:
   - (a) no mark: gf12a.
   - (b) the mark is never cleared: gf12b. The marks would grow forever, and a later stale entry of the same age
     would hide.
   - (c) every marked entry is dropped: gf12c, which loses real work.
   - (d) a same-millisecond put is dropped: gf12d.
   - (e) the mark is cleared when the write starts, not when it lands. The first three tests passed under it, which
     is a finding. Fixed by the pagehide-in-flight test (frozen backend) and mutation gf12e (ffab54a, 27e1236).
     3-5. Not applicable: no picture arm, stand-in, report-only or bound in this change.
3. e2e/, playwright.config.ts and every existing expect are unchanged. No `.skip`, `.fixme` or retries. The e2e
   evidence is the unchanged spec at the gate's flags, before and after.
4. Labels: the unit tests model a reload with in-memory stores (MemoryJournal, MemoryMarks). The browser fact they
   rest on, that a localStorage write survives an immediate reload, is shown only by the e2e A/B (1/20 before, 40/40
   after). It is an e2e result, not a unit one.
5. Fakes: MemoryMarks accepts what localStorage accepts, and the code catches localStorage's quota throw. MemoryJournal
   `frozen` models an unload during in-flight IndexedDB writes. No test passes only because of the fake: removing the
   fix makes them fail.

Verdict: PASS after the gf12e addition. Not verified: Safari's localStorage behaviour on an iPad reload (no WebKit
here; CI's iPad projects run the editor specs).

## Runs (all under the heavy lock, 4 CPUs, not pinned, one at a time)

- 22:19-22:22Z build; editor-format :216 x20 at ba53374: 20/20.
- 22:30-22:33Z units-live :192 at head x10 + x10 (debug print): 20/20.
- 22:33-22:40Z units-live (main's :199) at main x10 + x10 (debug print): 19/20.
- 22:41-22:42Z editor-format :216 x10 at main: 10/10.
- 22:42-22:51Z editor-format :216 x20 with the old journal: 19/20 (1 dialog). Rebuilt with the fix, x20: 20/20.

## Asks for the owner

1. (blocking for another epoch) units-live :192 on 4 CPUs under the switch. The miss was one hurried arm job that
   finished 3 ms after its GO time: GO delivery plus a 29 ms slide draw, against the test's 33 ms lead. Main has the
   same race: here, alone, 1/20 failed (the jump step, 19 ms), and three GO-after-arm jobs finished 2-8 ms after their
   GO time. The head was 0/20, its margin at least 3 ms. Decide how the gate judges it: for example, list it with O29's
   2-CPU limit as main's, with these counts, or change the product's hurried arm (draw the base slide before or beside
   unit making), failing-first. Nothing was loosened here.

## Open

- Nothing of this step's own work. Stop 2 waits on the owner (ask 1).
- Not done: tier 3's other items, which no epoch has run. That is the next epoch's work.
