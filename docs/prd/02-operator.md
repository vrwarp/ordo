# PRD 02: Operator view

The operator view is the screen the volunteer runs the service from. It lives on the
operator's monitor; the outputs are separate windows on the other displays.

## Layout

| Region       | Content                                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top bar      | Warnings, clock with ON AIR / Not live, End service, Launch, the Audience and Stage lamps (each lists its screens)                                    |
| Left column  | The live playlist: presentations and media in order, the live item highlighted                                                                        |
| Center       | Slides of the selected presentation, grouped by section, following the active arrangement; the live slide outlined, the armed slide with a NEXT badge |
| Right column | Program view: a live picture of each screen; below it stage tools: message, timers, banner and notes                                                  |
| Bottom bar   | Clear layer menu, play, restart, time and Stop audio, lighting presets, volume and Mute, Bible, Blank slide, Clear all                                |

The operator view never renders with WebGPU. Slide thumbnails are CSS renders of slide
data at small sizes. Program thumbnails are video streamed from the outputs
([design/15](../design/15-operator-app.md)).

## Playlists

- A playlist is an ordered list of items: presentation (with a chosen arrangement),
  media item (video, image, audio), timer item, or action item (clear, logo).
- Playlists are built in the operator view or from home. Drag to reorder, insert from
  the library search, remove.
- "Go live" on a playlist makes it the live playlist: the hub freezes its asset and font
  manifest, builds the service cache manifest, and every connected output and the operator
  prefetch it. The foot of the page shows "Media ready N%" until every screen has every file. Adding new items,
  presentations, media, or fonts requires "End service" and "Go live" again; remote/edit
  sessions see the live playlist as read-only. Inside the closed manifest, the booth operator
  may skip/unskip items, adjust song section order (`sections`) and skipped slides
  (`hiddenSlides`) on off-air items, and hotfix native text on off-air slides (ADR 0015).
- Only one playlist is live at a time. "End service" releases the lock and clears all layers
  in a single confirmation click; live playlist adjustments are kept on that service's playlist.
- A presentation item can play music on its slides (the pre-service loop's) and run a service countdown.
  Entering the item starts its countdown, whichever slide the item is entered on: past a
  hidden first slide with Next, with Next presentation, a go-to-item key or MIDI jump, a click on a later
  slide in the continuous grid, or Prev back into it. Moving within the item does not. Music that
  was deleted or is still processing never stops Go live: the item plays without it, and the live view
  says so ("Live with a warning").

## Navigation and GO

| Action                | Default keys                                              | Behavior                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next slide            | Space, Right, Down                                        | Arms and goes to the next slide in arrangement order; at the end of a presentation, moves to the next playlist item                                                           |
| Previous slide        | Left, Up                                                  | Previous slide in arrangement order                                                                                                                                           |
| Go to slide           | Click, or 1 to 9 for the Nth slide of the current section | Jumps anywhere; if the target is not armed, holds the current slide until armed                                                                                               |
| Next presentation     | Page Down                                                 | First slide of the next item                                                                                                                                                  |
| Previous presentation | Page Up                                                   | First slide of the previous item                                                                                                                                              |
| Section jump          | Click a section label                                     | First slide of that section in the presentation shown in the center column (which may not be the live one); Stream Deck and MIDI section actions act on the live presentation |
| Blank slide           | F1, Escape                                                | Clears the Slide layer; background keeps playing. While a dialog is open (Diagnostics, a confirmation), Escape only closes it and F1 does nothing (see Dialogs below)         |
| Bible passage         | F6                                                        | Looks up a passage and shows it in the place of the slide, which is there again at the next press ([design/49](../design/49-live-bible-passage.md))                           |
| Black                 | None; Settings, Keyboard can map one                      | A black cover over every audience output; what is under it plays on. Again, or going to a slide, lifts it                                                                     |
| Clear all to black    | F2 (press twice within 2 s, or hold for 1 s)              | Every layer black on every output. Confirmed by the double press, or by holding the key or the Clear all button for one second, to avoid accidents                            |
| Clear banner          | F3                                                        | Clears the banner only (the Lower third layer)                                                                                                                                |
| Clear props           | F4                                                        | Clears Props                                                                                                                                                                  |
| Logo                  | F5                                                        | Shows the venue logo look on audience outputs; with no logo chosen it changes nothing and says so                                                                             |
| Play or pause media   | F8                                                        | For the live media item                                                                                                                                                       |
| Restart media         | Shift+F8                                                  |                                                                                                                                                                               |
| Launch screens        | Ctrl+Shift+L                                              | See [prd/04](04-outputs-and-looks.md)                                                                                                                                         |

Keys are handled on keydown with no debounce. Keys act only when the operator window is
focused and no dialog is open; Stream Deck and MIDI act regardless of focus and of dialogs
([prd/07](07-control-surfaces.md)).

Dialogs: while any dialog is open, no live key in the table above acts (Space, the arrows,
Page Up and Page Down, F1 to F8, Ctrl+Shift+L, the digits), whoever opened the dialog. Space
or Enter presses the dialog's own focused button (Space on End service's confirmation ends
the service), Tab and Shift+Tab move only between the dialog's own controls, and Escape
closes it. Dialogs that can open during a service: Diagnostics, End service's confirmation,
and, without the operator doing anything, "Choose the display
for each screen", "The hub is back with a different service", "The hub is back", "Go live without
the hub?" and "Could not go live". Close the dialog to use the keys again; the Stream Deck
and MIDI keep working meanwhile.

### Arming

- Selecting a slide (highlight without GO) arms it on every output. The slide shows a
  per-output dot: gray (not armed), amber (arming), green (armed), red (failed).
- GO on an armed slide is a pointer flip at a hub-scheduled frame; every output switches
  on the same vsync.
- GO on a slide that is not yet armed holds the current content until all outputs report
  armed, then goes. The operator sees the amber state during the wait. Typical wait is
  under 200 ms from the service cache.
- The next slide in arrangement order is pre-armed automatically after every GO, so
  Space is always instant.

### Media items

- A video item goes live on GO, plays once or loops per its setting, and reports remaining
  time to the operator. The slide that was up leaves every screen with that GO (the Stage and the lobby
  included); it does not come back when the video ends. At the end of a non-looping video the output holds the last frame
  until the next GO (configurable: hold, black, or advance).
- An image item behaves like a one-slide presentation.
- An audio item plays through the audio engine with no visual change
  ([prd/06](06-audio.md)).
- A background is on the Background layer and runs on until something replaces or clears it, as in
  ProPresenter (ADR 0042): a slide or an item without one shows the one that ran before it. It changes when a
  slide, an item or a presentation brings another, and ends where a slide, a section (Announcements, Sermon) or
  a trigger clears it, or the operator does.
- A slide set to "Same as next" (prd/03) shows the background of the slide that follows it, in the next item
  too, so a lead-in brings a song's background up a step early. It shows the same whichever way it is reached.

## Layers

Each output composites five layers in this order from back to front: Background, Slide,
Lower third, Media, Props. The operator can clear each independently. What each look does
with each layer is in [prd/04](04-outputs-and-looks.md).

## Stage tools

- Message: a text field and Send; the message appears on the stage screen until Dismiss
  or an optional timeout (30 s, 1 min, 5 min). The same words sent again replace the message that is up. Last five messages are reusable with one click.
- Timers: a countdown to a time of day (service start), and an elapsed timer started by
  the operator or automatically by a playlist timer item (for example when the sermon
  presentation goes live). The countdown to service start is for the audience and lobby looks, when a
  countdown cue is live; the stage screen has a stage timer of its own, for the speaker and crew.
- Clock: always on the stage screen.

## Health and recovery

- Each output reports once per second: connected, armed cue, live cue, frames presented,
  frames missed, long tasks, cache state, GPU device lost. The Audience and Stage lamps at the top are
  green when every screen of the group works, amber when one needs a look and a red ring when none is
  open; a click lists the screens with their dots, and hovering one shows the numbers.
- Launch opens the screens that are not open yet and leaves the open ones as they are.
  Relaunch (button and Ctrl+Shift+R) closes and reopens every output window
  on its remembered screen and re-arms the live and next cues. Outputs hold their last
  good frame while being replaced where possible.
- Hub disconnected: the top bar says so in amber, the operator keeps working from the service
  cache, and outputs follow the operator through the fallback bus
  ([prd/08](08-reliability.md)). Reconnect is automatic and silent.

## Program view

A live thumbnail per output, 10 frames per second, with the output's name and health. It
shows pixels from the output, not a reconstruction. While this PC runs the service without the hub no
pictures come: the pane says so and draws what each connected screen should be showing. A click on a small
one shows it large.

## Acceptance

- A volunteer with the one-page checklist runs a 90 minute rehearsal with no help.
- Every action above has a key, a Stream Deck action and a MIDI action.
- Space after GO is always instant because the next slide is pre-armed.
