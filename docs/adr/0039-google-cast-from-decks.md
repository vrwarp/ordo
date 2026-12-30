# ADR 0039: Decks shows a deck on a TV over Google Cast, with a page of our own that draws the slides

Status: accepted, built 2026-12-29; a first deck was shown on a Chromecast Ultra on 2026-12-30. Date: 2026-12-28, changed 2026-12-29 after the trial with a Chromecast Ultra. The design is
[design/46](../design/46-google-cast.md).

## Context

A small group meets around a TV, not a projector. Chrome can mirror a tab to it already, and videos stutter: the laptop encodes
again what it plays. Google Cast can open a page on the TV instead, if the page is registered with Google.

At first the laptop was to draw the slides and send pictures, on the belief that a Chromecast could not. The trial said otherwise: an
Ultra draws an ordinary slide in under 0.1 s and moves it as fast as its TV shows. It also said where the limits are: movement over a
video, and memory. Out of memory, the device froze until it was unplugged.

## Decision

1. **A receiver page of our own, served by the hub** on the address of Decks. The church registers its address in its own Cast account.
2. **The TV draws the slides**, with ordo's renderer on a plain canvas. The laptop says which slide and step; a video is its file, played by the TV.
3. **One budget of 96 MB for all pictures on the TV**, asked before a picture is made. What does not fit is drawn smaller.
4. **Plainer over a video**: a cut or a very short fade, and steps of a build at once.
5. **A pass for one show.** The TV has no sign-in; it reads one deck's slides without notes, its fonts, pictures and played files until the show ends.
6. **Off unless set up.** Without `ORDO_CAST_APP_ID` no page asks Google for anything and the policy lets nothing of it in.

## Consequences

- Transitions and builds are on the TV as the deck has them, where no video plays.
- The renderer has to run in Chrome 90, and stay so: what it uses that is newer is filled in, and the e2e test takes the rest out of the TV's browser to catch what is not.
- The renderer's caches take their limits from their host. For outputs nothing changes.
- Google's libraries may not be served by us. Decks runs one script from `www.gstatic.com` on hubs with a Cast application, and
  asks for it when it opens. The policy names the folders of those libraries, not the host.
- The TV must reach the hub over HTTPS. A hub without the internet at a retreat has no Cast.
- Not from Apple's phones and tablets, Safari or Firefox.
- A TV that the laptop can no longer hear is said to have frozen; nothing but its plug helps then.
- One video at a time. Generated backgrounds are stills.

## Alternatives

- _The laptop draws, the TV shows pictures_ (the first version). Works on weaker devices, but every change waits for an upload, and
  builds and transitions are lost. It stays for what the TV cannot draw.
- _WebGL on the TV._ No faster over a video on the Ultra, not needed without one, and a second way to draw everything.
- _The output app on the TV._ It wants WebGPU or WebGL 2 for all it does, and its limits add up to more memory than an Ultra has.
- _Mirroring, or the Presentation API with our output page._ No registration, and videos as poor as today.
- _Google's default receiver._ It plays media files only; a slide would be a picture in a player, with no video on it.
