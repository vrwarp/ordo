# ADR 0041: Files come from Google Drive through Google's own picker, which opens single files to ordo

Status: accepted, built 2026-12-30; not yet tried with a real Google account. Date: 2026-12-30. The design is
[design/48](../design/48-google-drive.md). (0040 is taken by a pull request that is open.)

## Context

Many decks for a service are made in Google Slides. Bringing one in meant downloading it as PowerPoint and dropping the file.

An app may ask Google for all of somebody's Drive, which Google allows only after a security review every year, or for single files that
the person chooses in Google's picker. The second needs a key and nothing from the people who use it.

## Decision

1. **Google's web picker with the scope `drive.file`.** ordo sees the files that were chosen and no others.
2. **Off unless set up**, with `ORDO_GOOGLE_PICKER_KEY`. Without it no page asks Google for anything and the policy lets nothing of it in.
3. **No token is kept.** It is asked for at each use.
4. **The page fetches the files.** Only a Google Slides deck over Google's 10 MB for conversions comes by way of the hub, from the address Drive names.
5. **Not in Booth during a service.**

## Consequences

- Decks and Booth run two scripts of Google's on hubs that have the picker. The policy names their folders, not the hosts.
- On those hubs both send the name of the site, without the page, to other sites (`Referrer-Policy`): Google's check of the key needs it.
- A token of a person passes through the hub for a large deck, for that one file.
- It needs the internet. Without it, files of the computer are left.

## Alternatives

- _All of Drive, with a list of our own._ A review by Google every year for each church's app, and more access than anyone wants to give.
- _Google's picker without a script_, by a redirect. Google has it for apps on computers and phones and sends web apps to this one.
- _`files.download` for large decks._ More steps to an address that a page may not read either.
- _Only saying that a deck is too large._ What is left when Google does not give the file to the hub.
