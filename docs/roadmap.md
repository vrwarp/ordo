# Roadmap: 2027 to 2031

Status: proposal, 2027-01-01, revised 2027-01-02 against 0.54.0. Nothing here is decided until its year's decisions (section 8) are
made. It follows [milestones.md](milestones.md): M1 to M3 get ordo to its first service, and this
document says what comes after. Like the milestones, every year ends with a measured gate, not a
date.

## 1. The short version

| Year | Theme                    | The year is done when                                                                                                      |
| ---- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 2027 | Sundays                  | Twelve Sundays in a row at the home church with zero dropped frames and ProPresenter never opened. That build is 1.0.      |
| 2028 | The second church        | Five other churches each run eight Sundays in a row, installed without the developer touching their machines.              |
| 2029 | The room around the booth | Twenty-five churches weekly; one runs lights, stream and lyrics through ordo; one runs two rooms at once.                   |
| 2030 | Without the box          | A hundred venues; twenty on a hosted hub with no Sunday lost to hosting; income covers costs; a second person can release. |
| 2031 | Beyond the sanctuary     | Three hundred venues, one in ten not a church; plugins by other people in use on Sundays; 2.0.                             |

The counts are proposals to argue with. The order is the argument: prove it at home, prove it
where the developer is not, connect it to the rest of the building, remove the hardware from the
entry price, then leave the category.

## 2. Where ordo stands on 2 January 2027

- 60 days old (first commit 2026-11-03), 320 pull requests, about 892,000 lines of TypeScript
  with tests, 1,284 unit test files, 190 Playwright specs, 44 ADRs. `APP_VERSION` is 0.54.0.
- Built: Booth with a rehearsal mode and a Bible passage over the live slide (design/49), the
  WebGPU outputs, the stage display, Decks with templates, the band's page with charts and a
  list of songs played for CCLI, a Cast receiver, Google accounts, teams and sharing, rooms,
  Booth without the hub, sections and triggers, and importers for ProPresenter 7, SongSelect
  files and PowerPoint. Booth, Decks and Band each install as an app (design/51).
- Licensed under Apache-2.0 since 2027-01-01, with third-party notices that CI checks.
- A hub holds a real library: 292 presentations and 3,256 slides (design/52). The venue tasks of
  every milestone (1.1, 1.25, 2.13, 3.12) are still listed as open, and no soak, real iPad,
  audio interface or Google Drive account has a recorded result. WebGPU is recorded on
  SwiftShader only. No live service is recorded.
- The pace of building is not the limit: 334 commits reached main between 31 December and
  2 January. What is scarce is what cannot be parallelized: 52 Sundays a year, real hardware,
  volunteers' trust, and one person's attention.
- Structural limits a wider plan must change: one church per hub (by decision), Chrome on
  Windows for the booth, Google as the only sign-in, TLS by Synology DSM (ADR 0002), upgrades
  that cannot be undone without losing later work (0.54.0 is the latest, ADR 0044), 103
  compile-time `*_ON` switches, no mixed-version clients (design/13), no version tags, and a
  bus factor of one.

## 3. What this plan assumes

It assumes the goal of the founding document: a product for houses of worship first, then
auditoriums, classrooms and conferences. That is a choice, not a fact.

If the goal is instead one church served well, 2027 is the whole roadmap: pass the gate, then
spend 2028 to 2031 on upkeep (Chrome releases, ProPresenter format changes, dependency audits)
and on whatever that church asks for. Decision D2 in section 8 picks between the two, and is
due before any 2028 work starts.

## 4. The world outside

Market (sources in section 10; [U] marks what could not be checked online):

- ProPresenter sells only subscriptions to new users (about $289 a seat or $649 a campus per
  year, per aggregators). Proclaim is $26.99 a month. FreeShow and OpenLP are free; FreeShow
  ships quickly and already has an API, Companion, NDI and WebRTC.
- Cloud sync is expected everywhere. AI arrives as add-ons through the incumbents' APIs
  (speech to scripture, captions). No shipping product was found that follows lyrics by ear.
- What nobody else offers together: full output quality with nothing installed, a hub the
  church owns that survives an internet outage, and one system for screens, stream, stage,
  band iPads and TVs.
- What would erase the lead: Renewed Vision turning its Cloud Editor into a web operator with
  outputs; Planning Center reviving a web presenter; FreeShow shipping a browser output.

Platform:

- WebGPU is in Safari 26 on iPad and iPhone (2025) and in Firefox on Windows, so one renderer
  can serve every view from 2027. HDR canvas has not shipped; plan it for 2030 at the earliest.
- WebHID, Window Management and Document Picture-in-Picture remain Chromium-only, and WebKit
  and Mozilla oppose WebHID. The booth stays on Chrome for all five years; plan for it.
- Direct Sockets exists only inside Isolated Web Apps on managed ChromeOS behind a Google
  allowlist. Art-Net, sACN, OSC and NDI therefore belong on the hub, as the founding document
  said, never in the page.
- Chrome's Translator and Prompt APIs are stable on desktop, and Whisper-class recognition runs
  on WebGPU today [U]. Captions and translation are a 2027 to 2028 possibility; lyric following
  is 2028 to 2029.
- WebTransport became Baseline in March 2026; Media over QUIC is still a draft. WHIP is an RFC.

Ecosystem:

- Planning Center's API is open to any developer (OAuth, no partner approval [U]). It is the
  first integration a switching church asks for.
- CCLI's SongSelect partner program is closed to new partners. Plan on file import, stored
  CCLI numbers, and the list of songs played (built) for manual reporting. No scraping.
- Bibles: bundle only public-domain and freely licensed texts (KJV, ASV, WEB, BSB [U]).
  API.Bible bars sub-licensing and treats multi-church products as commercial.
- H.264 is still patent-encumbered and fees rose in 2026. The hub transcodes with ffmpeg
  (ADR 0009); check this before distributing the image for money, and keep the originals so AV1
  stays open.

## 5. Rules that hold for all five years

1. A feature on the audience path is not done until it has passed a rehearsal on real hardware.
   CI proves the code, a Sunday proves the product.
2. Zero dropped frames and GO within 50 ms stay the first goals (prd/01). Nothing is traded
   against them.
3. A volunteer alone can run it. Each new surface is judged by the printed checklist getting
   no longer.
4. Anything that is not the operator asks; it never commands. This already governs second
   devices (prd/11) and it governs phones, integrations and AI as they arrive.
5. The service survives the loss of the internet and of the hub, in every deployment shape,
   including a hosted one.
6. There is always a fallback the volunteer knows: ProPresenter in 2027, the previous pinned
   build and Booth without the hub after that.
7. Documents first, as now: a PRD or design and an ADR before the pull requests.

## 6. Year by year

### 2027: Sundays

Goal: ordo runs the home church every week and the old tools are retired.

Gate: twelve consecutive Sunday services with zero dropped frames in the outputs' telemetry,
ProPresenter not opened, at least one run by a volunteer who has never met the developer, and
WorshipTools retired after charts release C has run four Sundays (prd/16).

First quarter, the hardware days. Each item below is already flagged in the document named;
record the result there, and let each failure become the next work.

- Booth computer: hardware WebGPU in `chrome://gpu`, the 60-minute soak, autoplay with sound
  under Chrome policy, and the choice of audio interface (README, prd/06).
- NAS: hostnames and the wildcard certificate (task 1.1), the arm64 image, and the unknowns of
  design/39 §11 (import during a service, memory per room, disk per year).
- The iPad afternoon (prd/16:339): pedals, wake, offline charts, eight iPads following. Its
  result decides D4.
- The offline laptop list H1 to H12 (design/42 §7), a service-length Chromecast run
  (design/46 §11), Google Drive with a real account (design/48 §8).
- Freeze new surfaces until the M3 gate passes. Renames and format changes that cannot be undone
  (ADR 0044) land before the first service or wait for a major version.

Then:

- M1, M2 and M3 rehearsals, and the first live service with ProPresenter as the hot fallback.
- Release discipline: tags, real package versions, a stable channel apart from `edge`, a Sunday
  build pinned by Thursday, and a report after every service (frames, GO latency, faults).
- Schema migrations that can roll back; the `*_ON` switches become per-venue settings or are
  deleted.
- The gaps the home church will feel first: retiring the edit PIN (design/34 phase 5),
  and "the speaker drives" in Decks (design/31 §4.9).
- The issue tracker in use, and a map of the code a second person could read.

Not this year: a second church, integrations, phones in the service, anything hosted.

### 2028: The second church

Goal: someone who is not the developer installs ordo, moves a ProPresenter library in, and
keeps using it.

Gate: five churches other than the home church, each with eight consecutive Sundays, none
installed by the developer; the median time from first download to first rehearsal is one
evening.

- Install without Synology: a Compose file with its own certificates by DNS-01 (extends ADR
  0002), a ready image for a mini PC, and Booth without the hub (ADR 0037) as the way to try
  ordo with no hardware at all.
- A preflight page that tests a booth computer (WebGPU, displays, audio, policies) and answers
  yes or no before anyone commits a Sunday.
- Migration as a product: a whole ProPresenter library and its Configuration folder, with a
  report of everything that did not come over.
- Sign-in without a Google Cloud project per church: passkeys or an emailed link, Microsoft
  after (extends ADR 0025).
- Booths beyond Windows: Chrome on macOS and on ChromeOS verified, with a list of hardware
  known to work. The Chromebook promise of the founding document is kept or withdrawn here.
- Planning Center Services: a plan there becomes a plan in ordo, songs matched by CCLI number.
- CCLI reporting: the list of songs played (prd/16 AFTER-3, built) checked against what CCLI's
  report asks for, and used for a real one.
- Languages: the interface translated, section labels in other languages, two languages on one
  slide.
- Support without the developer: a diagnostics bundle, a documentation site, and stable
  releases that have first run two Sundays at the home church.
- A clean-feed address for OBS and vMix browser sources, and WHIP out for the stream.

Not this year: hosting, native NDI, a plugin system, venues that are not churches.

### 2029: The room around the booth

Goal: ordo is the thing the rest of the room is wired to.

Gate: twenty-five churches weekly; one drives lights and stream cues from plan sections
for eight Sundays; one runs two rooms at once; a Companion module is published.

- The hub as the bridge the founding document described: a documented HTTP and WebSocket API,
  a Bitfocus Companion module (which reaches ATEM and lighting desks), OSC, and MIDI over the
  network. The "custom trigger" of ADR 0040 becomes this API.
- Screens on other machines: a fallback authority and clock that work across the network,
  TURN for the program view, lobby and overflow screens on sticks and TVs, Cast in Booth.
- NDI, if D6 says yes, as a small native sender beside the hub fed by WHIP. Not in the page.
- Phones in the service, in the order of least risk: the stage view, then requests to the
  booth, then a second operator with a role (design/28 §11 and design/39 "Later" reopened).
- Rooms finished: permissions per room, rooms that follow another, a library shared between
  campuses.
- Help from the machine, on the device, under rule 4: captions and translation as an output,
  scripture suggested from speech in
  Booth's Bible window, and the next lyric suggested by ear. Each is on by default
  only after it has beaten a volunteer's miss rate in rehearsal.
- Lyrics driven by MIDI from Ableton or MultiTracks Playback. Click and stems in ordo itself
  only if the pilot churches ask.
- AV1 delivery and 4K outputs where the screens exist.

Not this year: multi-tenant hosting, venues that are not churches.

### 2030: Without the box

Goal: a church can start with no NAS and no networking knowledge, and the project can outlive
one person's spare time.

Gate: a hundred venues; twenty on a hosted hub with no Sunday lost to hosting; income covers
hosting, certificates and hardware for testing; a second person has cut a release.

- A hosted hub. Start with one isolated hub per church (the SQLite file per church and the room
  processes of ADR 0035 already fit), object storage for media, and the booth as the on-site
  authority (ADR 0037), so GO timing and rule 5 hold with the internet down.
- Organizations above churches: campuses, billing, an audit record per person (ADR 0010's
  "later"), export of everything.
- Sync between a hosted hub and the booth: extend the waiting-changes queue of ADR 0037, or
  move decks to a CRDT. Decide by prototype, not by taste.
- Bigger rooms: edge blending, warping and keying per output, from the founding document.
- Trust: an outside security review, signed images, a long-term-support line.
- Sustainability (D3) in effect.

Not this year: a marketplace, native apps unless D4 required them.

### 2031: Beyond the sanctuary

Goal: the first venues that are not churches, and the first features written by other people.

Gate: three hundred venues, one in ten not a church; at least three plugins by others in
weekly use; no single person is required for a release.

- Other venues: vocabulary and defaults for schools, conferences and company auditoriums; a
  conference mode built on rooms, with speakers handing off; Decks able to stand alone.
- Extension points for importers, triggers, looks and outputs, with the same isolation the
  workers have now (design/25).
- 2.0: a protocol that allows mixed-version clients, PIN-only mode retired, old flags gone.
- HDR outputs if the platform has shipped it; distribution to far screens over WebTransport.
- A home for the project that is not one person: a foundation, a nonprofit or a company.

## 7. Where the deferred items land

| Deferred today                                             | Recorded in               | Year                |
| ---------------------------------------------------------- | ------------------------- | ------------------- |
| Venue soak, WebGPU on real hardware, audio interface       | milestones, ADR 0020      | 2027                |
| Real iPads, Chromecast, Drive account, offline laptop      | prd/16, design/42, 46, 48 | 2027                |
| Retire the edit PIN; the speaker drives                    | design/34, 31             | 2027                |
| A Bible passage nobody planned                             | design/49                 | Built, 0.50.0       |
| Planning Center; a real CCLI report                        | prd/01, design/39         | 2028                |
| Sign-in without Google; people without Google accounts     | design/34 §10             | 2028                |
| Stream by WebRTC                                           | prd/04                    | 2028                |
| Companion bridge, OSC, Art-Net through the hub             | design/19, founding doc   | 2029                |
| Outputs on other machines                                  | prd/01                    | 2029                |
| Phone stage view, requests, second operator                | design/28 §11, design/39  | 2029                |
| Per-room permissions, rooms following                      | ADR 0035, design/39       | 2029                |
| WebCodecs video, AV1, 4K                                   | ADR 0005, 0009, 0017      | 2029, or on need    |
| Click tracks and stems                                     | prd/06                    | 2029, if asked      |
| NDI                                                        | prd/01 (non-goal)         | 2029, by D6         |
| Hosted, many churches                                      | prd/01, prd/11 (non-goal) | 2030                |
| Per-user audit                                             | ADR 0010                  | 2030                |
| Edge blend and warp                                        | founding doc              | 2030                |
| Build animations, Morph, motion paths                      | prd/01, design/36         | Not planned         |
| SDI, Syphon, Spout, professional codecs                    | prd/01                    | Never, as now       |
| Scheduling people, chat, tasks                             | prd/12, prd/16            | Never: integrate    |

## 8. Decisions that are the owner's

| #   | Decision                                                                                       | Due                     |
| --- | ---------------------------------------------------------------------------------------------- | ----------------------- |
| D1  | License. **Decided 2027-01-01: Apache-2.0.** LibreOffice ports stay under MPL 2.0, and the decks in `reference/golden-pptx` are not covered. | Done |
| D2  | One church or many (section 3).                                                                | End of 2027             |
| D3  | How it pays for itself: donations under a nonprofit (FreeShow), or a free self-hosted core with a paid hosted hub per campus. The second fits the architecture and 2030. | End of 2028 |
| D4  | Web only, or a native wrapper for the band's iPads and the booth shell.                        | After the iPad afternoon |
| D5  | Hosted shape: a hub per church, or true multi-tenancy.                                         | Mid 2029                |
| D6  | NDI by a native sender beside the hub, or hold the line of the founding document.              | Early 2029              |
| D7  | Real names for Booth and Decks, and whether "ordo" is the public name.                         | Before 2028's pilots    |

## 9. Risks

| Risk                                                                 | What answers it                                                                                    |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The core promise fails on real hardware                              | The hardware days come first; the Canvas 2D path and ProPresenter remain; scope is frozen until M3 |
| One bad Sunday at a pilot church                                     | Rule 6, pinned builds, stable releases that ran at home first, a report after every service        |
| One maintainer, and a codebase mostly written by Claude              | Documents and tests as the memory; a code map in 2027; a second releaser by 2030                   |
| More is built than is proven                                         | Rule 1; each year's gate counts Sundays, not features                                              |
| Chrome changes an API, a policy or its update rules                  | Pinned Chrome at the booth, a weekly run against Chrome beta, the Electron shell as a refuge       |
| Google dependencies (sign-in, Cast, Drive) change terms              | Every one stays optional; sign-in gains a second way in 2028                                       |
| An incumbent ships a web operator                                    | Own what they cannot: a hub the church keeps, no seats, the whole room in one system               |
| Lyrics, Bibles, fonts, codecs                                        | Section 4's limits; a licence review before D3 takes money                                         |
| ProPresenter changes its file format                                 | The fidelity ratchet on new exports each release; migration is a 2028 product, not a one-off       |

## 10. Sources and confidence

The state of the project comes from this repository and its GitHub history, read on 2027-01-01.
Market, platform and ecosystem claims come from a short web survey the same day and are no
better than it; claims marked [U] were not confirmed online. Prices for ProPresenter come from
its support article and aggregators, not its price page.

- Renewed Vision pricing: <https://support.renewedvision.com/hc/en-us/articles/35579747176083-Renewed-Vision-Pricing-and-Renewal-Process>
- Proclaim: <https://proclaim.logos.com/comparison>
- FreeShow releases: <https://github.com/ChurchApps/FreeShow/releases>
- WebGPU in major browsers: <https://web.dev/blog/webgpu-supported-major-browsers>
- Direct Sockets and the IWA allowlist: <https://developer.chrome.com/docs/iwa/direct-sockets>, <https://developer.chrome.com/docs/iwa/allowlist>
- Chrome built-in AI: <https://developer.chrome.com/docs/ai/built-in-apis>
- WHIP: <https://datatracker.ietf.org/doc/rfc9725/>
- CCLI on presentation software: <https://support-ccli-us.helpscoutdocs.com/article/325-can-songselect-link-directly-to-my-church-presentation-software>
- Planning Center and FreeShow: <https://www.planningcenter.com/integrations/freeshow>
- API.Bible commercial use: <https://care.api.bible/article/384-understanding-commercial-use>
- H.264 fees: <https://www.streamingmedia.com/Articles/News/Online-Video-News/H.264-Streaming-Fees-What-Changed-Whos-Affected-and-What-It-Means-173935.aspx>
