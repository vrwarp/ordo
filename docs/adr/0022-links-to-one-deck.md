# ADR 0022: A link opens one deck to someone without a PIN

Amends [ADR 0010](0010-security-public-hub.md), which let in PINs and output tokens only.

## Context

A pastor reviews a deck on a phone, or a guest speaker reads it, and neither should get the edit PIN, which opens the
whole library (prd/11 J11). The hub is on the internet, so a link is a door from outside into a hub that also runs the
service.

## Decision

1. **An editor makes a link to one deck** (role `edit`, cap `full`): to look, or to look and comment. It ends by itself
   after 1 to 90 days (two weeks unless changed) and anyone with a PIN can end it sooner. A deck has at most 20.
   Editing by link is not offered: whoever edits uses a PIN.
2. **The secret is 32 random bytes, kept on the hub as a hash and shown once.** It sits in the URL fragment after `#`, which
   browsers never send to servers. The page hands it over once in a request body and gets it back as a cookie (`HttpOnly`,
   `SameSite=Strict`, the path of that link only), so it is in no log and no `Referer`.
3. **A link is not a session.** It gives no principal: every other route answers its holder 401 as it answers anyone. Its
   own routes (`/shared/:link/...`, access `public`) check the link on every request. A wrong secret and a link that ended,
   or never was, get the same 404.
4. **What it shows is a copy built field by field** (`sharing.ts`, `sharedSlide`): a field added to a slide later stays
   private until someone lists it. Left out: hidden slides and kept second versions, with their files and comments; the
   speaker's notes, unless the person sharing checks that option; the imported PowerPoint file, which holds all of these.
   A file is served only when that copy names it. A clip shows as its still image. Of a slide's sound the page is told that there
   is one (`sounds`), not which, and it says so under the slide; a muted one is not mentioned.
5. **Comments are a table of their own.** A comment never saves the deck, so nothing a guest writes reaches a save, a
   revision or the live service. One link writes at most 30 in ten minutes; a deck holds 500, of which 200 by link, so
   guests never fill it for the team. A guest's comment is marked as such, and ending a link can delete them.
6. **Changing the edit PIN ends every link**, as it ends every phone. Archiving or deleting the deck closes its links (an
   archived deck brought back has them again until they expire). Restoring a backup ends every link in it.
   The same goes for the other doors for guests: codes for room computers, drop-off links and the passes of TVs (`guestdoors.ts`).
7. **Strangers get little of the hub.** A request without a PIN has a body of 32 KB at most, each link is rate-limited per minute, and the live process forwards such requests over connections of their own (`proxy.ts`).
8. **A link that may edit** (0.40.0) changes the words of one slide, or adds one text box, and nothing else (`guestSaveSlide`). The page
   has the copy of point 4, so what it sends back is never stored as the slide: only the words are taken from it.

## Consequences

- Whoever has the link has the deck: it can be forwarded. The dialog says so, and says that a commenter reads the other
  comments.
- The name on a comment is what its writer typed. Nothing proves it.
- The page draws the slides in the guest's browser, so it sends the slides' text, images, and fonts.
  Words laid out but not drawn are made unreadable first, except on a slide kept in a slide file (design/29).
- An older build ignores both tables: after a rollback links answer 404, and come back with the newer build if they
  have not ended.
- The live service does not depend on any of it: these routes run in the library process.
