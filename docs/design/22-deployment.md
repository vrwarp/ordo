# Design 22: Deployment

## Overview

| Piece           | Where                                            | How                                                                                                                               |
| --------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Hub image       | Docker Hub `vrwarp/ordo-hub`                     | Pushed by `docker-publish.yml` on merge to `main` (`edge`, `sha-*`) and on tags `v*`; `docker-pr.yml` dry-runs every pull request |
| Hub container   | Synology NAS, Container Manager, Compose project | Pulled by tag; manual upgrade                                                                                                     |
| TLS and routing | DSM reverse proxy                                | One rule per hostname to `ordo-hub:8080`, WebSocket headers enabled                                                               |
| Certificate     | DSM certificate store                            | Let's Encrypt wildcard for `*.<venue>.synology.me` issued by DSM, assigned to the reverse proxy rules                             |
| Booth computer  | Windows 11, Chrome stable                        | Hosts entries, Chrome policies, PWA install, auto-login                                                                           |

## Hostnames to verify first (M1 task 1)

The design depends on `op`, `hub`, `out1`..`out6` and `stage` under `<venue>.synology.me`
resolving to the NAS and on a wildcard certificate covering them. A hub also works on the bare domain alone, with the apps
under paths and without a process for each window: `deploy/README.md`, section 1.

1. In DSM, Control Panel, External Access, DDNS: confirm the synology.me hostname and that
   subdomain resolution works by resolving `op.<venue>.synology.me` from outside the LAN.
2. In DSM, Security, Certificate: add a Let's Encrypt certificate for
   `*.<venue>.synology.me` (DSM offers the wildcard option for its DDNS names).
3. If subdomains do not resolve or the wildcard is refused, fallback: register a domain at
   a provider with an API (Cloudflare), CNAME `*.ordo.<domain>` to the DDNS name, and
   issue the wildcard through DSM or through a Caddy sidecar with the DNS-01 plugin. The
   rest of the design is unchanged; only `ORDO_DOMAIN` differs.

## Compose

```yaml
services:
  ordo-hub:
    image: vrwarp/ordo-hub:edge # the newest build of main; see deploy/README, section 3
    pull_policy: always
    container_name: ordo-hub
    restart: unless-stopped
    environment:
      ORDO_DOMAIN: <venue>.synology.me
      ORDO_TRUSTED_PROXY: 172.16.0.0/12 # DSM reverse proxy source on the bridge network
      ORDO_TZ: America/Los_Angeles
      ORDO_PORT: "8080"
    volumes:
      - /volume1/docker/ordo/data:/data
    ports:
      - "127.0.0.1:8080:8080"
    mem_limit: 4g # honoured by `docker compose up`; deploy.resources.limits is swarm-only
```

`ORDO_TZ` seeds the venue time zone on first run; afterward Settings → General → Time zone
is the single source for countdowns and the nightly backup.

Backups land in `/volume1/docker/ordo/data/backups`, which the venue's Hyper Backup task
includes. The data folder also holds `ordo.db` (the library), `live.db` (the live journal and snapshots and
the live process's copies of the library; not part of a backup, and its library copies are cleared by a
restore), `supervisor.json` (process states), `media/`, `fonts/`, `uploads/` and `tmp/`; deploy/README
lists them.

## DSM reverse proxy rules

For each hostname (`op`, `hub`, `decks`, `stage`, `out1`..`out6`): source `HTTPS`, hostname
`<name>.<venue>.synology.me`, port 443, HSTS on; destination `HTTP localhost 8080`.
Custom headers: enable the WebSocket preset (`Upgrade` and `Connection`) on every rule,
plus `X-Forwarded-Proto https` and `X-Forwarded-Host $host`. The hub needs the hostname for more than the app: the sign-in with
Google comes back to the name it started from, and cookies belong to one name. Set the proxy timeout to
3600 s so WebSockets are not cut.

The hub routes by `Host`: `op` serves `apps/operator`, `decks` its second page (design/31), `out<k>` serves `apps/output`
with the output index, `stage` serves `apps/stage`, `hub` serves the API and files.

Two hub processes do not change these rules: the live process owns port 8080 and passes library requests
to the library process inside the container (design/12 "Processes"), so DSM keeps one rule per hostname
to `localhost 8080`. During a library-process restart (about half a second) library calls answer
`503 library_unavailable` with `Retry-After: 1`; `/ws`, the live API and output file fills are not
affected.

## Accounts

Set up at Google once, then three environment variables: `deploy/README.md`, section 6. The client secret is in the Compose project
and not in the database, so it is in no backup. The return addresses are made from `ORDO_DOMAIN`, one for `op` and one for `decks`;
Settings shows them for copying. `node main.js signin <address>` in the container signs one person in without Google.

## Processes in the container

`ENTRYPOINT ["/usr/bin/tini", "--", "node", "/app/apps/hub/dist/main.js"]`. `main.js` is the supervisor,
which starts `main.js __child library` and `main.js __child live` (one bundle; `cpu.worker.js` beside it
is the worker-thread entry). tini reaps zombies and forwards `SIGTERM` to the supervisor, which stops both
children (SIGKILL after 5 s); `docker stop` therefore finishes in under 10 s (compose sets
`stop_grace_period: 15s` for margin). A child that crashes is restarted within a second, at most five
times a minute; a live process past that budget ends the container (exit 1) and `restart: unless-stopped`
brings it back. `docker exec ordo-hub cat /data/supervisor.json` shows pids, states and restart counts.
`ORDO_SINGLE_PROCESS=1` runs the hub as one process (debugging only). `ORDO_CPU_WORKERS` (default 1) sizes
the parsing worker pool. The memory cap (`mem_limit`) covers both processes; the library process is the
one that can grow (imports, LibreOffice), and if the kernel kills it the live service is untouched.

## Image

Multi-stage Dockerfile: `node:22-bookworm-slim` build stage running `pnpm install
--frozen-lockfile` and `pnpm build`; runtime stage adds `ffmpeg`, `poppler-utils`,
`libreoffice-impress` (no GUI packages), `chromium` (headless, for the pptx-preview PowerPoint
renderer; `ORDO_CHROMIUM=/usr/bin/chromium`), `fonts-dejavu`, the bundled fonts of design/27 §10
(`fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core fonts-inter`, about 55 MB,
registered from `ORDO_FONTS_DIR=/usr/share/fonts`), in a second
layer `fonts-noto-cjk`'s Sans collections (Noto Sans CJK, about 40 MB, a dpkg rule leaving out its Serif
collections and removed again after the install; for LibreOffice and the hub's measuring of Chinese, Japanese and
Korean table cells, never registered as library fonts), and copies `apps/hub/dist` and the built browser apps.
`dist/match-fonts` holds the fonts that come with ordo for font matches (about 540 KB, design/20) and their licenses.
The copyright file of every package the image installs stays in `/usr/share/doc/<package>/copyright` (the
license notices of ffmpeg, Chromium, LibreOffice and the rest, as Debian ships them, not only the fonts'; every
other file of that folder is removed, but the fonts' folders, which stay as they were; the license texts the notices
point to, `/usr/share/common-licenses`, are outside the folder and stay); the pull-request job lists the packages
without one and fails for the product's own and for the font packages `apps/hub/src/fonts/LICENSES.md` records, and
for a missing `common-licenses` text. In the Docker dry run of PR #40 (the 0.10.0 sub-wave 2 tree, amd64) no
package lacked a copyright file, `/usr/share/doc` held 16,396 KB (`du -sk`, which counts each small file as a whole
4 KB block; the fonts' folders and the base image's are in it) and the image was 1,702,499,184 bytes: the notices
cost at most 16 MB of the image, about 1% of it (the earlier command kept the fonts' folders too, and the job
did not print the folder's size before, so the exact difference is not known).
Runs as a non-root user under tini, entrypoint the supervisor. Health check `GET /api/v1/health` (answered by the live process; it reports the library
process state too).
Image size target under 2 GB (decimal GB, 2,000,000,000 bytes, uncompressed, linux/amd64). It has been 2 GB since
2026-11-20, when the owner raised it from 1.5 GB. The first real build (the Docker dry run of PR #29) was
1,687,519,174 bytes (about 1.69 GB): 188 MB over the old target, and about 312 MB under the present one. By Debian's
package sizes (an estimate: the pull-request job prints the real numbers) Chromium for the pptx-preview renderer is
about 440 MB of it, LibreOffice about 320 MB, ffmpeg about 200 MB and the fonts about 100 MB. <!-- raster-maker:chromium -->
Chromium serves `renderer=pptx-preview`, which the import screen no longer offers (design/20, 'Two renderers') and
design/27 M8 retires, and, since sub-wave 3, it has a second user that stays: the hub's own picture maker draws the
pictures of many-point shapes at import in it (design/29 decision 4, design/20 'Pictures of many-point shapes'; the
hub gets its own copy of the driver, so M8's deletion of `packages/pptx-render` does not touch it). Dropping it
would remove the only maker of those pictures, so Chromium stays for good (the owner's Q63, default yes) and nothing is
removed from the image for it. Its load at import is new: one browser at a time, niced, up to about 1.1 GB of
resident memory counted per process (about 0.6 GB counting shared pages once) for one 4K picture, measured on this
machine; the container's memory ceiling is not measured here, and the image's own Chromium build is tried by the
pull-request job (`docker-pr.yml`, the step "The picture maker's browser draws a 4K picture inside the image":
`tools/image-smoke/raster-canvas.mjs` starts the image's Chromium with the hub's flags in the container's default 64 MB
`/dev/shm`, loads the picture page the image ships and draws three 3840 x 2160 pictures in one browser, and fails on a
crash; the step runs for the first time in this wave's own pull request, not on the machine that wrote it). It runs without its own sandbox, as the image sets
it (`ORDO_CHROMIUM_SANDBOX=1` keeps it where user namespaces exist), has no network and no port, and reads only the
library's font files, uploaded ones included, and a recipe file the hub writes (Q63.b: the default is the library's faces, so
the words in a picture look as on the screens; the override is a list of bundled faces only).
<!-- /raster-maker:chromium --> The pull-request job prints the amd64 image's size and warns above the

target, never failing on it (printed, not enforced), and then prints what the image is made of (its layers, its 40
largest packages, its largest folders and what `/usr/share/doc` keeps). The
pull-request smoke test starts both renderers inside the image, checks its CJK face (fontconfig's face for
Hangul, and the hub's `system faces` start-log line naming it for Han, Hiragana, Katakana and Hangul), has the hub add
the matches whose fonts come with ordo (`tools/image-smoke/match-fonts.mjs`) and checks
that the product's own packages kept their copyright files.

## CI and release

- Every pull request, merge to main, night, or manual run (`ci.yml`): lint, typecheck, unit tests, Playwright (a pull
  request runs the core set and the areas it touches, the others everything: design/23 "CI"). `pnpm audit`
  runs too but never fails the build (`continue-on-error`); a weekly scheduled workflow
  (`audit.yml`, Mondays) reports advisories on its own.
- Nightly (`nightly.yml`): the long and the 2-CPU-sensitive picture arms (tag `@nightly`, design/23 "CI",
  design/29), at retries 0 on a hub without LibreOffice and on one with it: every night on main, by hand, and on a
  pull request that changes the picture chain or those arms.
- Every pull request (`docker-pr.yml`): the image is built for amd64 and arm64 without
  pushing, and the amd64 image is started and must pass its health check, start the PowerPoint renderers, draw
  the picture maker's 4K pictures (above), name the CJK face and carry every package's copyright notice.
- Merge to `main` (`docker-publish.yml`): push `edge` and `sha-<commit>`.
- Tag `vX.Y.Z` (`docker-publish.yml`): push `vX.Y.Z` and `latest`; create a GitHub release
  with the changelog.
- Upgrades at the venue: change the tag in Compose and redeploy, never on a Saturday
  evening or Sunday. The operator top bar shows the hub version; a mismatch with the app
  bundle (same image, so only possible with a stale tab) reloads the tab. Update and roll back
  between services: a hub of 0.10 (the service kept by name, design/12) that is rolled back to
  an older tag while a service runs does not bring that service back: the older hub reads the
  new snapshot as invalid, writes an idle one and starts idle, and the service is started again
  with Go live (the data folder itself opens cleanly; the owner's question OQ-LBR1).
  `ORDO_LIVE_BYREF=off` writes the older whole form for as long as a rollback is wanted.

## Booth computer setup

1. Windows 11, local account with auto-login, no sleep, display power never off, Windows
   Update active hours set to weekdays. Set each display to 1920x1080 at 60 Hz and
   "Extend".
2. Chrome stable. Verify `chrome://gpu` reports WebGPU hardware accelerated; if not,
   update the GPU driver, or set `chrome://flags/#enable-unsafe-webgpu` as a last resort
   and record it.
3. Hosts file: `<NAS LAN IP>  hub.<venue>.synology.me op.<venue>.synology.me decks.<venue>.synology.me stage.<venue>.synology.me out1.<venue>.synology.me … out6.<venue>.synology.me`.
4. Chrome policies (registry or `chrome://policy` via a local policy file):
   `RestoreOnStartup` off, `SessionRestore` prompt off, `BackgroundModeEnabled` off,
   `UpdatesSuppressed` for Saturday 18:00 to Sunday 14:00, `DefaultPopupsSetting` allow
   for `op.<venue>.synology.me`, `WindowManagementAllowedForUrls` and
   `WebHidAllowedForUrls` where supported.
   Autoplay with sound: the output windows start video and audio without a click, which
   Chrome's autoplay policy only allows on origins with enough "media engagement" or on
   an allow-list. Set the `AutoplayAllowlist` policy to the output origins
   (`https://out1.<venue>.synology.me` … `out6`, and `stage.<venue>.synology.me`), or
   `AutoplayAllowed` for the whole profile. Without it an output falls back to muted
   playback and reports "The browser blocks the sound: click this screen once" in its
   health error (the operator sees it in the screens list); a click on the window unmutes.
   For a development PC the command-line flag `--autoplay-policy=no-user-gesture-required`
   does the same. Confirm at `chrome://policy` that the policy is applied before the
   first service.
5. Install the operator origin as a PWA (Chrome menu, Install) so it launches as its own
   window; pin it to the taskbar; set it to launch at login.
6. Grant and remember permissions once: Window Management, HID (Stream Deck), MIDI,
   microphone (for audio device labels; no capture is used).
7. Open the operator, click Launch, choose the display for each screen; the
   placement is saved.
8. Print the service checklist (Print on the Setup page).
9. ProPresenter stays installed with the same playlist prepared; its outputs are not
   launched. The checklist's last-resort section describes the switch.

## Audio interface

Any class-compliant multichannel USB interface. Install the vendor driver if required for
multichannel on Windows (Chrome uses WASAPI shared mode; the device must expose all
channels on one endpoint). Verify in Settings, Audio that the channel count is as expected.
