# B1 "Pictures on" (0.13.0): release-notes draft

Draft of the sections of the pull request description that are the release notes (there is no CHANGELOG file;
guidance 19 section 6). Integrate moves this text into the PR body and ADR 0017; like the rest of
docs/design/29-b1/ it does not land on main (O10). Started by JoinFix (2026-12-04); later steps add to it.

## Known exceptions

- **The asset worker's slide draw is one turn (owner Q142).** Slide draw and picture prepare work in the asset
  worker is sliced at 50 ms so the worker's heartbeat keeps coming (Q128.a), except the slide draw itself: it stays
  one uninterrupted turn, typically 40-53 ms and at most about 100 ms on a 2-CPU machine. The watchdog's 120 ms
  heartbeat limit still holds over it (a beat comes before and after the draw). Splitting it needs one more canvas per
  layer (about 8 MB at 1080, 33 MB at 4K) and is on the post-B1 list (guidance 36 #37).
- **The flip away from a shown picture costs the renderer more than a plain flip (owner Q140, kept deferred).** On a
  2-CPU hub with LibreOffice a plain GO that leaves a shown picture flips with a median of about 33 ms and a 99th
  percentile of about 84 ms, against 11 and 35 ms with pictures off: the render worker composites the outgoing
  1920 picture during the fade (Q118/O1 defer banded draws of a finished picture). No plain GO was over the 183.3 ms
  bound in the runs so far. Arm H blocks only on a plain GO over 183.3 ms; the split is printed as evidence. On the
  post-B1 list (guidance 36 #36).

## Watchdog on a new asset worker (owner Q139)

- A newly started or replaced asset worker is allowed 400 ms without a heartbeat until its first job ends (its first
  drawings load fonts and make the first canvas); after that the 120 ms limit applies. A worker that never beats is
  still replaced, at 400 ms. The no-progress limit (400 ms) is unchanged.
