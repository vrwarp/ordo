# Track D notes (B1 rebuild): hub, domain, operator gate, demo, docs; the flip prepared

Worktree /home/user/wt/D, branch b1r/D from origin/claude/gallant-cray-w126y8 (14a1c07). Owner answer in force for this
track: Q120 "one switch for all": the demo VM hub follows PRERENDER_ON like every hub (on after the flip).

## D2 manifest: a screen skips the files only a 3840 row names (`screenFiles`)

Audit (read on main): the link fills EVERY file of `state.resolved.files` (apps/output/src/link-core.ts ~1958-1988:
`for (const f of state.resolved?.files ?? []) files.set(f.hash, f)` then `fill(this.manifestFiles, ...)`), and goLive puts
both picture sizes of every listed row into `files` (packages/domain/src/goLive.ts geomFiles, `add(r.file.hash, r.file)`
for 3840 and 1920 rows). So with pictures on, every screen would download and cache the 3840 copies it never decodes
(Q110.c/Q106: decode at most 1920, upscale at composite).

Decision per plan D(2): the LINK skips them; the hub's manifest is unchanged (its `files`, `geoms` and manifestId serve the
operator PC and the live process too). Hub/domain side built here as a pure function the link calls:

    screenFiles(resolved: Pick<ResolvedPlaylist, 'files'|'prerenders'|'media'|'fonts'>, maxWidth: number): ManifestFile[]

It returns `files` without the hashes that only rows wider than `maxWidth` name; a hash also named by a row <= maxWidth, a
medium or a font stays; it never mutates `resolved`.

CONTRACT REQUEST (to T0 / C1): in link-core's manifest step, replace the `state.resolved?.files` loop with
`screenFiles(state.resolved, PICTURE_MAX_WIDTH)` (import from '@ordo/domain/goLive.ts' or '@ordo/domain'); PICTURE_MAX_WIDTH
is T0's constant (1920). A link test: with a resolved playlist carrying a 3840 and a 1920 row, the fill list excludes the
3840 hash. The `prerendered` pictures added during a service (`state.prerendered`, prerender.add) are not in `files`; how
the link fetches those (only the 1920 size) is C1's.

Tests (packages/domain/src/goLive.prerender.test.ts, describe "screenFiles"): 4 cases.
Red (stub returning `resolved.files`): 2 failed | 13 passed: "expected [ …(7) ] to not include '5555…'" (the 3840 file
kept) and "not to be … // Object.is equality" (same array returned). The two guard cases stay green on the stub, so they
were shown red by a mutation (every row's file skipped, `r.size > maxWidth ? wide : wide`): 3 failed | 12 passed, incl.
"expected [ …(5) ] to include '6666…'" (a 1920 file shared with a 3840 row dropped). Green: 15 passed.
