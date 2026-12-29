# Design 26: The GitHub Pages demo

A public, static demo of ordo on GitHub Pages: the real operator, output and stage apps with no server.
Visitors browse a sample service, import their own ProPresenter files, edit, go live and open output
windows, all in their browser. Nothing they do leaves it.

Two hubs serve it (`packages/client/src/demo.ts`, `DemoHubMode`). By default the **VM hub**: the real ordo hub,
unmodified, in a Linux machine that the operator tab runs in a Web Worker (unkernel: Linux compiled to WebAssembly),
resumed from a snapshot the build took ("The VM hub" below). Where the browser cannot run that machine (no JSPI:
Chrome or Edge before 137, Firefox before 153, Safari before 27), or with `?hub=legacy`, the **service-worker hub**:
the hub's REST API reimplemented in the site's service worker ("The demo hub" below). It answers prerender off: it
has no picture store or routes (QD1). The VM hub follows the hub's one switch, so pictures are on there (Q120); the
demo bakes nothing, so a heavy slide goes live with the W33 line and the screens draw it live (QD2;
[ADR 0017](../adr/0017-b1-picture-chain.md)).

## Shape

`pnpm build && pnpm build:pages` writes `site/` (`apps/demo/build.mjs`):

| Path          | What                                                                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`           | The operator app built with `ORDO_DEMO=1`                                                                                                                                    |
| `/output/`    | The output window, same flag                                                                                                                                                 |
| `/stage/`     | The stage window, same flag                                                                                                                                                  |
| `/ipad-test/` | A page by itself that tries what the band's iPads can do (`tools/ipad-test`, prd/15); it uses no hub                                                                         |
| `/hub-sw.js`  | The demo hub: a service worker answering the hub's REST API (`packages/local-hub`, shared with Booth without its hub: design/42; `apps/demo/src/hub.ts` adds the demo's own) |
| `/demo/`      | The sample service: `seed.json` (a library snapshot) and the files it references                                                                                             |
| `/vm/`        | The VM hub: `manifest.json`, the system image, data disk and snapshot, `host.js`, `unkernel/`                                                                                |

Every path is relative, so the site works at a domain root and under `/<repo>/` (a project site).
`.github/workflows/pages.yml` publishes it on every merge to `main` (Pages source: GitHub Actions).

## The VM hub

The real hub, as the container runs it (supervisor, library and live processes, SQLite), in an Alpine Linux machine
inside the operator tab. Every demo window reaches it through the site's service worker and a WebSocket shim, so the
apps behave as with a hub on a server: hub-authoritative live state, the output and stage windows on the hub's socket
(bus `hub`), the real importers and media pipeline, PIN sessions, revisions and backups.

### Build (`apps/demo/scripts/build-vm.ts`, Node 24)

1. **System image.** Alpine boots under unkernel with a scratch disk; `apk add` installs Node, poppler-utils and the
   fonts the container ships where Alpine has them, and ffmpeg and ffprobe come from `scripts/build-ffmpeg.sh` (below);
   the hub (`apps/hub/dist`, with `better-sqlite3` and
   `@node-rs/argon2` for linux-arm64-musl) and the apps go to `/app`. The root, without unkernel's own layer, is packed
   as an erofs image (uncompressed: Alpine's mkfs.erofs has no zstd, and the kernel fails lz4) labeled `kwroot` with unkernel's distro header (name `ordo`).
   **ffmpeg** (`scripts/build-ffmpeg.sh`): Alpine's ffmpeg brings 93 MB of codec libraries, which the guest's loader
   reads in full (about 90 MB of range requests) the first time the hub probes a media item. The demo's is static
   (linux-arm64, musl) with only what the hub asks of it (`apps/hub/src/media/ffmpeg.ts`): ffprobe; libx264, aac,
   libvpx-vp9 with libopus, mjpeg, png and rawvideo encoders; ffmpeg's own decoders for the common video, picture and
   audio formats (H.264, HEVC, VP8/VP9 with libvpx for alpha, MPEG-1/2/4, WMV/VC-1, ProRes, DNxHD, DV, PNG, JPEG,
   GIF, WebP, BMP, TIFF, AAC, MP3, AC-3, Opus, Vorbis, FLAC, ALAC, WMA, PCM); the containers those come in; the
   filters the hub's command lines use; file and pipe only. Not in it: AV1 decoding, network protocols, hardware
   acceleration. Two binaries, about 21 MB together. Cross-compiled with zig (no cross toolchain, no root) from pinned
   sources (ffmpeg 8.1.3, x264, libvpx 1.15.2, opus 1.5.2, zlib 1.3.1) in about 5 minutes on 4 cores, and cached
   under the script's hash (`ORDO_VM_CACHE`; CI keeps `.cache/vm`). x264 makes the build GPL-2.0-or-later; what went
   in is in `/usr/share/licenses/ordo-ffmpeg/SOURCES` in the image.
2. **Snapshot.** That image boots with a fresh data disk; the data folder `scripts/seed.ts` made with the real hub
   (`ORDO_SEED_KEEP_DATA`) goes to `/data/ordo`; the hub starts with the environment in `src/vm-config.ts`, answers,
   is signed in to and warmed, and the machine is saved and stopped. Everything is about a hundred times slower there than on a
   server, so that environment lengthens two limits (design/12): a process may take 5 minutes to answer for the first time
   (`ORDO_START_GRACE_MS`; a cold boot takes one about 30 s, the usual limit), and the library 30 s at Go live
   (`ORDO_LIBRARY_ANSWER_MS`).
3. **Output.** `site/vm/`: the system image, the data disk as a gzipped kwsparse image (its non-zero blocks), the
   snapshot (gzip), unkernel's browser files and kernel, `host.js` (`src/vm-host.ts`) and `manifest.json` (file names
   carry their content hash; the manifest's `id` names the build).

`apps/demo/build.mjs` runs it with its own Node when that is 24, else `ORDO_VM_NODE`; `ORDO_VM=off` leaves the VM hub
out (the site then runs the service-worker hub only). The guest needs Alpine's mirrors, the unkernel release and
GitHub releases; `ORDO_VM_EXTRA_CA` adds a CA for a TLS-inspecting proxy, `ORDO_VM_CACHE` keeps downloads.

### In the browser (`apps/demo/src/vm-host.ts`)

- **Who runs it.** The operator page decides the mode (`ensureDemoHub`: `vm/manifest.json` present, JSPI and the
  rest of `vmCapable()`, no `?hub=legacy`), tells the service worker, shows a boot screen and loads `vm/host.js`. One
  tab owns the machine (Web Lock `ordo-vm-owner`); a second operator tab uses the first one's hub. The output and stage
  windows ask the service worker for the mode (`api/v1/__demo/mode`) and never run a machine. Closing the operator
  tab stops the hub; its windows reconnect when it is back, as after a hub restart.
- **Start.** The machine (768 MB, one CPU) runs in a Web Worker. A first visit (or after Reset demo) loads the
  data disk into IndexedDB (`kwdisk:ordo-vm-v1`) and resumes the build's snapshot. The snapshot's records of its disks
  are replaced by this browser's (same bytes, reached over HTTP and IndexedDB instead of files): safe only because the
  manifest ties the files together. The host then signs in, so the visitor never does (next section).
- **HTTP.** The service worker posts each `/api/v1/*` request to every window with a port of its own; the VM host
  accepts it and streams the answer (`src/vm-wire.ts`). The host speaks HTTP/1.1 to the hub over a guest connection
  (unkernel `connect`), not `vm.fetch`, so it reads the hub's `Set-Cookie`: the sessions live in the host's cookie
  jars (kept per build in `localStorage`). No host within 5 s: 503 "open the operator".
- **WebSocket.** `DemoSocket` (`packages/client/src/demoSocket.ts`) stands in for `WebSocket` in the operator's core
  worker and the output and stage link workers. It talks to the host over the BroadcastChannel `ordo-vm-ws`; the host
  opens the real `/ws` in the guest (RFC 6455 client in `vm-host.ts`), with the session cookie for the operator and
  the token alone for an output or stage. Heartbeats both ways close sockets whose window or host went away.
- **Writes.** As a hub on a server, a change is answered once it is on disk: for any write the host waits until the
  guest has written its files back and the data disk has saved to IndexedDB (`sync`), then sends the status and body.
- **Saving.** The guest's disk changes every second (logs, SQLite), so a saved machine is a pair taken at one held
  instant: `snapshot({ commit, hold })` holds the kernel at its consistent point while the host copies the data disk
  (`exportDisk`), then lets it go on (about 0.5 to 0.8 s of pause). The memory is encoded and gzipped in a worker of
  its own (the page's thread relays the apps' hub sockets and must not stall), and both go to IndexedDB `ordo-vm`. A
  save follows every API write and live command once the hub has been quiet for 3 s (at most 20 s after the first
  change), and when the tab is hidden. A load resumes the latest save when it holds every change (`lastWriteAt`);
  when it does not (the tab closed within those seconds), the machine boots on the visitor's disk instead (about a
  minute and a half) and keeps everything; a resumed hub that does not answer in 60 s is given up for that boot too.
- **Reset demo** stops the machine and deletes its disk, its save and the cookie jar with the rest of the demo's
  storage.

### Who is signed in (`apps/demo/src/vm-people.ts`)

The VM hub has accounts without Google ([design/34](34-accounts-and-access.md) §8.1): `ORDO_ACCOUNTS=on`, and Ruth named in
`ORDO_ADMIN_EMAILS`. Three sample people (`VM_PEOPLE`) stand in for Google accounts.

- **One jar for each app.** Booth and Decks are one origin here, and two on a church's hub. So the host keeps a cookie jar for
  each, and every request and socket says which app it is from: the `x-ordo-app` header that all of the apps' own requests carry, or
  the page's address for pictures and videos. What neither tells (a worker's plain download, an output window) goes with Booth's
  cookies first and with Decks' when Booth may not have it.
- **At the start** Booth signs in with the published PIN (`246810`) and makes itself the booth computer; Decks signs in as Maria.
  Each does so once, when it first asks for something. Signed out or locked stays so over a reload.
- **Someone else.** The demo dialog and the signed-out page offer who may open the app (`GET /demo/people`, `POST /demo/person`,
  answered by the host). A person signs in with a one-time link from `node main.js signin <address>`, run as root in the machine;
  the host keeps their session, so going back to someone takes no new link. The page then loads again, after a save.

The service-worker hub has no accounts: one visitor, who sees everything. The demo dialog says so there.

### Diagnostics

The demo dialog (the DEMO badge) has two tools while the VM hub runs, and the hub's own diagnostics export (Settings →
Diagnostics) works as on a server, through the relay.

- **Hub console** (`src/vm-console.ts`): a root shell in the machine (`/data/ordo`, where `hub.log` is), in an xterm.js
  terminal over the page. Loaded only when opened (its own chunk in `vm/`); closing it ends the shell.
- **Download VM logs** (`VmHost.downloadLogs`): one `.tar.gz` packed in the machine: `hub.log`, `supervisor.json`,
  `dmesg.txt`, `ps.txt`, `system.txt` (uptime, memory, disks), `data-dir.txt`, `image.txt` (the image's distro,
  Node and ffmpeg sources), and the page's side: `host.log` (the VM host's last 2000 log lines: start stages, saves,
  sync warnings) and `page.json` (the build manifest, how the hub started, the save status, unkernel's counters, the
  browser).

### Measured (headless Chromium, localhost, 2026-11-27)

| Step                                                       | Time                                       |
| ---------------------------------------------------------- | ------------------------------------------ |
| First visit to the operator app, files local               | 6 s (the PIN check about 3 s of it)        |
| Reload resuming a save                                     | 2 to 3 s                                   |
| Boot on the visitor's disk (no save holds the last change) | 60 to 100 s                                |
| A save: hub paused / written                               | 0.4 to 1.0 s / 7 to 10 s in the background |

Download on a first visit: the snapshot (about 56 MB gzip), the kernel (11 MB), the data disk (about 5 MB gzip) and what the
machine reads of the system image by range.

## The demo hub (service worker)

The apps are unchanged except for a build flag (`__ORDO_DEMO__`, `packages/client/src/demo.ts`):

- `ensureDemoHub` registers `hub-sw.js` with the site root as its scope before the app starts, and
  reloads once on the first visit so the page is controlled (a `sessionStorage` flag keeps that to one
  reload). When the browser cannot run it (no service workers, site storage blocked, the worker never
  takes control) the page shows "This demo needs a browser with service workers and site storage
  enabled" instead of the app. The apps' own shell service workers are not registered in the demo (one
  worker per scope).
- `HubConnection.start` never opens a socket. The output and stage windows therefore follow the
  operator over the fallback bus, as they do when the hub is down.
- Go live goes straight to the local path of design/17 ("Going live without the hub"): the operator
  resolves the playlist from its library copy and holds the service. No dialog: there is never a hub.
- A banner explains the demo and offers **Reset demo** (clears the browser's stores, by name where
  `indexedDB.databases()` is missing; the demo hub re-seeds from `seed.json`). The top bar says "Demo: runs in this browser".

The service worker answers every `/api/v1/*` request from the pages and workers it controls:

- Library reads and writes (presentations, playlists, themes, folders, settings, media, fonts) against
  one library document in IndexedDB, started from `seed.json`, with the hub's status codes: deletes
  answer 204 (a deleted presentation leaves its playlists; a deleted media item's own file goes too), a
  `POST` with an existing id or deleting the default theme 409, a body the schemas refuse 400 with the
  hub's one-line summary. `PUT /settings/:key` uses the hub's `SETTINGS_BODY` schemas
  (`@ordo/protocol`): unknown keys are 404 and a new output gets a token, so it can be launched.
- Media uploads are stored as-is (browsers play these formats); images get their size from
  `createImageBitmap`. An SVG comes with the PNG still the operator drew (field `raster`, checked as the
  hub checks it: a PNG of the SVG's shape within the caps) and keeps it as its delivery, which outputs
  draw; one without is drawn by the output's window (design/14 "Pictures that are SVGs").
- Files are served as the hub serves them (design/21): with their library type (the site serves the
  sample's without an extension), as a sandboxed document that loads nothing, an SVG as a download.
- **ProPresenter import runs in the browser**: `.pro`, `.probundle`, `.proPlaylist` or a zip of a
  library go through the same `importPro7` as the hub, media included. Pasted SongSelect lyrics too.
  Missing fonts are reported as the hub reports them (`packages/local-hub/src/pro7Fonts.ts`), without a Google Fonts
  download: this hub cannot add fonts (the VM hub can store them, being the real one).
- Files: the visitor's from IndexedDB, the sample's from `/demo/files/<hash>`.
- `/output/config` finds the output by its token, as the hub does.
- **PowerPoint import runs in the browser, without LibreOffice** (design/27 §2 "Where the deck is parsed"):
  the operator's import worker parses the deck for a hub without LibreOffice (`/capabilities` answers
  LibreOffice absent and `pptx.art` false) and sends the scene with the upload; the demo hub uses that scene
  when it is of its converter, its stored fields and parsed without LibreOffice (else it parses the deck
  itself, `parsePptxScene`) and builds version 1 with the import core (`assemblePptxScene`), as a hub without
  LibreOffice does: what ordo draws is drawn, what it cannot draw is listed on the slide
  (`Slide.pptx.missing`, the import card's "not drawn" line), nothing waits for LibreOffice, and no slide is a
  picture for its size. Pictures are stored as they are (browsers read them), shape files as the hub stores
  them, clips are left out (their posters stay). Only where a hub would show LibreOffice's picture of a whole
  page (a 'Pictures (LibreOffice)' import, 'Compare with PowerPoint', a picture-class slide, a PDF page) the demo shows
  its placeholder page "Rendering Not Available in Browser Demo"; the "Object Not Available in Demo"
  overlay is gone.
- What needs the hub's server tools answers 501 with "needs the ordo hub on a server": media transcoding
  and its retry, adding fonts, backups, version history, NAS folder imports, changing the PINs.

### Decks in the demo

`decks.html` is on the site (design/31): Booth's top bar links to it in the demo only, and its menu links back. The
service-worker hub answers what Decks asks: a slide is always the visitor's (`editing`), comments are kept in the
browser, and links to share say they need a server. Bible verses work, in the World English Bible, whose file
(4 MB) is fetched at the first verse; the other translations need a hub with the church's keys. A show runs in the page, so it works without a
hub; the audience's window opens under the site's folder (`showWindowUrl`).

## The sample service

`apps/demo/scripts/seed.ts` starts the real hub (`apps/hub/dist`) on a scratch directory, creates the
content through its API and exports the snapshot and files, so the seed is exactly what a hub writes:
three public-domain hymns, Luke 10 (World English Bible) as a reading, a welcome loop that explains the
demo, two backgrounds drawn by the script, the second hymn's moving aurora (an 8 s seamless loop the script
draws frame by frame and encodes with ffmpeg, which the Pages job installs for the hub; its first frame as a
still picture when ffmpeg cannot make it: an SVG would be a still on the screens), and a "Sample service"
playlist; and for Decks a short sermon with notes, made of its layouts. The sermon is Maria's and
shared with Booth; a second deck of hers is private; Ben's "Youth night" is in the folder of the team Youth. The exported
snapshot is what Booth sees, so it has neither of the last two. One audience output and the stage display are enabled.

## Tests

`e2e/pages-demo-vm.spec.ts` drives the VM hub, served with range requests: the first visit resumes the build's
snapshot signed in with the hub socket connected; the hub's diagnostics export, the VM logs download (its
files checked) and the hub console running a command; a ProPresenter bundle goes through the relay into the real hub; the
save and a reload that resumes it; Go live on the hub, Launch, the output on the hub's socket showing the slide,
End service; a change made just before a reload that boots the machine on the visitor's disk and keeps it; Reset demo; and Decks opened from Booth: a
slide added, a comment, and a show.

`e2e/pages-demo.spec.ts` drives the service-worker hub (`?hub=legacy`, pictures off), served under `/ordo/` exactly as Pages does
(anything outside answers 404): the sample library, a ProPresenter bundle imported with its background, an SVG
uploaded with its still (and the "moves in previews only" note), persistence across a reload, Go live,
Launch, a GO reaching the output window, the aurora moving on the Audience screen, End service,
Reset demo; and a public deck of the golden corpus with a chart imported as editable slides (parsed in the
import worker, its chart's slide hybrid with the chart listed missing and no overlay, the stage strip that names it and
the slide's PowerPoint panel) and another as pictures (the placeholder pages with their 'Imported as a
picture' strip). A last test opens Decks from Booth, adds a slide, comments, reloads and presents twice. CI
builds the site before the end-to-end suite; locally the spec skips when `site/` is missing.

## Limits

- Desktop Chrome or Edge for Launch (pop-ups); an iPad or Safari gets the edit profile (library, editor,
  previews), as with a real hub.
- Storage is the visitor's browser: clearing site data or Reset demo removes their work.
- The VM hub needs JSPI (Chrome or Edge 137+, Firefox 153+, Safari 27+); elsewhere the service-worker hub runs, with
  no WebSocket (no "Live now" chip, no hub-authoritative live state). Only Chromium has been driven so far.
- The VM hub lives in the operator tab: closing or reloading it stops the hub for its output and stage windows until
  the tab is back. It is reachable only from windows of the same browser, so multi-device sync is not part of the demo.
- In the machine: no LibreOffice and no Chromium (the hub's pictures of whole slides and many-point shapes are off,
  as on a hub installed without them); ffmpeg runs emulated, so transcoding a video is slow (a 3-second 720p clip
  to H.264 took about 3 minutes, 2026-11-27), and AV1 video is not decoded.
- A change made in the last seconds before the tab closes is not in the latest save: the next load boots the machine
  (about a minute and a half) to keep it.
- PR previews (Cloudflare Pages, 25 MB per file) are built without the VM hub (`ORDO_VM=off`).
