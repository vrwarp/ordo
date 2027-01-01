# PRD 04: Outputs and looks

An output is one full screen Chrome window on one display, driven by one look. All outputs
at this venue run on the booth computer. One cue drives every output; the look decides
what each output renders.

## Outputs at the venue

| Output                      | Display                          | Look        | Notes                                                                       |
| --------------------------- | -------------------------------- | ----------- | --------------------------------------------------------------------------- |
| Audience 1 and 2 (and more) | Projectors or TVs, 1080p60       | Main        | Identical content                                                           |
| Stage                       | TV facing the platform           | Stage       | Lyrics, clock, timers, messages                                             |
| Lobby, Overflow             | TVs in other rooms               | Lower third | Lower-third lyrics over a holding slide (during a loop: see below)          |
| Stream                      | Captured by OBS (window capture) | Stream      | Lower-third lyrics on a solid key color, everything else transparent to OBS |

The stream output can be a window on a display OBS captures, or a window on the
operator's monitor that OBS captures by title. Window capture at 1080p60 is the supported
method; WebRTC push is out of scope.

## Looks

A look is a per-output configuration:

| Setting          | Main                                          | Stage                                                                    | Lower third                                         | Stream                 |
| ---------------- | --------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- | ---------------------- |
| Background layer | Shown                                         | Hidden                                                                   | Hidden; the look's holding slide instead, if set    | Hidden; key color fill |
| Slide layer      | Full slide as authored                        | Lyric text only, restyled: current slide large, next slide smaller below | Lyric text only, restyled into a band at the bottom | Same as lower third    |
| Name banner      | Shown if the operator sends one               | Hidden                                                                   | Shown                                               | Shown                  |
| Media layer      | Shown                                         | Hidden, except video remaining time                                      | Hidden by default, per-item option                  | Hidden                 |
| Props layer      | Shown (logo, countdown to service)            | Clock, timers, messages                                                  | Countdown to service                                | Hidden                 |
| Clear to black   | Black                                         | Black                                                                    | Black                                               | Key color              |
| Transition       | Crossfade, duration per look (default 300 ms) | Cut                                                                      | Crossfade                                           | Crossfade              |

- The Lower third look's per-item media option (0.16.0, `ITEM_MEDIA_ON`): a media or presentation item can say
  "Show on lower-third screens too"; the built-in Lower third look honors it, the Stream look never does.
- The Main look renders the slide as authored, every object.
- On the Lower third and Stream looks the name banner and the words have the same band. While words are up, the
  banner goes just above that band, so neither covers the other, and stays there as slides change; above the words
  themselves where they run out of the band's top or the band is too tall for a banner over it. It never leaves the
  picture. While no words are up (blanked, cleared, a slide without text), it is in the band. It moves with the
  slide's own crossfade. The same goes for any other lyric-only look but a stage one.
- Lyric-only looks read the slide's lyric box text and typeset it with the look's own
  style (font, size, color, outline, band geometry). Non-song slides in those looks show
  the slide's first text box, or nothing if the slide has no text (configurable per look:
  show text or show nothing for non-song slides).
- Key color defaults to pure green (0, 255, 0); configurable per look so OBS chroma key
  settings are stable. Text in the stream look must not use the key color; the editor
  warns.
- Looks are edited in Settings → Looks, their everyday switches also in Settings → Screens. Each output has a name, an
  assigned screen (remembered by the Window Management API's screen label and position),
  a look, and an enabled flag.
- Adding a look or output needs no code change; the renderer is data-driven.

## Screens and announcement loops

The Screens page (Setup) groups the outputs into three roles by their look: **Audience** (the Main look
and looks authored for the audience), **Stage** (the Stage look) and **Bottom-Third Stream** (the Lower
third look of the lobby and overflow TVs, the Stream look, and any other lyric-only look).

During an announcement loop (a loop of the playlist, typically the pre-service loop; design/37), by the owner's deliberate choice (#17, 2026-11-10):

- Audience outputs show the loop as authored, with its background.
- The Stage shows "Service Starting Soon" with the loop's title and what comes next, not the loop's text.
- Bottom-Third Stream outputs show no lyric band for a loop slide. The lobby shows its look's holding
  slide when one is set (else black), the countdown to service, and a lower third the operator sends;
  the stream shows its key color.

A lobby or overflow TV that should show the announcement loop before the service is set up as an
Audience screen (Main look), not with the Lower third look.

## Transitions

Cut, crossfade and 16 other styles (design/36), with a per-look default and a per-presentation override. Crossfade
interpolates between two fully resident layer stacks; no asset loads during the fade.
Backgrounds crossfade when they change between presentations.

## Props

- Logo: a stored image shown by the Logo action on the Main look.
- Countdown to service: shown as a styled timer on Main, Lower third and Stage looks when
  a countdown cue is live. Format `mm:ss`, with a configurable message under it.
- Message and elapsed timer: Stage look only.

## Output window behavior

- Full screen on its assigned display via `requestFullscreen({ screen })`, placed by the
  operator's Launch.
- Holds a Screen Wake Lock. Hides the cursor. Ignores keyboard input except a hidden
  Ctrl+Shift+Q to close.
- On any renderer error, holds the last presented frame and reports the error. On GPU
  device loss, rebuilds the device and re-arms; the last frame remains visible through a
  2D canvas copy kept for that purpose.
- Never shows technical text to the congregation: when something is wrong it keeps the last picture (black before
  the first one) and tells the operator in the screens list.

## Acceptance

- All looks render the same cue within two frames of each other, verified by a
  Playwright test that captures each window and by the output telemetry.
- OBS chroma keys the stream window with default settings and no fringing on white text
  with a dark outline.
