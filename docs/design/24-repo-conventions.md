# Design 24: Repository layout and conventions

## Layout

```
ordo/
  apps/
    hub/            Fastify + ws + better-sqlite3, Dockerfile
    operator/       React, Vite
    output/         Vite, main + workers
    stage/          React, Vite
    shell/          Electron wrapper for the venue PC (prototype; apps/shell/README.md)
  packages/
    live-core/      the rules of a running service, for the hub and Booth alike (design/42)
    local-hub/      the hub's API in a browser: the demo, and Booth while its hub is away (design/42)
    domain/  protocol/  live-state/  renderer/  cache/  audio/  surfaces/  importers/  ui/
  tools/
    soak/           soak runner
    ipad-test/      a page that tries the band's iPads (prd/15), published with the demo
    fixtures/       generated test media and documents
    pptx-fidelity/  PowerPoint fidelity harness, census and the golden-pptx census ratchet
    pro7-fidelity/  ProPresenter 7 fidelity harness and ratchet
    geom-gen/       preset geometry generator and its golden
    golden-docker.sh, golden-from-artifact.sh   renderer goldens in the pinned container (design/23)
    *.py            the golden-pptx downloader and manifest builder (refresh tools; never run in CI)
  reference/
    golden-pptx/    public decks for the census ratchet (sources and takedown notice in its README)
  e2e/              Playwright specs (tsconfig.e2e.json)
  docs/             this suite
  .github/workflows/ci.yml, docker-pr.yml, docker-publish.yml, pages.yml, audit.yml, shell-build.yml
  pnpm-workspace.yaml  package.json  tsconfig.base.json  biome.json
```

## Tooling

- Node 22, pnpm 10, TypeScript 5 strict, Vite 6, Vitest, Playwright, Biome for lint and
  format, Zod, Zustand, Dexie, react-konva, protobufjs, fast-xml-parser, Fastify, ws,
  better-sqlite3, pino, argon2.
- `pnpm dev` starts the hub on `https://localhost:8443` with a self-signed certificate
  and host routing by a `?role=` query for convenience, plus Vite dev servers; `pnpm
dev:origins` adds hosts entries for `*.ordo.test` and serves each role on its origin for
  isolation testing.
- **Bundle budget.** `node tools/bundle-report.mjs` prints what each built app (operator, output, stage)
  loads before its first paint (`initial`: index.html's entry and the chunks it imports statically, with
  gzip), its CSS, its workers and its lazy chunks (named by their source maps: the PowerPoint `importer`,
  the `table drawer`, the `editor`, the `live view`, the `operate services`, the `renderer`); `--json
<file>` writes the same. CI runs it with `--check` after `pnpm build`: an app's initial JavaScript may
  grow at most 8% over `tools/bundle-baseline.json` (its `budget`: 2% until wave r2b, 4% from 2026-11-17 for
  the native tables, 8% from 2026-11-20; each step a doubling by the owner, with the baseline kept as
  recorded). For the operator it also reports the **compact path**, what a phone loads (design/28 §3.1, §7): the
  compact first load (the initial chunks, the compact shell's start modules of `apps/operator/src/pageSets.ts`
  with their imports, the core worker and the CSS) at most `compact.firstLoadGzip` (300,000 B gzip until
  2026-11-20, 600,000 B gzip since: the owner doubled it, an absolute budget `--write` keeps; the 300 KB of
  design/28 §7 stays the product target), with its headroom printed; the compact precache (`FILES_COMPACT` of
  `dist/sw.js`); and a violation for any file
  of either set whose source map lists a `COMPACT_FORBIDDEN` source (the canvas editor, Konva, the live
  view, Setup, the settings pages, the output and control-surface services, the preset geometry, the import
  worker) or a worker other than the core and thumbnail workers; `--check` fails on either. The operator's
  regular total (every script but the workers: what the booth computer loads before its Shell mounts, since the code
  split) is recorded in the baseline (`regularTotal`, `regularTotalGzip`) and held by `--check` to a
  fixed `regularTotalLimit` of 4,500 kB (by the owner, 2026-12-29; 4,000 kB from 2026-12-26, the same 8% budget until then, and still where
  a baseline names no limit), which `--write` keeps; a baseline without the total is not checked on it. Booth is minified by terser and not by esbuild for
  that limit (about 30 kB smaller, for twice the build time). What only Decks' page leads to (`decks.html`, design/31) is
  not in that total, as the booth computer never loads it: it is printed beside it (`decksOnly`). New code
  the first paint does not need is loaded when first used: pages come from the page registry
  (`apps/operator/src/pages.ts`: one memoized load per module, rendered synchronously once loaded; not
  `React.lazy`, whose Suspense fallback costs about 300 ms on every first open, even from cache), which a
  regular device preloads at startup in parallel with the session (the booth computer mounts its Shell once every
  regular page and the operate services have settled, so it is no slower; only the live view and the operate
  services must have loaded, any other page that failed is its own page's error, and Try again reloads the page
  when importing again cannot work, as in Chromium, which keeps a failed import; Decks' own pages do the same, `decks/pages.tsx`),
  and a phone never loads; an M9
  object kind's drawer (`registerShapeDrawerLoader`, loaded by the workers' slide prepare steps and the
  editor canvas before they draw). The service worker precaches by device class (every built file on the
  booth computer and tablets, the compact set on a phone: `apps/operator/src/sw/sets.ts`), so the pages open
  offline. `apps/operator/test/entry.test.ts` fails, before a build, on a static import from the entry into
  editor, live, settings, Setup or output code. The packages `cache`, `client`, `domain`,
  `live-state` and `protocol` say `"sideEffects": false`, so a page takes from them only what it uses and no schema
  or table their `index.ts` merely names; a module of theirs must therefore do nothing when it is loaded (the same
  test checks it). What only a hub with accounts needs (sign-in pages, account window, People, booth computers) is a
  chunk of its own, but not the lock of a booth computer: it must cover the page at once, whatever loads. A PR whose growth is accepted re-records the baseline with
  `--write` and gives the numbers in its description.

## TypeScript that Node can run as it is

Node 22 runs a `.ts` file by stripping its types, without compiling it, and rejects syntax that has
no JavaScript of its own (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`). A worker thread or a tool started
without the tsx loader meets that rule, so every package keeps to erasable syntax: no parameter
properties (`constructor(private readonly x: X)`: declare the field and assign it in the
constructor), no `enum`, no `namespace` with code, no `import x = require()`. `erasableSyntaxOnly` in
`tsconfig.base.json` makes `pnpm typecheck` fail on them, and Biome's `style/noParameterProperties`
is an error in `pnpm lint`, tests and e2e specs included.

`pnpm typecheck` checks the tests as strictly as the code they test: a package's `tsconfig.json` covers
`src` (and the tests in it), its `tsconfig.test.json` what lies outside `src` with Node's types
(`apps/operator/test`, the renderer's `golden/` and `bench/`, `apps/output/bench`,
`apps/demo/scripts`), and the root `tsconfig.e2e.json` the e2e specs and the Playwright and Vitest
configs. A test that calls a function with the wrong arguments, or builds a fixture with fields the
schema does not have, fails the check rather than quietly testing something else.

## Coding rules that protect the frame budget

- `packages/renderer` and the output main thread: no allocation in per-frame code paths.
  A lint rule (custom Biome plugin or an ESLint rule in that package only) flags object
  literals, array literals, closures and template strings inside functions named
  `frame*` or marked `/* @hot */`.
- No `await` inside the frame loop. Promises resolve into pre-allocated slots.
- Every message type is a Zod schema; no untyped `postMessage`.
- Reducer is pure; side effects live in bus adapters.
- A step on `ordo.db` that reads first and writes later goes through `writeTx` (`apps/hub/src/db.ts`), which takes the write lock from
  the start: the hub's two processes both write there, and a plain transaction that starts by reading is refused at once
  when the other one commits in between.
- Feature flags are settings, not build flags. Example: `settings.phones.enabled` (design/28 P0, "Phones are
  used during services" in Settings → PINs and phones, off by default, which is today's behavior). On, the hub holds
  heavy jobs while a service is live and needs the `x-ordo` header on writes from signed-in full sessions;
  off, it does neither. Each hub process caches the value and updates it on the settings delta.

## How Claude Code sessions should work in this repo

- One milestone task per session or PR ([milestones.md](../milestones.md)). Start by
  reading the PRD and design sections the task cites.
- Run `pnpm test` and the relevant `pnpm e2e` project before pushing.
- Any deviation from a design document is made in the same PR as a new ADR plus an edit
  to the design doc. Docs and code move together.
- Commit messages: `area: imperative summary` (`renderer: pre-allocate crossfade uniforms`).
- Never commit venue content, PINs, tokens or certificates. The one corpus of real decks in the repository,
  `golden-pptx/`, is public material with its sources recorded; decks a venue shares stay out.
- Tests stay honest: no retried key presses or relaxed floors to get past a flake (find the cause, design/23),
  wall-clock bounds through `budgetMs`, 50 ms task gates in the benches, and expected golden images only from
  the pinned container.
