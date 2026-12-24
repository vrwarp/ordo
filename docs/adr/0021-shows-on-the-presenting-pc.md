# ADR 0021: A show runs on the presenting PC, in a window that is not an output

## Context

Decks (design/31) lets a speaker present one deck from their own computer, perhaps at home, while the church's
service runs on the same hub. The hub has one live state, and an output window signs in with its output's token: a
newer window of the same output closes the older one.

## Decision

1. **A show is a held local service** (design/17 "The hold") that an editor core starts on purpose, with the hub
   connected. The hub sends an editor no live state, so there is nothing to ignore, adopt or hand back. Ending the
   show returns the core to idle. An operate core does not run shows.
2. **The audience window is the output app without an output**: `/output/?show=1` on the opener's own origin, with
   no token and no hub socket. State, GOs, clock and files come from its opener over the fallback bus; its
   configuration is fixed (the Main look, this computer's sound); files its opener lacks it reads from the hub with
   the session of that origin.
3. **`decks.<domain>`** serves the operator's build and, under `/output/`, the output app.
4. **A show locks nothing.** Its playlist is never stored and its id says it is a show.

## Consequences

- Opening a show anywhere cannot close, move or change a screen at the venue.
- A show has no health on the hub, no program view, no stage and no slide pictures.
- A show's window shares its origin with its opener, unlike the venue's outputs (design/10). What that costs in
  frames is not measured yet; a host name of its own is the way out.
- An editor core that restarts loses its show: the window keeps its last picture. To solve before Decks ships
  (design/31 W5).
