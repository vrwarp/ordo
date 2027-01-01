# PRD 10: Phones, outside the service

Team members use their own phones during the week to look at the library and to make small changes:
from home, on the bus, at rehearsal. Running a service stays on the booth computer. A phone can look at
everything and change a little; it never changes what is live. The design is
[design/28](../design/28-mobile.md); its phases P0 to P3 are referred to below. A phone uses the venue
PC's words: Audience, Stage and Bottom-Third Stream for the screens, the Lyric Script for a song's words;
Setup, Screens and the Banner belong to the booth computer.

**The order since 2026-12-25** ([design/28](../design/28-mobile.md) §17). This document was written for what is now
Booth. Phone editing starts in Decks: drafts kept on the hub, then speakers fixing their own decks, then Booth's
lyrics, the fast follows, plans, and musicians last. P1 to P3 below name parts of the design, not that order.
Charts for the band have requirements of their own: [prd/16](16-charts.md).

## Users

| User                     | Needs on a phone                                                                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Worship lead             | Find any song, see Sunday's plan, add or reorder songs, pick the order for this service, fix a lyric, swap a background |
| Pastor or speaker        | Check that the sermon deck looks right, fix a typo, hide a slide for this service, write stage notes                    |
| Musicians                | Read the plan, keys and orders, and the words by section, without being able to change anything                         |
| Tech volunteers          | Check slides on every screen, see whether media is ready, fix small things while preparing                              |
| Communications volunteer | Add an announcement from a template with a photo from the camera roll; upload event photos                              |
| Interpreters             | Read the week's words ahead of time, right-to-left text shown correctly                                                 |

## Fixing a deck in Decks (first)

- Open and go through a person's own decks and those shared with them. Whoever may edit a deck on a computer may edit it
  here.
- Fix words with every text tool of the computer, the common ones first. The slide is away while the keyboard is up and
  back when it closes; a note says when the words do not fit their box.
- Swap a photo from the camera roll or the shared media; crop, place and rotate it in its frame. Change the order of
  slides. Undo each step.
- Changes wait as a draft, "Not in the deck yet", until Done. The draft follows the person to a computer. Two people on
  one slide: the slide's lock, and both versions kept.
- Read-only while the deck is in a running service.
- After the launch: the deck's history, a new deck, layouts and then moving boxes.

## Viewing the library (P1)

- Plans by date and time in the venue's time zone, the next one first, each with its readiness: "Ready", or
  what would make Go live fail or what to check (media still processing, a missing font, text that does
  not fit).
- A plan's items with their order for this service and key; a song's words by section; a deck's slides.
- Search by title, words, author, CCLI number or tag, from a field at the bottom of the screen; a match in
  the words shows the line.
- Slide previews drawn the way the screens draw them: the Audience screen, the Bottom-Third Stream (the
  lobby's lower third, and the livestream key over a simulated camera) and the Stage with the next slide,
  with the screens' own rules (a slide's Bottom-Third text, scripture, nothing on the Bottom-Third Stream
  during a loop). Where a phone's browser may break a line differently, the preview says so.
- Media with its state in words ("Processing", "Waiting for the service to end").
- Reading works offline from the phone's copy, which says how old it is.

## Light changes (P2)

Lyrics come first. What changes a plan waits until plans have a history, and the order of a song follows the lyrics.

- Fix words in a slide, keeping its formatting; split a slide at the caret or into 2-line slides and merge
  slides, as the Lyric Script does on a computer, with its warning when a slide has more lines than the
  Bottom-Third Stream shows; find and replace; edit a stage note.
- Hide a slide in this service only, or everywhere; duplicate or move a slide.
- Add, remove and reorder plan items; pick a saved arrangement or a section order for this service, step
  by step as in the Lyric Script.
- Set a background for this service, for one slide or for all slides of a song, from the library or the
  camera roll; replace an announcement picture.
- Add an announcement slide from a template (presentations tagged `template`) to this service's own deck.
- Create a song from pasted lyrics.
- Not on a phone: canvas layout, themes, looks, fonts, Setup and Screens, settings, imports, deletes, PINs,
  lighting (MIDI) cues, and an item's music, countdown or background carry-over.

## Safety

- The live playlist and its presentations are locked while live; a phone shows "Live at the venue"
  with the plan's name and the lock, never slide text.
- Every presentation and plan save is a revision; History restores any of them. On a phone History lists
  the revisions and draws one only when asked. Undo works within the session and after a save.
- Unsaved text is kept on the phone as it is typed. A change refused because its plan went live is kept
  and offered after the service.
- Two people changing the same song or plan: different parts are combined; the same line asks which to
  keep and can copy the phone's text; plan changes are re-applied to the newer plan.
- Changes that affect every plan using a song say how many plans and ask twice.
- Within the hour before a plan's service time a change warns first, and the booth computer's playlist editor
  marks changes made from phones. Media that is not ready cannot be added within 12 hours of a service.
- Phones never slow a service: heavy processing and large uploads wait until it ends, and the load of
  phones in use is measured at a rehearsal before each phase ships.
- A phone downloads only what it shows: never the slide editor, the live view, Setup or the settings
  (at most 300 KB compressed to start).

## Access

- P0 to P2: the edit PIN (or the operate PIN) on a phone gives a capped session that cannot run a service,
  delete, or change settings, fonts, themes or imports. Sessions last an hour; there is no "remember".
- P1: an optional view PIN for musicians: reading only, without deck notes or unapproved photos.
- With accounts ([design/34](../design/34-accounts-and-access.md)) a phone signs in with Google, for 90 days when kept.
  This covers most of what the passes below were for. View-only access for musicians is still to be designed.
- P3: per-phone passes, issued from the iPad or the booth computer by QR code or invite link, unlocked with
  Face ID or a fingerprint, named in History, revocable one by one.
- A lost phone: change the edit PIN, which signs out every phone (P0 to P2), or revoke its pass (P3); the
  phone's copy is removed on its next contact. A phone that has not reached ordo for 14 days hides its copy until someone signs in.
- Photos lose their location data on upload and wait in an Inbox, hidden from musicians, until an editor
  uses or approves them.

As built in P0 (the phone's side): a phone (a device whose shorter screen side is under 600 px, so Safari's
"Request Desktop Website" still counts) signs in with the keypad and no "Remember this device"; the request
asks the hub for the capped `light` session when the hub offers it, and the sign-in names the venue ("ordo at
op.church.example") and says "On a phone you can look at everything. Changes are made on a computer or iPad."
In Safari it adds that the home-screen app signs in on its own. Too many wrong PINs give the time
the wait ends, and say when everyone on the same Wi-Fi may share it. A phone that signed in before this release
is signed out once, with "Phones now sign in for an hour at a time. Enter the PIN again." A phone never sees the
first-run setup: "ordo is not set up yet. Set it up on the booth computer: it sets the PINs." When a phone's hour is up
or a PIN changes, whatever was open on it closes and the sign-in says "Signed out. A phone signs in for an hour
at a time, and a PIN change signs it out. Enter the PIN to keep looking."; while it connects it says
"Connecting to ordo…", and "Can't reach ordo. Trying again…" when it cannot. A video waiting for the service
says "Waiting for the service to end". The booth computer, iPads and Android tablets sign in as before.

With the hub's side in place (P0 integrated, 2026-11-14), that sign-in gets a session of at most an hour that is
never remembered, and the hub refuses a phone everything a phone must never do (running or changing the
service, deleting, settings, fonts, themes, imports, a slide's lighting cues), with a line the phone shows. The
booth computer's **Protect the hub during services** (Settings → PINs and phones, off by default) is turned on for the rehearsal
service with phones that is P0's gate; until then nothing changes on the booth computer.

## Accessibility and languages

- Usable with one hand: primary actions, search and sheets at the bottom; every control at least 44 px
  (P0); text follows the phone's text size up to 200%.
- VoiceOver, TalkBack, Voice Control and Switch Control can do everything, including reordering without
  dragging.
- Slide text in any direction is shown per paragraph; the phone screens can be translated, including
  right-to-left languages.

## Not now

Live control, a phone remote or clicker, GO or Next on a phone, a stage or confidence view on a phone, an
audience lyrics feed, booth messages, imports and canvas editing on a phone. design/28 §11 says why for
each and what it would need.

## Acceptance

- In a usability session the worship lead does every light change above one-handed on her own phone, and
  finds any song in under 10 seconds.
- Sunday's plan reads in airplane mode from the phone's copy.
- On five real slides, the Audience, Bottom-Third Stream and Stage previews match the screens.
- A phone session cannot GO, clear, launch outputs, delete or change settings, even by crafting API calls.
- During a rehearsal service with 20 phones browsing and two uploading, every output reports zero missed
  vsync.
- A musician with the view PIN or a view pass reads the plan and sees no deck notes.
