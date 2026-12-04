# 11 - Security and privacy of the B1 diff and of pictures-on (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 (diff vs origin/main, 118 files), 2026-12-04 00:40-00:45Z. Nothing was run.
Not read: the test files, e2e helpers in full, tools/b1-phase0/instrument.patch, the lanes.ts diff. link-core.ts and
host.ts are NOT in the diff yet (C1 has not landed), so items marked "for C1" are forward guidance, not found bugs.

Verdict: no blocker found. No secret, token, e-mail address or sermon-deck name/text found in the diff by pattern scan
(a scan cannot prove absence of a deck name I do not know: see P1). The hub picture routes are unchanged by B1 apart
from `currentRows`, and were already hardened on main. Ranked findings follow.

## Privacy / committed material

P1 (medium, decide before PR-1). docs/design/29-b1/recovered-history.md (796 lines) and recovered-knowledge.md
(273 lines) are raw session-history dumps committed to the repo:
- recovered-history.md:580 holds a private artifact link (`claude.ai/artifact/QZ6k...`, the "pre-render roadmap").
  Private by default, but it is an identifier of a private document in a (public?) repo. Remove the URL.
- The session id and container paths appear about 12 times (recovered-history.md:23,101,142,212,335,387,683;
  recovered-knowledge.md:97,158,233,272): `/tmp/claude-0/-home-user-ordo/<session uuid>/scratchpad/...` and
  `/root/.claude/projects/.../journal.jsonl`, plus workflow ids `wf_...`.
- Verbatim agent prompts and tool-call JSON (recovered-history.md:683-773, recovered-knowledge.md:233,272), and the
  owner's standing rules quoted (recovered-knowledge.md:47-50, including the line that the e-mail is private; no
  address is present).
- The notes carry worktree paths `/home/user/wt/<track>` (notes/A.md, B.md, C2.md, D.md, E-helpers.md, T0.md,
  phase0.md, rebuild-plan.md): harmless, but noise.
  Scenario: these land on main through PR-1 and stay in history for good. Impact: low secrecy value, but it is the one
  place where free text from the session (owner answers, prompts) was pasted unreviewed, so it is the one place a deck
  name could hide. Guidance: before PR-1, either drop both recovered-* files from the PR (keep them on the branch
  only, or fold the Q98-Q103 decisions the plan cites into rebuild-plan.md, which already restates them at :305-311),
  or scrub: the artifact URL, session uuid, /root/.claude path, tool-call JSON. A human or the orchestrator who knows
  the private deck names must grep the two files for them; I could not.

P2 (ok, keep it so). Measurement notes and fixtures are synthetic: notes/D-hub-go-cpu.jsonl holds only timings and
counts; phase0-summary-*.txt only job timings; tools/b1-phase0/measure.spec.ts and e2e/prerender-seed.ts say
"synthetic deck ... labels Photo slide N". Rule for the remaining tracks (C1, E, Integrate): link trace and flip-ring
records must keep carrying only keys (hashes), cue numbers and times, never slide text, titles or presentation
names; printed arm figures and the uploaded Playwright artifacts must come only from synthetic fixtures. Nobody may
run an arm against a real library and paste its log.

P3 (low). CI artifacts: nightly.yml:92-100 uploads `playwright-report` and `test-results` on every run (14 days),
ci.yml uploads the JSON report always. These hold traces, screenshots and hub logs of test hubs. Fine with synthetic
fixtures and throwaway PINs; it becomes a leak only if P2 is broken.

## Workflows

W1 (low, cheap fix). .github/workflows/nightly.yml has no `permissions:` block (ci.yml has none either; docker-pr,
pages, pr-preview, shell-build do). It runs on `pull_request` (so a fork PR's code runs, with the read-only fork
token and no secrets: fine) and on schedule/dispatch with the repository's default token rights. Add
`permissions: contents: read` at the top of nightly.yml. No `secrets.*` and no `pull_request_target` are used in
ci.yml or nightly.yml: good, keep it that way (never switch this workflow to pull_request_target).
W2 (info). `${{ matrix.spec }}` and `${{ matrix.cpus }}` are interpolated into `run:` scripts (nightly.yml:82,89-90).
They are static matrix literals, so no injection today; do not ever feed a PR-controlled value (branch name, title)
into those lines.
W3 (info). tools/mutate.mjs uses spawnSync with an argument array and `shell: false`: no injection. Check only that
the mutation id (argv[0]) is matched against the directory listing and not joined into a path as given (`../x`);
I did not read lines 24-40 closely.

## Hub picture routes (apps/hub/src/routes.ts:1424-1468, prerenders.ts:649-765) - state, unchanged by B1

Good as it stands: key must match `^[0-9a-f]{64}$` and be a key the hub itself computed for that presentation (409
otherwise), so no path is ever built from the request; body streamed to the store with a 32 MiB cap
(PICTURE_MAX_BYTES) and `Connection: close` on 413; header sniffed (PNG or WebP, not animated, not partial) and the
dimensions must be exactly the size's; `room(req)` disk check; 1 GiB unique-bytes budget per presentation; role
'edit', scope 'full'; paused during service except the locked presentation's current keys; GET /files/:hash serves
with the stored mime, `private, immutable`. Remaining points:

H1 (medium, accepted-risk to state in the PR). Integrity of what the screen shows. A picture is client-made: any
session with the edit role (and, when not live, an 'operate' session may REPLACE an existing picture:
prerenders.ts:691-695) can PUT any 1920x1080 or 3840x2160 image under a slide's current key. Before pictures-on the
outputs ignored it; after the flip the outputs show that image instead of drawing the slide, while the editor and
operator preview still draw the real slide. Scenario: a volunteer account or a compromised phone session plants an
image on a heavy slide; nobody sees it until the GO. Impact: wrong or offensive content on the venue screen, hard to
trace. `madeBy` is a client query string (routes.ts:1435), so it is not evidence. Guidance: (a) say this plainly in
the PR-4 body as a property of pictures-on; (b) cheap hardening: store the server-side session/principal id beside
`made_by`, and log picture PUTs at info with it; (c) keep the rule that a live service only accepts first pictures
(no replacement) - it is there, add a test if none pins it; (d) "Make picture again" (DELETE) is the recovery, make
sure the operator text names it.
H2 (low). DELETE /presentations/:id/prerenders/:key (routes.ts:1453-1459) checks neither KEY_RE nor the size value,
and `deletePictures` runs `DELETE FROM prerender_failures WHERE key = ?` with no presentation in the WHERE
(prerenders.ts:314): an editor of presentation A can clear the failure row of a key that belongs to B (then B's
slide is baked again). Parameterised SQL, so no injection; nuisance only. Fix when touching the file: 400 on a bad
key or a size not in {3840,1920,640}, and delete the failure only when the key is one of the presentation's.
H3 (low). Disk: the budget is per presentation, the number of presentations is not bounded for an editor, so an
editor can still fill the disk at 1 GiB per presentation; `room()` (507) is the backstop. Pre-existing; pictures-on
does not widen it (config.ts: `store` was already true unless ORDO_PRERENDER=off). No action for B1.
H4 (info). The file token rides in the query string (`/files/<hash>?token=`, asset.worker.ts:346-348, as on main).
The picture path adds more such requests; make sure hub request logs and the uploaded hub logs do not print query
strings (or that tokens there are test-only).

## Output side: query params

Q1 (low-medium, fix in C2/Integrate; one line). `outputResolution` (apps/output/src/switches.ts:83-85) takes
`?res=WxH` with `\d{2,5}` and no bounds: `?res=00x00` gives a 0x0 canvas, `?res=99999x99999` asks for a 10-gigapixel
canvas (allocation failure or a tab crash on the venue PC), odd sizes are not made even, although the comment says
"even sides". The regex is main's, but B1 moved it into a tested function and made 3840 the documented override, so
bound it now: accept 320..7680 by 180..4320, round down to even, anything else falls back to the default and is
named in `refused` (console warning). With pictures: `compositeScale` already clamps to [1, 8] (stacks.ts,
MAX_COMPOSITE_SCALE), NaN/0/negative give 1, so a wild `?res` cannot make a non-finite rect; good, keep that test.
For C1: when computing `scale = width / 1920` and the "covers the window" check (`b.width * s.scale >= width`),
handle non-16:9 `?res` (portrait): the picture must be treated as not covering and the slide drawn live, never
stretched or left with bare bands.
Q2 (ok). `?picture=off` (picture-contract.ts `pictureSwitch`, switches.ts:49-53): exact match on 'off', test mode
only, refused with a console line otherwise. Correct. Note that test mode is `?test=1` on any build (main.ts:23), so
on a venue PC whoever sets the output URL can turn pictures off and gets `__ordo.chaos` (which will include
`stallAsset`). That is main's trust model (the URL is set by the operator's machine); state it in the docs, and see
A1.

## Output side: worker messages, memory, OPFS

A1 (low, for C1). `stall` is honoured by the asset worker unconditionally (asset.worker.ts `case 'stall'`), capped
at 30 s (STALL_MAX_MS; NaN is a no-op). "Test mode only" is enforced only by who sends it. When C1 wires
`chaos.stallAsset` in host.ts, keep it inside `testMode ? host.chaos() : undefined` AND have the worker ignore
`stall` unless its init said test mode (the init already carries the drawing switches): a second lock costs one
line and removes a 30 s freeze primitive from production builds.
A2 (low, one line). `PictureQueue.watch` (picture-decode.ts:171-176): `Math.max(1, beatMs)` is NaN for a NaN or
undefined `beatMs`, and `setInterval(fn, NaN)` runs as a 0 ms interval: a beat flood to the link (CPU on the worker
that must stay free). Guard: `Number.isFinite(beatMs) && beatMs >= 1 ? beatMs : HEARTBEAT_MS`, and cap it (say
1000). Same style of guard for `gen` is not needed.
A3 (low-medium, for B/C1). The 1920 cap is enforced on the CLAIMED size before the decode (`job.w/h`,
picture-decode.ts:148-152) and on the real bitmap only AFTER a full decode (:318-322). `decodePicture`
(asset.worker.ts:236-262) calls `createImageBitmap(blob)` on whatever `job.hash` names, read from OPFS or, during
the fill, straight from the hub with `await res.blob()` and no size or type check. The hub's PUT guarantees a
picture row is exactly 1920x1080 and at most 32 MiB, so with honest rows the worst case is one 8 MB bitmap. But the
hash comes from goLive rows in the document: a row that names another library file (a 12 MP or larger photo, a
100 MB video) makes the worker buffer and decode it in the one picture slot, during a GO. Cheap guards before the
decode: refuse when `blob.size > 32 MiB`; refuse when `blob.type`/response content type is not image/png or
image/webp; optionally read the first 32 bytes (PNG IHDR / WebP VP8X) and refuse dimensions above the cap, which
makes "refused undecoded" true for the real file and not only for the claim. Report these as `refused`/`invalid`
so the fallback runs.
A4 (ok). Bounded structures: flip ring 65,536 records in typed arrays (ring.ts), link trace capacity 65,536
(LINK_TRACE_RECORDS) with a `dropped` count, picture queue de-duplicates by key, one picture slot, cancelled
bitmaps are closed (picture-decode.ts:312-316), a late second `tell` closes its bitmap (asset.worker.ts:226-232).
For C1: implement LinkTrace as a real ring (preallocated or overwrite in place), never an array that grows; keep
`key` to the 64-hex key, not a URL (a URL would carry the token, H4); and expose the snapshot only through the
test-mode probe.
A5 (for C1, state it). OPFS/cache contents: pictures land in the same per-origin OPFS store as every other file,
by hash, with the existing fill, quota handling (`failures[hash] = 'quota'`) and integrity pass (`verifyCache`).
Pictures-on adds one 1920 file per heavy slide (the manifest in notes/D-hub-go-cpu.jsonl grew from 4.6 KB to
220 MB for 40 cues in the synthetic case). Check in C1/Integrate: (1) the fill downloads only the 1920 row, never
the 3840 one (Q110.c), or the cache doubles for nothing; (2) quota exhaustion on a small venue PC degrades to the
live draw with the existing "storage full" line, and a picture never evicts a file the live draw itself needs;
(3) pictures of a presentation that left the playlist are dropped by the existing cache sweep; (4) nothing
per-picture is written to localStorage, IndexedDB or logs beyond hashes. The cached files are rendered slides,
that is sermon content at rest on the venue PC, exactly as the media already is: no new class of data, but say so
in the docs' privacy note if there is one.
A6 (info). `deliver` posts the bitmap with `[bitmap]` transfer and closes on a throw: no leak. Render side:
`cueFlips!.flipCue/expectFlip/postRing` (render.worker.ts) dereference `cueFlips` with `!` before the engine exists;
a `flipCue` that arrives before `ready` throws in the render worker. Not security, but a thrown message handler in
the render worker during a GO is an availability matter: guard with `if (!cueFlips) return` or queue like
`earlyOffers`.

## Short list for the orchestrator

1. P1: scrub or drop recovered-history.md / recovered-knowledge.md before PR-1 (artifact URL at history:580,
   session uuid and /root/.claude paths, tool-call JSON); someone who knows the deck names greps them.
2. H1: name the "client-made picture is trusted" property in the PR-4 body; record the server-side principal.
3. Q1: bound `?res` (320..7680 x 180..4320, even) in switches.ts `outputResolution`, with a unit test.
4. A3: size/type/header check before `createImageBitmap` in `decodePicture`.
5. A2, A1, W1, H2: one-line guards (`beatMs` finite, `stall` gated in the worker, `permissions: contents: read`,
   DELETE key/size validation and presentation-scoped failure delete).
