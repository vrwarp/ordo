# ADR 0042: A background runs on until something replaces or clears it, and a slide can show the next one's

Status: accepted, built 2026-12-31. Date: 2026-12-31. The rules are in [design/11](../design/11-domain-model.md) ("Cues"), the control in
[design/15](../design/15-operator-app.md) and [prd/03](../prd/03-editor.md).

## Context

A background is a layer of its own under the slide. From the first version a slide without one left the running one on, as ProPresenter does. Since
0.5.0 (PR #17) entering a playlist item cleared it when the slide entered had none, and an item could opt out with "Keep the previous item's background"
(`keepBackground`). No document says why. The one trace is a test name, "scopes backgrounds to playlist items".

What that rule cost showed later:

- A playlist from ProPresenter came up on black wherever a lighting trigger or a see-through deck stood between two songs. The import then set
  `keepBackground` on nearly every item it made, to get back what ProPresenter does.
- It needed its own machinery: a mark on every cue (`clearOnEntry`), a rule for each deck of a loop, a field a phone may not change.
- What it was for is now said in the playlist. A section of the kind Announcements or Sermon clears the background, and a trigger can
  ([ADR 0040](0040-triggers-in-the-playlist.md)).

With backgrounds running on, a slide without one shows what ran before it. A lead-in wants the opposite: an empty slide, a title or "Please stand" before a
song should bring the song's background up a step early. ProPresenter does that by putting the media on the lead-in slide by hand, in every set.

## Decision

1. **A slide without a background leaves the running one on**, in its item and in the next one. Entering an item clears nothing.
2. **`keepBackground` is gone**: the checkbox, the field of a playlist item and of a deck in a loop, and the cue's `clearOnEntry`. Nothing is moved over.
3. **What still takes a background away**:
   - a slide that says so (`Slide.clearBackground`, a ProPresenter clear action);
   - a section or a trigger that clears the background, and the Clear background action;
   - a slide without one in a deck that contains songs, so a song's background ends with the song ([ADR 0024](0024-songs-copied-into-decks.md));
   - the end of the slide or item a drawn countdown is on ([ADR 0033](0033-drawn-countdowns.md)).
4. **A slide can show the next slide's background** (`Slide.backgroundFromNext`), and the editor says all three things a slide's background can be,
   as one switch in the Slide panel: **Same as before** (it has none of its own, which was the silent state), **Same as next**, and **Its own** (a
   picture, a colour, a countdown). The first two remove what the slide had of its own; choosing a picture, a colour or a countdown makes it its own,
   and the colour is offered under "Its own" alone.
   Where the presentation has a background the first choice reads **Default**, since that is what such a slide shows.
5. **"Next" is what Next goes to**: the next slide in the order the service plays, past hidden slides, skipped items, headings, trigger rows and
   sounds, and from the last slide of an item the first of the next. A loop plays round, so its last slide looks at its first.
6. **It takes what that slide ends up showing**: its background, its clear, or what a slide after it gives it in turn. Where the next slide brings
   nothing (it has no background, or what follows is a video, a picture or a timer) the slide shows what it would by itself. A drawn countdown is not
   taken: it belongs to the slide it is on.
7. **It is worked out when the cues are made, from the playlist**, not from what is on the screens. A jump to the slide, a Prev back into it and every
   preview show the same, and the reducer does not know of it. The cue carries the background as an override, so a colour the slide was imported on does
   not hide it.

## Consequences

- A playlist made in ordo that counted on the clear now shows the background of the item before behind a deck that has none. An item that must start
  clean gets a Background of its own, or stands under a section that clears, or has a trigger that does.
- A stored `keepBackground` is read by nothing and is dropped when its playlist is next saved.
- The ProPresenter import marks nothing on its items any more. What it brought before plays as it did.
- In its deck alone (the editor, a card, print, a link) the order is the deck's own, and the last slide has none after it. In a service it looks at the
  next item.
- The slide's own choice goes before the item's Background and the deck's. Those show where the next slide brings nothing.
- A tab left open on 0.48.0 would clear on entering an item and drop `backgroundFromNext` when it saves: APP_VERSION 0.49.0.
- A slide in a presentation that has a background cannot be "same as before": without one of its own it shows the presentation's.
- Not built: the same choice for a whole item of a playlist, and the switch on a phone.
