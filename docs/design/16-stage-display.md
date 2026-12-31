# Design 16: Stage display

`apps/stage`: React, DOM and CSS only, served from `stage.<venue>.synology.me`, opened by
the operator on the stage screen (token in URL like an output). No WebGPU, no media.

## Content

| Region    | Content                                                                                                                                                                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top left  | Clock, 24 h or 12 h per settings, updated every second                                                                                                                                                                                                                                                        |
| Top right | Stage timer, else the elapsed timer when running (label and `mm:ss`)                                                                                                                                                                                                                                          |
| Center    | Current slide lyric text, large, with the section label; next slide text below at 60% size and reduced opacity (the slide Next goes to: hidden slides are skipped, design/27 §9). Non-song slides show their first text box (a picture slide its own extracted text, design/27 §11) or the presentation title |
| Bottom    | Operator message, high contrast, with a 1 s fade in and out; multiple messages stack newest first                                                                                                                                                                                                             |
| Notes     | When the Stage look's notes are on (`stageNotesEnabled`: on unless `PropsRule.notes` is false): the live slide's `Slide.notes` for the preacher, in `style['notes']`, else where the look's stage preset puts them (below)                                                                                    |

### Stage timer

`LiveState.stageTimer` is the timer for the speaker and crew, started by a playlist item or by hand in the Timers tab. It
is apart from
`LiveState.timers`, which the audience's countdown is one of, so only a stage look can show it: the stage page, its
lectern, and a stage look on another screen (`propsModel`). It takes the place of the elapsed time (`PropsRule.elapsed`,
`style.elapsed`), large on the default box in the top right (`withStageTimer`). The look decides whether it shows; when no stage screen's look has that part on, the Timers tab says
so. `stageTimerView` gives every screen the same text and colour: the look's own colour, amber for the last five minutes
(at most half of the length, and only with `warn`), then from `-00:01` steady red. Only the digits' colour changes;
nothing blinks, grows or moves. Stop holds the time, Resume goes on from it, Reset puts the whole length back, stopped.
Clear all leaves it; End service, Go live and Remove take it away.

**The audience's countdown is not on the stage**, small or drawn (design/38), also while no stage timer runs (the owner's
choice of 2026-12-29): that number is for the room, and the stage has its own, which may say something else. A stage look
from before, with a countdown and no elapsed time, shows the stage timer in the countdown's box (`showsStageTimer`).

**On a playlist item** (`PlaylistItem.stageTimer`; decks, media, timers and loops):

- For a length, or to a time of day in the venue's zone. It counts on past zero unless `pastZero` is false, and turns
  amber near the end with `warn`: on for a deck, off for a song.
- It starts with the item. A section with minutes of its own starts one with its first slide (design/47).
- It leaves the stage at the next header, or when another one starts. It counts on underneath (`LiveState.stageTimers`),
  and going back there shows the right time: only Reset starts it over. Audience countdowns start again; this differs on
  purpose.
- To a time of day it leaves with its item, except where the item is only a timer. One that stops at zero goes a minute
  after it. A service that begins up to an hour late counts from the time it should have begun.
- One started by hand stays past headers. Update show changes the length of one that counts, with the time it has used.
- What is shown for once over the service (design/42) leaves it as it is.

A new countdown for the audience brings a stage timer with the same time (`withStageTimerLike`): Pre-service, a timer item,
a ProPresenter macro. After that neither changes the other. The playlists from before got theirs once
(`apps/hub/src/stagetimersmove.ts`).

**Which look a stage screen has** (design/47): the layout that a section or trigger set (`LiveState.stageLook`), else its own from
Settings > Screens. A screen with **Keeps this look when a section has a stage layout** (`Output.ownLayout`) has its own always. End
service gives all of them their own back. `shownLook` in `packages/domain/src/stageLook.ts` decides it for the stage page, the outputs, the
preview in Live and the iPads that follow.

During an announcement loop (a loop of the playlist, typically pre-service; design/37) the center shows 'Service
Starting Soon' with the loop's title instead of the loop's text, and the next band looks ahead to the item
after the loop (`model.ts`, #17; the owner's choice, prd/04 "Screens and announcement loops").

Layout values come from the Stage look's `PropsRule.style` boxes so the operator can
adjust sizes without code. Fonts load from the service cache through the Cache API.

Slide text is shown as people read it (`readableText`, design/27 §3.2): automatic verse
numbers and bullets of imported text boxes are written in front of their paragraphs.

**Direction** (design/27 §6 "Bands, stage and readable text", M4). The current and next text, the notes
and each operator message are drawn paragraph by paragraph: every `\n` piece of the text (a soft line of a
PowerPoint paragraph too) is its own block with `dir="auto"` and `unicode-bidi: plaintext`
(`App.tsx` `Paragraphs`, `model.ts` `stageParagraphs`). Each paragraph takes its direction from its own
first strong character, whatever the look's style says: a Hebrew or Arabic line reads right to left with
its punctuation at its left end, next to an English line that reads left to right, and a line with no
strong character is left to right. Alignment stays the look's (`left` is left in a right-to-left line, as
on the outputs). The explicit paragraph directions of the slide (`paras[i].rtl`) are applied with 0.16.0's `STAGE_RTL_ON`
(on in 0.16.0; `model.ts` `slideRtl`, `paragraphDirs`): a paragraph marked right to left is drawn `dir="rtl"`; the others keep
`dir="auto"` (an explicit `false` included). Off, none is applied (0.15.0).

**Notes region** (design/27 §11 item 13, M4; PR #28). A look shows the displayed slide's `Slide.notes` when
its notes are on (`stageNotesEnabled`, `@ordo/domain` `stageNotes.ts`): for a stage look (`kind === 'stage'`)
unless `PropsRule.notes` is false (absent is on, so every stored and new stage look shows notes), for any other
look only when it is true. Without a `style['notes']` box the look's stage preset places them
(`adaptStageRegions`; `PropsRule.stagePreset`, absent or unknown `'auto'`, and `notesScale`, `sm` to `xl`, absent
or unknown `'lg'`, both kept by an older 0.8.0 client): `auto` is the split for a non-song slide with notes and
the worship layout otherwise; `worship` keeps the lyrics and puts the notes in an amber band at the bottom
(42 px at `lg`); `split` puts the current and next slides in cards in a left column and the notes in a right
one (58 px); `prompter` puts the current slide in a strip at the top and the notes below it, full width (64 px).
The Box rule below is for a look's own `style['notes']` box (without one, the preset's region takes the place
of `defaultNotes`); the Text rules hold for every notes box:
- **Box.** `props.style['notes']` (a `PropBox`), else `defaultNotes`: under the lower lyric band (the
  next-slide band in the Stage look), as wide as it, down to 16 px above the bottom, at least two lines high
  (it then rises over that band's bottom edge), in 32 px light text on a faint card. Either way the box is
  cut clear of the current lyrics band (`clearOf`: the largest part below, above, left or right of it that
  holds a line), so the notes never cover the current lyric; a box with no such part shows no notes. It is
  drawn under the lyrics in the stacking order too.
- **Text.** The view carries the notes tidied (line ends, trailing spaces, runs of blank lines) and cut to
  4,000 characters at a word with '…' (`cutNotes`; `Slide.notes` holds up to 200,000, and only the first
  16,000 are read per view). Long notes are cut to the box, never shrunk: the start stays in view for any
  vertical alignment (`justify-content: safe …`) and the last line fades out when something is cut.
- Notes show for every slide that has them, non-song slides included when the look shows no non-song
  text; a slide without notes, or a cleared slide layer, shows no notes box.
- While a video or image item of the playlist is on the media layer it is the current cue: the center shows no
  lyric (the reducer clears the slide layer with the item's GO, design/11) and "Next" is what follows the item,
  never "Next: <the video>" while it plays.
- 'Speaker notes' turns them on, on Settings → Screens and → Looks, where 'Layout' picks the preset and 'Notes
  size' the size; Looks also gives them a box and text of their own (design/15 "Settings").
- **The same look on an output.** An Audience window given a stage look draws its slides with the renderer's
  stage preview (`text2d.ts` `stagePreview`, the same regions): with the split or prompter preset its current
  and next cards move to the preset's places, and `sprite.ts` `slideReach` and `plan.ts` `slideVisible` read
  the same regions, so the slide raster holds every card. An output's planned slides carry no notes
  (`clampSlide` keeps none), so an output never draws notes; the look editor's preview and the thumbnails,
  which draw a slide with its notes, show them in the preset's notes box.

**Lectern** (PR #28; `/stage?view=lectern`, `LecternView.tsx`). 'Copy lectern link' and 'Open lectern' in
Settings → Screens give the stage output's own URL and token with `view=lectern`: a tablet or laptop at the
pulpit shows the live slide's notes ('Follow live', or a peek at the slides before and after), all notes of the
item, three sets of colors and a text size, and changes nothing on the hub. Its slides are matched by cue index,
so a section that comes back is listed again and only the live one is marked; while the words are blanked it says
'Audience blank'. It is the stage app on the stage output's link, so it follows every GO and Go live as the stage
screen does; its `hello` says `view: 'lectern'` (design/13), and the hub then keeps it apart from the output's own
window: a lectern never replaces the stage screen's window and a newer stage screen never replaces a lectern
(`bye 'superseded'` goes only from stage screen to stage screen), any number of lecterns follow one output, the
output's health is the stage screen's (a lectern's health message is not stored) and the output shows as
connected only while a stage screen's window is (`ws.ts` `healthTable`). A token rotation or a deleted output closes lecterns too. A window keeps the view it
was opened with: the in-page switch between the stage screen and the lectern changes what it draws, not which
window of the output it is. The switch rewrites the URL's `view`, so a reload, the upgrade's reload too, makes
the window what it last showed: a stage screen left on the lectern comes back as a lectern, and the operator
then shows the stage output as not connected until a stage screen's window opens.

## Behavior

- Applies `live.delta` with the shared reducer (in the link worker, below); the page renders the view model derived from `LiveState`.
- Flips at `at` using the same clock offset as outputs, with `setTimeout` to the
  scheduled time; a one-frame error is acceptable on the stage screen.
- Reports `health` with `presented` and `missed` derived from rAF, so the operator sees
  the stage screen as a dot too.
- Holds a Wake Lock, hides the cursor, full screen on its assigned display: at the launch, else at the first click
  or key. Who leaves full screen after that stays out until the 'Enter full screen' button is pressed (there for a
  few seconds, and again when the pointer moves; `packages/client/src/fullscreen.ts`, shared with the output app).
  The lectern is never forced: it has its own 'Full screen' button.
- Works over the fallback bus like an output. An iPad that is paired with Booth joins it over the local network when the hub is away
  ([ADR 0038](../adr/0038-ipads-follow-booth.md)); one that has lost both says **Out of date** over the last words, with **Connect**, which explains the two ways: with a code, and by sound.

## Threads (design/25, phase E)

The stage has the output's shape in miniature: the main thread hosts, a supervised **link worker**
computes.

```
main thread (host, host.ts)                     link worker (link.worker.ts + link-core.ts)
───────────────────────────                     ───────────────────────────────────────────
React renders the posted StageView,             OutputLink (role 'stage'): WebSocket, clock sync,
text fitting and message fades,                 live mirror and reducer, fallback-bus client,
FontFace → document.fonts,                      config (API) and its IndexedDB copy,
rAF frame stats, long tasks,                    state persistence (IndexedDB, debounced),
wake lock, fullscreen, service worker,          fonts from the Cache API service cache,
window.opener (closed check, postMessage        flip timing, clock text, timers, message expiry,
relay), acceptPorts, Supervisor                 invariant checks, health and the log ring
```

- **View model** (`protocol.ts`, `view.ts`): the worker posts a `StageView` whenever what the stage
  draws changes: current and next text, section label and position, clock text, elapsed and
  media-remaining timers, active messages, the layout from the Stage look, the bus and the hub clock
  offset. It re-evaluates on every quarter second (aligned so the clock flips on the second) and at each
  message expiry, and posts only when the view differs. The main thread never reads the live state.
- **Fonts**: a worker's `FontFaceSet` does not reach the DOM, so the worker fills the Cache API service
  cache (hub, else the operator over the fallback bus), reads each needed font's bytes and transfers them
  to the host, which adds a `FontFace` to `document.fonts` and acknowledges. The host keeps the set of
  loaded hashes across worker restarts.
- **Supervision**: `Supervisor` from `@ordo/client` watches the worker's 250 ms heartbeat; a worker that
  misses 2 s of heartbeats, throws, or reports fatal is terminated and started again (budget 5 a minute).
  While it restarts the last `StageView` stays on screen. A worker that exhausts its budget reloads the
  page (at most 3 reloads a minute).
- **Offline start**: the worker reads the last config and live state from IndexedDB (`ordo-stage`)
  before it connects and paints them, so a reload or a worker restart with the hub down still shows the
  last lyrics. A cached state that violates the invariants is not painted.
- **Fallback bus**: the host relays `window.postMessage` from the opener to the worker over a
  `MessageChannel` (`MuxEndpoint`, as in the output), and transfers any port the operator hands over
  (`acceptPorts`) straight into the worker. After a worker restart the host asks the opener for a fresh
  port (`requestPort`); the relay carries the bus meanwhile. The host checks `window.opener.closed`
  every second and forwards it (`FallbackClient.openerClosed`), since a worker cannot see the opener.
- **Invariants as code**: after every applied state the worker runs `checkInvariants`. A violation keeps
  the last good view on screen and asks for a full state (hub `live.resync`, or `fallback.ready` on the
  bus); if the full state that answers still violates, the worker asks the host to reload the window. A
  delta or state the mirror rejects (malformed, sequence gap) also resyncs, through `OutputLink`'s resync
  budget: at most 10 full-state requests a minute. Past that (a bus that keeps answering with a malformed
  state) the stage keeps the last good view, logs it once, reports `live state: no valid state after 10
  resyncs in a minute ...` as the health error and asks once a minute until a state applies again. The
  output's link has the same budget.
- **Health**: the worker assembles `OutputHealth` every second from its own counters and the host's
  stats (frames, fps, long tasks, the supervisor's worker table). Main-thread watchdog, as in the output
  (design/14): the host posts a `tick` every 250 ms; the worker keeps the longest gap between ticks since
  its last health, counting the gap still open when it sends (a main thread stalled right now has sent
  nothing), reports it as `mainThreadStallMs` and starts again. A healthy stage reports about 250 ms (the
  tick period plus timer jitter); a main thread blocked for 900 ms reports 900 ms in the next health and
  250 ms again after it. (It used to be the time since the host's 1 s stats message, read by the worker's
  own 1 s timer: the phase difference of two timers, 43 to 318 ms on a healthy stage.)
- **Superseded / new version**: a `bye` from the hub is handled in the worker; `version` asks the host to
  reload, `superseded` stops the worker and the host closes the window. Only a newer Stage Display window
  supersedes one; a lectern on the same link does not (above).
- **Diagnostics and tests**: `ordoStage.telemetry()` / `ordoStage.view()` in the console. With `?test=1`,
  `window.__ordo` exposes `telemetry()`, `view()` and `chaos` (`killWorker('link')`, `inject('delta' |
  'state', msg)`, `badState()`); `e2e/chaos-stage.spec.ts` kills the worker (hub and fallback bus) and
  feeds malformed and invariant-violating messages.
