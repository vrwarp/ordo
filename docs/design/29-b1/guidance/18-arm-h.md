# 18. Arm H late plain GOs: ranked causes and decisive experiments

Advisor note, read-only, from branch claude/gallant-cray-w126y8 docs (rebuild-plan.md, recovered-knowledge.md, recovered-history.md, notes phase0/A/B/D, D-hub-go-cpu.jsonl). No code was run. Percentages are my judgement, not measurements.

## Evidence that constrains the answer

- Round 8: plain GOs (cue with no picture) flipped 126/188/270 ms late in 3 of 7 runs at taskset 0,1 on the LO hub; off arms 0-1 late; 3/3 green at 4 CPUs. The "later 2/10" figure is from the brief; I did not find it in the three docs.
- The defect predates the flip reorder: recovered-history line 28 records the same gate (G6, LO hub) failing with 2 late flips of 8/31/139 ms against 0 off, before d0b8c00 existed. That weakens the reorder hypothesis.
- Hub work at the GO is measured and small (D8): delta p50 1.2-1.3 ms in every variant, worst of 600 GOs 19.7 ms, goLive 419-647 ms on and off alike. D8 did not measure the output's cache fill (220 MB with the 3840 copies, 44 MB screen-only) or a running bake.
- Phase 0 on main, 2 CPUs: the asset thread has non-preemptible slices of p99 52-115 ms, max 143-170 ms; "a GO that lands on such a slice waits for it". One next-cue warm job per GO, 0.6-1.3 s wall.
- Arm I (Q118) shows the same magnitude from picture work: waits of 112-156 ms behind a 178 ms picture draw slice.
- The numbers look like the give-up path: arm L saw the give-up timer due at +123 and firing at +158, and a fallback draw of 137 ms. 126 is about the timer alone, 188 about timer plus a short draw, 270 about timer plus a 137 ms draw. This is suggestive only, from three values.
- At taskset 0,1 Phase 0 saw the compositor fall to '2d' and WebGPU device loss, so the render thread is on a software path at 2 CPUs.

## Step 0 (before any toggle matrix): attribute each late GO from one batch

Run pictures-on (current order, no admission) x20 at taskset 0,1, LO hub, sequential layout, with the flip ring, the link trace and the asset spans dumped per run. With a true rate of 20-43% this gives about 4-9 late GOs. Classify each one with this table. It costs one batch and often makes half the matrix unnecessary.

| Observation for the late GO (GO record to flip record)                                                                          | Class                                       |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Link trace has a probe, picture job or give-up timer record for the plain cue itself                                            | H3 wait path                                |
| Asset span of the NEXT cue's picture (or its prepare slice) overlaps GO to fallback start, and the render ring has no stall run | H1 asset-thread collision                   |
| Render ring has a stall run between GO and flip that overlaps a picture bitmap arriving or uploading                            | H4 render-thread upload                     |
| Render ring stall run, and also asset beat gaps, with no picture span overlapping either                                        | H2 process contention (or H6 GC, see below) |
| Flip ack `missing`, or two live-draw jobs for the same cue                                                                      | H5 reorder or eviction                      |
| GO record itself is late against the hub send time                                                                              | H7 hub or socket                            |

Every arm must assert dropped===0 on both rings first; an attribution from a wrapped ring is void.

## Ranked causes

### H1. Next cue's picture job collides with the plain GO's live draw on the asset side (about 35%)

The plain GO needs a live draw on the asset thread. With pictures on, each GO also starts a read, decode and prepare for the next cue's picture. Slices are not capped yet (B.md: 143-170 ms slices remain), and the magnitude matches arm I's picture-held waits.

- Experiment: toggle (c) (next cue's picture job suppressed) x10, then x10 more if it is clean. Compare with the Step 0 batch.
- Decision: (c) at 0 late in 20 while the on batch has 4 or more late means H1 or H4; split them by the ring (table above). If (c) still fails at the same rate, H1 and H4 are out.
- Fix, in scope: the admission rule (e) in C1 (no R2 job starts while a live job is queued or just after a GO; start the next cue's picture only after the live cue's flip presented), and the Q128(a) 50 ms cap on slide draw and picture prepare slices (owner-approved, a B task).
- Not in scope: a GO that arrives unannounced in the middle of a picture slice that already started. Admission cannot help there. That residue needs banded picture draws, deferred by Q118. If (e) leaves a residue of this exact form, report its rate with evidence, as Q118 does for arm I. Do not loosen the gate.

### H2. CPU contention from pictures-on background work outside the GO path (about 25%)

"First GO after an import with no picture" is the moment a LibreOffice hub may still be baking and the output may still be filling its cache. This fits LO hub only, 2 CPUs only, green at 4 CPUs, and lateness that is not frame-quantised. D8 itself names the fill as a plausible contributor.

- Check first, no toggle: confirm from hub code or logs whether a bake runs during the H window (the seeding helper mentions `paused_during_service`, so it may already pause). Sample soffice and hub-tree CPU ticks over the window with the /proc sampler in tools/b1/hub-go-cpu.ts.
- Experiment: two extra variants beyond (a)-(e), both cheap: (f) bake idle, rows pre-seeded through the PUT helper (D3); (g) fill restricted to screen files or delayed until after the window (D8's own request). x10 each.
- Decision: late rate falls to the off level with (f) or (g) while (c) does not help means H2. Toggle (d) alone cannot separate H2 from H1/H3, because absent rows remove the fill, the picture jobs and the wait path together.
- Fix, in scope: screen-only fill (C1 applying `screenFiles`, D2), fill deferred out of the admission window, bake paused or niced while live (D). No banding needed.

### H3. The plain GO itself takes the picture wait path (about 20%)

The 126/188/270 pattern matches a give-up timer plus a fallback draw. A plain cue could enter the wait if rows arrive late, a row exists in a pending state during the bake, or the probe is awaited on a busy thread. This is mutation m13's subject ("plain GO runs probe/job/timer").

- Experiment: Step 0's first table row decides it with no extra run. Confirm with (d) against (c): (d) clean and (c) still late points here. Unit C11 (plain GO stream equals base) is the by-construction guard.
- Fix, in scope (C1): a cue with no row never probes, never starts a picture job or timer. Q119 already softens this in the rebuild (the fallback starts at the GO), so the symptom may shrink to a probe await. Still prove the stream equality end to end, because Q119 hides the cause without removing it.

### H4. Render-thread stall: bitmap upload or rAF starvation on the software path (about 10%)

A 1920x1080 upload on a '2d' or software-GL compositor at 2 CPUs can block the frame that should flip the plain cue.

- Experiment: same toggle as H1, (c); the ring separates them (stall run between GO and flip, coincident with a picture bitmap arrival). Print the compositor kind per run; if all late GOs are on '2d' runs, say so.
- Fix, in scope: do not hand a next-cue picture to the render worker while a GO is unpresented (hold it on the asset side; A's per-`at` upload hold already exists). Not in scope: an upload that is already in progress when the GO arrives; splitting it is banding, deferred by Q118.
- rAF starvation with no picture overlap falls under H2.

### H5. Arm/flip reorder (about 5%)

The defect was seen before d0b8c00, and Track A now protects the armed target (`expectFlip`, `holdFlip`, revalidation), so sender order matters less.

- Experiment: toggle (b) x10. The signature is a `missing` ack or a second live draw, not a slow first one.
- Decision: (b) differs from the current order by more than 2 late runs in 10, or any `missing` on a plain GO. Otherwise close it and record that d0b8c00's order is cleared on the rebuilt code only.
- Fix, in scope (A and C1).

### H6. GC pause (about 3%)

PNG bytes, the fill passing through the JS heap and closed bitmaps could trigger a major collection. 270 ms is long for a GC alone, so it is more likely an amplifier.

- Experiment: no toggle. Launch Chromium with `--js-flags=--trace-gc` for the investigation runs only and match Mark-Compact times to late GOs. Signature in the ring: a stall or beat gap with no span overlap and no process CPU spike.
- Fix, in scope: stream the fill to OPFS without holding buffers, reuse buffers.

### H7. Hub goLive or W33 work at the GO (about 2%)

D8 nearly rules it out (max 19.7 ms of 600 GOs).

- Experiment: none new. Check the late GOs' GO records against hub send times in Step 0; use (d) only as a cross-check.
- Fix: none proposed (D8 agrees).

## Run order and budget

1. Step 0 batch (on x20) and the off window (a) x10, sequential, never paired in one run.
2. (c) x10; if clean, x10 more. In parallel by reading only: the bake and fill check for H2.
3. Only what Step 0 still leaves open: (f)/(g), then (b), then (d).
4. (e) admission last, as the fix candidate, x10 before the 30-run acceptance.

Statistics: at a 43% true rate, 0 late in 10 has probability 0.4%; at 20% it is 11%. So a clean 10 is decisive only if the on batch reproduces near the round-8 rate. If the on batch shows about 2/10, use 20 runs per variant before calling a toggle clean. If the on batch shows 0/20, the rebuild (Q119, stack protection) has changed the defect: say so and rely on the 30-run gate, do not claim a cause.

## Scope summary

- In scope for B1: admission rule (C1), 50 ms slice cap (B, Q128a), no-row cues never touching the picture path (C1), deferring picture handover to the render worker while a GO is unpresented (C1/A), screen-only or deferred fill (C1/D), bake pause or nice while live (D), reorder (A/C1).
- Needs banded draws, deferred by Q118: a GO landing inside a picture draw, prepare or upload slice that had already started. Report its measured residue; keep the gate blocking.
