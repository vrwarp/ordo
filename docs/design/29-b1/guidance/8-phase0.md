# Guidance 8: Phase 0 measurements (advisor review, read-only)

Read: notes/phase0.md, phase0-summary-2048.txt (first 120 lines), tools/b1-phase0/{measure.spec.ts,summarise.mjs,
instrument.patch,playwright.config.ts}, plan 9.1 + Q123/Q125/Q128/Q129 + Owner answers, D-hub-go-cpu.jsonl (head) and
D.md D8. The 4032 summary and the tail of the 2048 summary were only spot-checked (armed rows, negative runMs in 5
rows, 161 jobs over 400 ms and 0 slices over 120 ms at 12 MP, ring-rate lines of runs 0-1). Nothing was run.

## Verdict in one paragraph

The decisions taken (Q125 a+b, Q128 a, Q129 a, ring 65,536) are directionally right and none needs reopening. But
they rest on PROXIES: the watchdog numbers were never tested against heartbeat or progress gaps (only slice lengths),
the "fallback cost" is link-send to done (not GO to visible), and the tails come from 2-4 runs with n < 100 per cell.
Two results in the data are under-read and matter more than the headline: (1) the ARMED case at 12 MP is p95 189 ms /
p99 507 ms, so the stand-in will show on ordinary paced Next, not only on jumps; (2) whether a 50 ms slice cap is
achievable at all is unknown, because the 143-170 ms slices may be ONE canvas call or OS descheduling.

## A. Method problems, ranked by how much they can change a constant

1. **The watchdog input was not measured.** Q128(a) is defined on "no heartbeat, no decode settle, no slice end" as
   seen by the LINK. Phase 0 logged only job send/done at the link plus the worker's self-reported longestMs. There is
   no inter-arrival distribution of anything. Missing: (a) link-side gap between progress events; (b) the link's own
   event-loop lag (a busy link sees a late heartbeat from a healthy worker; on main the asset heartbeat goes to the main
   thread every 250 ms, not the link); (c) OS descheduling: slices are wall time under `nice -n 19` on 2 CPUs shared
   with hub, LibreOffice, browser and Playwright, and a cap cannot bound that. 120 ms is therefore unverified in both
   directions.
2. **"Slices capped at 50 ms" assumes slices are divisible.** The long slices (143.4 warm prepare, 169.4 sync draw in
   rapid-next-150, 133.8 in rapid-jump-300, 101.7 in paced Next 3 MP) were not broken down per operation. If one
   drawImage of a freshly decoded 12 MP bitmap (first use, downscale) takes > 50 ms, yielding between objects cannot
   cap it. Also only 2 of 670 exceeded 120 ms: the tail is 2 events, both 3 MP, so "p99 52 vs 115 ms" between sizes is
   noise, not a size effect.
3. **Armed case exceeds the bound and is glossed.** Paced Next, pictures prepared: 12 MP p95 189 / p99 507 ms
   (n 100); 3 MP p95 62 / p99 113 (n 50). Q125(a) "stays armed and warm as on main" therefore still means about 1 in
   20 paced Nexts over 150 ms at 12 MP. Likely cause: a 9-photo warm takes 1.04-1.12 s against a 1.5 s GO gap, so the
   margin is thin and depends on operator pace. Only ONE pace (1.5 s) was measured for the armed case.
4. **Wrong endpoint for the owner-facing number.** linkMs = link postMessage to `done`. It omits hub-to-link, link
   work before the send, render-worker flip and the frame. "About 0.6-1.3 s" in the Q125 answer is a lower bound on
   GO-to-visible. `renderer=2d` only; the WebGPU path (texture upload of a 1080 bitmap) is not in it.
5. **"Cold" is not verified cold.** 60 photos, 30 slides x 9 picks mod 60: slide s and s+20 use the SAME nine photos,
   and 40 jumps over 30 slides revisit slides. Whether a decoded bitmap or the browser's image cache survives is not
   checked. The tight paced-jump spread suggests mostly cold, but rapid-jump p50 171 ms (12 MP) vs paced 1027 ms says
   some jobs are warm or share decodes. Use >= 270 distinct photos, or log a per-job cache-hit count.
6. **Survivorship in the rapid rows.** Only answered jobs are counted; rapid-jump-300 has n 21 (12 MP) / 17 (3 MP)
   from 160 / 80 GOs. Cancelled jobs (the slow ones) are dropped, so those rows are biased low and "p95" at n 17-21 is
   the maximum. Do not derive any constant from them.
7. **Percentiles and n.** Nearest-rank, pooled across runs. With n 78 p99 = max; with n 153 p99 is the 2nd largest.
   Runs are not independent draws (same deck, seed 12345+run). Runs 0, 1, 2, 9 at 12 MP: say why 3-8 are absent
   (discarded? failed?) or the selection is unexplained. Report per-run p50/p95 and the min-max across runs; a p95
   from 4 runs has no error bar.
8. **runMs is broken.** `ms - waitMs` goes NEGATIVE (-70.9 in "reset / sent armed", 3 MP), so waitMs is not a subset
   of ms for some jobs. "231 of 670 jobs over 400 ms" and the job-length percentiles are built on runMs and pool
   live, armed, cancelled-but-answered, both photo sizes. The qualitative claim (cold jobs run far beyond 400 ms)
   stands on linkMs alone; the counts should not be quoted.
9. **Observer load on the measured CPUs.** The poller calls telemetry() every 500 ms and telemetry returns the whole
   p0log (growing to thousands of records, structured-cloned and serialised over CDP) plus a `frames` round-trip, all
   on CPUs 0,1. The cost grows through the run, so the late (rapid) phases and the stall counts carry the most
   overhead. Fetch the log once at the end; poll frames only.
10. **taskset is not a 2-CPU machine.** Chromium sizes its thread pools from the configured CPU count (4), not the
    affinity mask, so decode parallelism differs from a real 2-core box. `nice 19` on a shared container makes tails
    depend on what else ran (D.md says other jobs were not controlled). Record loadavg and /proc/stat steal per run.
11. **Synthetic photos are a pessimistic and narrow case.** testsrc2 + noise 35 at q 3 is high-entropy JPEG: larger
    and slower to decode than a camera photo of the same pixel count. All nine pictures full size, eight of them shown
    at 420x320. Only 9-per-slide, only JPEG, only two sizes. The common real slide (one full-bleed photo, or none) is
    unmeasured, so the owner's "0.6-1.3 s" is the worst case presented as the case. Add 1, 3, 9 photos per slide; a
    lower-entropy generator; one PNG variant. (Synthetic only; no private decks.)
12. **Stalls over 1 s are deleted.** summarise.mjs drops frame gaps >= 1000 ms as "holes in the samples". A 600-frame
    ring polled every 500 ms has no holes at 60 Hz unless the page itself stalled, so the worst stalls are the ones
    removed. "Max gap 100 ms" is then by construction. Count them separately.
13. **pptx-media x20 baseline is unusable as a baseline.** 34 of 40 runs never got WebGPU; the skew assertion was
    reached 6 times (4 fail, 2 pass, two outliers of 11 s that look like a different defect). "Compare per assertion
    at head" compares against n = 6. Either get >= 20 runs that reach L315 (about 130+ repeats at this acquisition
    rate, or fix acquisition) or state plainly that this arm gates nothing in this container.
14. **D-hub-go-cpu.jsonl:** 15 windows of 12 s, 40 GOs each, loopback, no browser, hub CPU from 10 ms ticks (150-890
    ms per window, so resolution is fine), p95 on n 40 = 2nd largest. Supports "hub GO path is not the cost" (delta
    p95 1.9-8.2 ms, 0 over 16.7). It does NOT cover fill concurrent with the first GOs with a browser decoding on the
    same CPUs (D.md says so). Sequential, no randomised order.

## B. Do the conclusions follow?

- **Ring 65,536: YES, robust.** It rests on the arithmetic ceiling (30 coalesced runs/s + GO records), not on the 4
  runs. Two conditions: coalescing must be implemented exactly as assumed, and records per GO must be recounted for
  B1 (stand-in flip, picture flip, fallback, watchdog kinds). At 5 records per GO at 150 ms: (30 + 33) x 333 x 2 =
  about 42,000, still under 65,536, but the margin is 1.5x not 2.3x. Keep the "dropped = 0 in every arm" check.
- **Link trace ring:** "about 10 records per GO" is main's count; the stand-in adds at least one job and one answer
  per arm. Recount, do not carry forward.
- **Q125 (fallback cost): the trigger follows** (p95 >> 100 ms under every flaw above; the flaws change the size, not
  the sign). What does not follow is the reading that warm arming solves the next-cue case: see A3.
- **Q128 (redefinition): direction follows, numbers do not.** "400 ms wall time kills healthy cold decodes" is solid.
  But 120 and 400 under the new definition are untested (A1, A2), and the definition has a hole: if a heartbeat counts
  as progress, a decode that never settles is never a stall, because the thread stays free and keeps heartbeating.
  The 400 ms limit needs its own clock on work progress (settle or slice end) while a live cue waits. Then the
  question is the largest gap between settles: 9 concurrent 12 MP decodes on 2 cores may give the FIRST settle after
  more than 400 ms. That gap was not measured and decides whether 400 holds.
- **Admission window: only half specified.** After the cap the slice term should fall to about 50 ms, so the window
  is then set by what was not measured: B1's 1920 PNG/WebP decode-to-upload, and decode-pool occupancy (a warm job's
  uncancellable 12 MP decodes hold both cores for up to 1 s; a GO's own decodes queue behind them). The thread-slice
  framing misses the second; the rapid-jump rows hint at it but are too thin (A6).
- **RING_STALL_MS 25:** kept on frames at 52-61/s with gaps >= 1 s removed (A12). Fine as a threshold; weak evidence.

## C. Re-measure after the stand-in and the 50 ms caps land (ranked)

1. **Link-side progress-gap distribution = the watchdog's real input.** Log at the link, with sender timestamps, each
   heartbeat, decode settle and slice end, plus the link's own loop lag. Report max and the count of gaps > 120 ms
   and of work-progress gaps > 400 ms while a live cue waits. Target 0 false stalls in >= 3,000 GOs (zero events in n
   gives a 95 % upper bound of 3/n: 3,000 means < 0.1 % per GO, under one false respawn in several services). Cells:
   3 MP and 12 MP, paced and rapid, and one run with a CPU hog on the same two cores.
2. **Slice lengths under the cap, per operation.** Max and count over 50 and over 120 ms, and for every slice over
   50 ms which single call it was. If a single drawImage or prepare step exceeds 50 ms, the cap is not real and Q128
   needs a note to the owner (pre-scale at decode with createImageBitmap resize options, or accept a higher cap).
3. **Injected-stall detection time**, true positive: stall to stand-in flip, max over >= 50 injections, against the
   "about 450 ms" claim; must separate cleanly from the false-positive data in item 1.
4. **GO to stand-in visible and GO to full slide, end to end** (hub event `at` to the render-worker flip frame), cold
   jump. Stand-in: p99 and max against 150 ms (183.3 bound). Full slide: replaces "0.6-1.3 s". n >= 500 per cell,
   verified-cold photos (A5), 1 / 3 / 9 photos per slide, both sizes.
5. **Armed case against operator pace.** Paced Next at 0.5, 1, 1.5, 3, 6 s gaps: share of GOs over 150 ms (= stand-in
   shown on plain Next). This is the number the owner should see for Q125; today it is about 5 % at 1.5 s, 12 MP.
6. **Cost of the cap itself.** Same deck before and after: full-slide time, armed p95, jobs per GO. Yielding every
   50 ms on 2 busy cores lets other work in; the fallback may get slower. Decide on data whether the live job yields
   differently from warm jobs.
7. **Cost of the stand-in.** Extra asset job and bitmap transfer per arm (about 8 MB each), jobs and cancels per GO
   (redo the item 4 table), render-worker memory (two 1080 bitmaps per layer, check they are released on re-arm), and
   whether the stand-in job delays the live job it precedes.
8. **B1 picture path**: 1920 PNG/WebP decode-to-upload p95/p99 on 2 CPUs, idle and with a warm in flight; this plus
   item 2 sets ADMIT_WINDOW_MS. Include live-job latency conditional on "warm in flight at the GO" vs not.
9. **Ring and trace rates with B1 record kinds**, dropped counter = 0, stalls >= 1 s counted not deleted.
10. **Bundle** (output initial; operator has 3,079 B headroom) and **pptx-media** only if A13 is fixed.
11. **hub-go-cpu `screen` fill** once 3840 rows are skipped, ideally with a browser on the same cores.

## D. Cheap fixes to the tool before any rerun

- Read p0log once at the end; poll frames only (A9). Use 270+ distinct photos or log cache hits (A5).
- Record GO-to-flip, not only link send-to-done (A4). Fix or drop runMs (A8).
- Print per-run rows and n beside every percentile; print nothing called p95 below n 60 or p99 below n 300.
- Keep cancelled jobs in the rapid tables as censored (A6). Count gaps >= 1 s (A12).
- Record loadavg, steal and the run list including discarded runs (A7, A10).
