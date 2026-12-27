# ADR 0015: Closed-manifest live adjustments

Amends [ADR 0007](0007-service-cache.md).

## Context

Booth volunteers follow the service checklist on arrival (45–60 minutes before the service): they press **Go live** early so the service cache reaches 100%, run soundcheck and rehearsal, and put up a prayer slide or welcome loop. During that window—and occasionally during the service itself—the band finalizes song section orders, drops a song, skips specific slides in a sermon deck, or catches a lyric typo.

Under ADR 0007's hard lock, any adjustment required pressing **End service** (which clears every projector to black) and going live again.

## Decision

Keep the **Closed-Manifest Invariant**: `goLive` closes the set of media files, presentations, and fonts (`manifestId`). Adding brand-new items, presentations, media, or fonts still requires **End service** and **Go live** again (fast because OPFS and Cache API are content-addressed).

Inside that closed asset set, the booth operator (`role === 'operate'`) may apply four deterministic `LiveEvent` adjustments through the hub-authoritative shared reducer (ADR 0006):

1. **`item.skip`**: toggle `PlaylistItem.skipped` on any off-air item. `next`, `prev`, `nextItem`, `prevItem`, and `media.ended (advance)` step over skipped items; an explicit `go` into a skipped item automatically clears `skipped`.
2. **`item.arrange`**: set or clear `PlaylistItem.sections` (per-service section order) on any presentation item that is not currently active (`live`, `layers.slide`, `layers.media`, or `audio`). Re-expands cues and remaps active cue indices by offset delta; re-arms the next shown cue.
3. **`item.hideSlides`**: set `PlaylistItem.hiddenSlides` (per-service skipped slides) on any presentation item. Marks those slide cues `hidden: true` without mutating the presentation.
4. **`slide.editText`**: text-only hotfix on an off-air native text slide (refused for currently on-air slides and whole-slide pre-rendered pictures). Re-rasterizes locally using already-locked fonts (ADR 0004).

All four adjustments:
- Introduce zero new file hashes or fonts, preserving 100% hub-down and WAN-down survival (design/17) and zero 60 Hz frame-drop risk on outputs.
- Are persisted silently to the playlist/presentation record so **End service** remains a single confirmation click with no post-service library curation prompts.
- Remain read-only on remote/edit-only devices (`role === 'edit'` and capped phone sessions) while the service is live (single writer).

## Consequences

- `PlaylistItem` gains optional `sections`, `hiddenSlides`, and `skipped` fields (also aligning with design/28 §3.5).
- `APP_VERSION` bumps to `0.12.0` so every connected window runs the updated reducer and cue expansion.
- `LiveService` journals these small events and snapshots the updated `resolved` copy as needed; `End service` stays a single click.

## Amendment (0.16.1)

From a stress test of 0.15.0 and 0.16.0:

- **A text fix for the slide on air waits; it is no longer discarded.** "On air" is by slide, so a later repeat of
  the slide on the screens (a chorus) is on air too, and its fix was dropped without a word. `slide.editText` for
  such a slide is kept in `state.pendingTextEdits` (one per text object, at most 64, a newer one replacing the
  older) and made by the event that takes the slide off air, so its next showing has it. The words on the screens
  still never change while they are read. End service saves the waiting fixes with the ones already made. The live
  view offers the fix on the live slide and its repeats, and says when it will be applied.
- **A text fix keeps the formatting.** The reducer and the save at End service set the new words with
  `editText` (`@ordo/domain`), as the editor does: runs and paragraph styles follow the change. Replacing the text
  under the old runs moved colored words, and the paragraph styles (numbering, bullets) were dropped.
- **A screen that already drew the slide shows the fix.** The slide's render key (`plan.ts`) carries a signature of
  the slide's words (and of the next slide's, on a look that draws it): the cue, slide id and manifest do not
  change with a fix, so the old key kept the prepared picture of the old words until the window was reloaded.
- **The armed cue follows every adjustment.** After `item.skip`, `item.hideSlides` and `item.arrange` the armed cue
  is the default again (the cue after the live one, or the first before any GO) unless the operator picked another
  (`select`): an item skipped and included again, or a slide hidden and shown again, is where Space goes. It used
  to be recomputed only when the armed cue itself had just been skipped or hidden, so including an item again left
  Space pointing past it.

## Amendment (0.35.0)

**The hub saves the adjustments, not the page** ([design/39](../design/39-rooms-and-versions.md) step 0). The browser that pressed End service
used to save them afterwards, so closing it lost them. The hub now does it at End service, or when another playlist takes the
service's place, and keeps them until the library has them. It compares three versions: what somebody else changed in the library
since the service went live stays, and only what was changed live is written. A deck that Booth may only view is not written, and
the page says so. A service that ended on the operator's PC without the hub hands them over when the hub is back.
