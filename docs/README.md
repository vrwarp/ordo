# ordo documentation

ordo is a browser-native live presentation system for venues: lyrics, slides, media, and
stage displays, run entirely in Google Chrome from a URL, with a small hub service on the
venue LAN. This folder holds the product requirements, the technical design, and the
decision log for the first prototype, which must run a real Sunday service operated by a
volunteer alone.

The product vision and the rendering principles that this suite elaborates are in the
founding document
[Browser-native live presentation system: product vision and rendering architecture](https://claude.ai/artifact/FpG37PNypi2Dy4qXweMhhi).
Where this suite and that document differ, this suite wins; each deviation is recorded in
an ADR.

## How to read this

1. Start with [prd/01-overview.md](prd/01-overview.md): goals, the venue, the users, what
   "done" means, and what is out of scope.
2. Read the remaining PRDs for the behavior of each surface.
3. Read [design/10-architecture.md](design/10-architecture.md) for the system shape, then
   the design documents for each component.
4. [milestones.md](milestones.md) turns the above into three rehearsal-gated milestones
   with task lists sized for Claude Code sessions.
5. [adr/](adr/) records every decision that constrains implementation, with its reasons.
6. [roadmap.md](roadmap.md) proposes the five years after the first service, 2027 to 2031,
   each year ending in a measured gate.

## Documents

### Product requirements

| Doc                                                                      | Covers                                                                                             |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| [prd/01-overview.md](prd/01-overview.md)                                 | Goals, venue, users, success criteria, scope                                                       |
| [prd/02-operator.md](prd/02-operator.md)                                 | Operator view: plans, going live, GO, clear, timers, messages, health                              |
| [prd/03-editor.md](prd/03-editor.md)                                     | Presentation editor: slides, text boxes, images, shapes, sections, arrangements                    |
| [prd/04-outputs-and-looks.md](prd/04-outputs-and-looks.md)               | Audience screens, lobby and overflow, stream output, stage display, looks                          |
| [prd/05-library-media-import.md](prd/05-library-media-import.md)         | Library, media, transcoding, fonts, ProPresenter 7, SongSelect, PPTX, and PDF import               |
| [prd/06-audio.md](prd/06-audio.md)                                       | Multichannel audio routing, video audio, audio cues, operator preview                              |
| [prd/07-control-surfaces.md](prd/07-control-surfaces.md)                 | Keyboard, Stream Deck, MIDI with learn                                                             |
| [prd/08-reliability.md](prd/08-reliability.md)                           | Zero dropped frames, offline continuation, health, recovery, ProPresenter fallback                 |
| [prd/09-security-and-remote-prep.md](prd/09-security-and-remote-prep.md) | Public exposure, PINs, output tokens, editing from home, live lock                                 |
| [prd/10-mobile.md](prd/10-mobile.md)                                     | Phones outside the service: viewing the library, light changes, safety, access                     |
| [prd/11-presenting-decks.md](prd/11-presenting-decks.md)                 | A deck presented by its author, as in PowerPoint and Google Slides (CUJs); partly built (Decks)    |
| [prd/12-teams.md](prd/12-teams.md)                                       | Teams: who makes and manages them, and what they do for Decks and Booth                            |
| [prd/13-sharing.md](prd/13-sharing.md)                                   | Sharing: who may share, move and take out a deck, and what its owner is told                       |
| [prd/14-team-decks.md](prd/14-team-decks.md)                             | Decks that belong to a team, Booth as a team, the trash (CUJs)                                     |
| [prd/15-worship-team.md](prd/15-worship-team.md)                         | The worship team's week, from choosing songs to the service, and what goes wrong (CUJs)            |
| [prd/16-charts.md](prd/16-charts.md)                                     | Charts for the band: requirements by release, and what the iPads may change                        |
| [prd/18-deck-templates.md](prd/18-deck-templates.md)                     | Deck templates (CUJs, built): starting from one, making and changing one, files for other churches |

### Technical design

| Doc                                                                    | Covers                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [design/10-architecture.md](design/10-architecture.md)                 | Process topology, origins, apps and packages, data flow                          |
| [design/11-domain-model.md](design/11-domain-model.md)                 | Entities, schemas, identifiers, versioning                                       |
| [design/12-hub.md](design/12-hub.md)                                   | Hub service: HTTP API, WebSocket, SQLite, media pipeline, backups                |
| [design/13-protocol.md](design/13-protocol.md)                         | Wire protocol: live state, arm/armed/GO, time sync, health, fallback bus         |
| [design/14-output-renderer.md](design/14-output-renderer.md)           | WebGPU compositor, workers, pre-roll, text rasterization, video, key color       |
| [design/15-operator-app.md](design/15-operator-app.md)                 | React operator app, local-first state, keyboard, program view, launching outputs |
| [design/16-stage-display.md](design/16-stage-display.md)               | Stage display app                                                                |
| [design/17-offline-and-degraded.md](design/17-offline-and-degraded.md) | Service cache, WAN loss, hub loss, postMessage fallback bus                      |
| [design/18-audio-engine.md](design/18-audio-engine.md)                 | Web Audio graph, sinks, channel matrix, preview                                  |
| [design/19-control-surfaces.md](design/19-control-surfaces.md)         | WebHID Stream Deck, Web MIDI, action map, learn                                  |
| [design/20-importers.md](design/20-importers.md)                       | ProPresenter 7, SongSelect files, PPTX and PDF, Google Fonts                     |
| [design/21-security.md](design/21-security.md)                         | Auth model, sessions, rate limiting, tokens, headers                             |
| [design/22-deployment.md](design/22-deployment.md)                     | Docker Hub images, Compose on Synology, DSM reverse proxy, hostnames, PC setup   |
| [design/23-testing.md](design/23-testing.md)                           | Vitest, Playwright multi-origin, chaos tests, fuzzing, soak test, CI             |
| [design/24-repo-conventions.md](design/24-repo-conventions.md)         | Monorepo layout, tooling, coding rules, how Claude Code sessions should work     |

### Decisions and plan

| Doc                                                                                                    | Covers                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [adr/](adr/)                                                                                           | Architecture decision records                                                                                                                                                                                                                             |
| [milestones.md](milestones.md)                                                                         | M1, M2, M3 with rehearsal gates and task breakdown                                                                                                                                                                                                        |
| [review-2026-11-03.md](review-2026-11-03.md)                                                           | Independent review of the implementation: what to fix before the first service, what to investigate on real hardware                                                                                                                                      |
| [review-2026-11-04.md](review-2026-11-04.md)                                                           | Independent review of the hardening pass: four high findings on the audience path, chaos coverage, what held                                                                                                                                              |
| [review-2026-11-04-ipad.md](review-2026-11-04-ipad.md)                                                 | Review of the iPad edit build: the trackpad profile hole, the stage next-slide order, keyboard and menu fixes                                                                                                                                             |
| [review-2026-11-05-pro7.md](review-2026-11-05-pro7.md)                                                 | The ProPresenter importer against files ProPresenter wrote: dropped images, wrong playlist links, 20 fixes                                                                                                                                                |
| [design/25-isolation-and-hardening.md](design/25-isolation-and-hardening.md)                           | Worker isolation, supervision, validation, and quarantine; phased plan                                                                                                                                                                                    |
| [design/26-pages-demo.md](design/26-pages-demo.md)                                                     | The GitHub Pages demo: the apps with a service-worker hub, ProPresenter import in the browser                                                                                                                                                             |
| [design/27-pptx-native-renderer.md](design/27-pptx-native-renderer.md)                                 | Native PowerPoint slides: editable ordo objects, own text engine, video in place, LibreOffice per-slide fallback                                                                                                                                          |
| [design/28-mobile.md](design/28-mobile.md)                                                             | Phones for the week: library and previews, light edits, capped sessions, readiness, offline, phases P0 to P3                                                                                                                                              |
| [design/29-prerender-and-limits.md](design/29-prerender-and-limits.md)                                 | Big and crowded slides kept whole and pre-rendered; every size and count limit re-examined; warnings; images on since 0.13.0 (ADR 0017)                                                                                                                   |
| [design/30-pro-tool-ui.md](design/30-pro-tool-ui.md)                                                   | Desktop pro-tool UX/UI overhaul: flush split panes, compact density, 2-col inspectors, tally console, 4-phase plan                                                                                                                                        |
| [design/31-decks-app.md](design/31-decks-app.md)                                                       | Decks, a second app for speakers beside the booth app, from the same hub: phases A, B, and E built (§4.1, §4.2, §4.8), C and D proposed                                                                                                                   |
| [design/32-motion-background-generator.md](design/32-motion-background-generator.md)                   | First version built (0.18.0, off by default), with a mixer and a finder; the rest is a proposal. Abstract motion backgrounds generated on the output's GPU, layered, never looping, and able to follow the song, with a scripture-named preset collection |
| [design/33-decks-bible-verses.md](design/33-decks-bible-verses.md)                                     | Built (0.20.0). Bible verses in Decks as ordinary text that knows its verses: a typed reference becomes the verse, long readings split into slides, and break points can be adjusted                                                                      |
| [design/34-accounts-and-access.md](design/34-accounts-and-access.md)                                   | Built (0.21.0). Accounts with Google, access to Decks and Booth, private and shared files, teams, and the booth computer with its PIN                                                                                                                     |
| [design/35-team-owned-decks.md](design/35-team-owned-decks.md)                                         | Decks that belong to a team, Booth as a built-in team, and a trash                                                                                                                                                                                        |
| [design/36-transitions-and-animations.md](design/36-transitions-and-animations.md)                     | Slide transitions and animations: what exists, what real decks use, how ordo does it                                                                                                                                                                      |
| [design/37-playlist-loops.md](design/37-playlist-loops.md)                                             | A loop is a plan item that holds decks, videos and pictures; the announcement loops in the library become ordinary decks                                                                                                                                  |
| [design/38-drawn-countdowns.md](design/38-drawn-countdowns.md)                                         | Countdowns drawn by the screens: twenty of them, on a slide with Insert > Countdown or in a plan, for a length or to a time of day                                                                                                                        |
| [design/39-rooms-and-versions.md](design/39-rooms-and-versions.md)                                     | Step 0 built, the rest planned. Several services and people at once: pinned versions instead of the lock, rooms, and what is shared and versioned                                                                                                         |
| [design/40-importing-again-and-playlist-folders.md](design/40-importing-again-and-playlist-folders.md) | Importing what is there already (keep both, or overwrite), a trash that never loses what it has, and plan folders inside each other                                                                                                                       |
| [design/41-music-playlists.md](design/41-music-playlists.md)                                           | Built. Songs in an order for the loops before and after a service: Library > Music, Pre-service and Post-service, Next song and Fade out music in Live                                                                                                    |
| [design/42-running-without-the-hub.md](design/42-running-without-the-hub.md)                           | Built. Booth as a mini-hub for a weekend without the hub: one live core shared with the hub, changes that wait for it, PowerPoint with videos, a spare laptop, iPads that follow, and every journey as a test                                             |
| [design/43-decks-without-the-internet.md](design/43-decks-without-the-internet.md)                     | Built. "Keep on this computer" for a deck in Decks: its files, the page that shows the slides, a start without the hub, and every journey as a test                                                                                                       |
| [design/44-the-bands-page.md](design/44-the-bands-page.md)                                             | Built. The musicians' page: its address, who may do what, what it keeps, and how the band stays together with and without the hub                                                                                                                         |
| [design/45-song-charts.md](design/45-song-charts.md)                                                   | Built. Songs with chords: where they are kept, how they follow the words, keys, PDFs, and the files ordo reads                                                                                                                                            |
| [design/46-google-cast.md](design/46-google-cast.md)                                                   | Built; not for a service yet. A deck on a TV from Decks over Google Cast: the TV draws the slides within 96 MB, the videos as files, one pass for one show                                                                                                |
| [design/47-sections-and-triggers.md](design/47-sections-and-triggers.md)                               | Built. A heading in the plan is a section    that sets lights, stage layout, timer and music as it starts; the trigger underneath, and ProPresenter's trigger slides                                                                                      |
| [design/48-google-drive.md](design/48-google-drive.md)                                                 | Built; not yet tried with a real Google account. Files from Google Drive in Decks and Booth: Google’s own picker, one file at a time, and large Google Slides decks by way of the hub                                                                     |
| [design/49-live-bible-passage.md](design/49-live-bible-passage.md)                                     | Built. A Bible passage over a running service from Booth's **Bible** button: looked up, in parts, and back to the slide                                                                                                                                   |
| [design/50-deck-templates.md](design/50-deck-templates.md)                                             | Built. Deck templates: saving, editing and starting from one, who has them, the admin's default sharing, and files between churches                                                                                                                       |
| [design/51-installing-the-apps.md](design/51-installing-the-apps.md)                                   | Built; not yet tried on real devices. Booth, Decks and Band installed as three apps: a manifest each, the browser’s own question or a guide by hand, and where the button is                                                                              |
| [design/52-slide-thumbnails.md](design/52-slide-thumbnails.md)                                         | Built. Thumbnails of slides drawn once and kept on the hub, backfilled by Booth when no service is on, and fonts read only when a slide needs them                                                                                                        |

## Glossary

The volunteer-facing vocabulary follows ProPresenter so operators need no retraining, but for one word: its playlist
is a plan here ([ADR 0044](adr/0044-a-playlist-is-a-plan.md)). A playlist is one of music.
Internal code uses the same names.

| Term            | Meaning                                                                                                         |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| Library         | All presentations, media, fonts, and themes stored on the hub                                                   |
| Presentation    | A song, sermon deck, announcement deck, or other ordered set of slides                                          |
| Slide           | One screen of content: text boxes, images, shapes, and an optional background                                   |
| Section         | A labeled group of slides within a presentation (Verse 1, Chorus, Bridge)                                       |
| Arrangement     | An ordering of a presentation's sections used in one plan without editing the presentation                      |
| Plan            | The ordered list of presentations and media for one service                                                     |
| Live plan       | The plan currently driving outputs; locked for editing                                                          |
| Cue             | One plan position the operator can go to: a slide, a media item, a timer, or an action                          |
| GO              | Make the armed cue live on every output at the same frame                                                       |
| Arm             | Prepare a cue on every output ahead of GO so GO is instant                                                      |
| Layer           | An independently clearable band of content on an output: background, slide, lower third, props, media           |
| Look            | A per-output mapping of layers to visibility and styling: main, lobby, stream, stage                            |
| Output          | One full-screen window on one display, running the renderer with one look                                       |
| Audience screen | An output facing the congregation                                                                               |
| Stage screen    | The confidence monitor for band and speakers                                                                    |
| Props           | Persistent overlays such as a logo or a timer, cleared separately from slides                                   |
| Hub             | The Node service on the venue NAS that holds the library and the live state                                     |
| Service cache   | Every asset the live plan needs, held on the booth computer so the service continues without the WAN or the hub |
