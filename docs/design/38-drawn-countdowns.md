# Design 38: Drawn countdowns

Status: built (2026-12-27). Not yet seen on the booth computer or a projector (§7). The decisions are in
[ADR 0033](../adr/0033-drawn-countdowns.md).

## 1. In short

- **Twenty countdowns that the screens draw themselves**, in five collections: Youth group, Young professionals, Contemporary
  worship, Minimalist, Maximalist.
- **They count for a length** ("5:00" from the moment they come up) **or to a time of day** ("until 10:00").
- **The numerals do not move while they count.** Only their shapes change; each numeral has its place and keeps it.
- **Each has an ending of its own** at 00:00, which plays once and leaves a last picture until the operator moves on.
- **Added in two places:** Insert > Countdown… on a slide, and "Add countdown…" in a playlist, without a deck.

## 2. On a slide

Insert > Countdown… opens the gallery: what it counts on top, the twenty below. One click puts it on the open slide, behind what is there.

| What people do                          | What happens                                                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Click it, where no other object is      | It is chosen: a frame around the slide, and the side panel "Countdown" with its preview, what it counts, and the ending |
| Change the length, or "Choose another…" | The slide has the changed one at once                                                                                   |
| Delete, or "Remove countdown"           | It is gone and the background from before is back                                                                       |
| Open the Background picker              | It says that a countdown fills the slide, and leads to its settings. Countdowns are not listed there                    |

It has no handles: it always fills the slide. The slide list marks such a slide with a clock and "5:00" or "until 10:00". It cannot
be put on a layout.

The preview runs as the screens would if it came up now: one to a time of day shows the time that is really left.

## 3. In a playlist

"Add countdown…" has the same gallery, and a button for the small one that lies over the slides. A drawn one can be made
small, and a small one can be made to fill the screens, from the item's settings. A countdown from the Media tab becomes such an item too.

## 4. In the service

- The count starts when the slide or item comes up. Coming back to it starts it again; the next slide with the same countdown goes on with it.
- Live shows the time left beside the layers and on the Timers tab. The stage screen does not show it: it has a timer of its own (design/16).
- **Each showing is drawn differently**: other stars, flowers, patches or colours; the numerals, their places and the kind of ending stay.
  The live state counts the showings (`LiveState.countdownTurn`), from service to service, so all screens draw the same one, two in a row are
  never the same, and the next one's first picture is right before its GO. Lists, pages and exports show the gallery's drawing.
- Every screen works the time out from the hub's clock, so all show the same and one that is opened late is right.
- A time of day that has passed means tomorrow's.

## 5. How it is drawn

`packages/renderer/src/countdown`: a scene is a function of the time left, the length, the time since zero and the seed, and of nothing
before it. That makes the preview, the still and every screen alike. Numerals come from outlines in the source (`glyphs.ts`, `FONTS.md`).
Most scenes use 2D canvases; some put their picture through a WebGL pass for light, water, grain or lenses (`shade.ts`).

The motion worker of the generated backgrounds draws them (design/14 "Drawn countdowns"). When it dies or cannot draw, the still
without numerals is what is left, and the slides go on. An output that draws on the CPU, or one that is too slow, changes the picture once a second.

## 6. Tests

- `packages/renderer/src/countdown/countdowns.browser.test.ts`: all twenty in Chromium. The numerals stay put, the still without them has none, the ending is another picture.
- `packages/domain`, `packages/live-state`, `apps/output`, `apps/hub`, `apps/operator`: the count, coming back, going on, the upload, what the editor does.
- `e2e/countdown-timers.spec.ts`: from Insert, and from a playlist, to the screen.

## 7. Open

- How they look on the projectors and what they cost on the booth computer: to be seen before the first service with one.
- A sound at zero.
