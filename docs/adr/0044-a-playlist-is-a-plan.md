# ADR 0044: A playlist is called a plan

Status: accepted, built 2027-01-02. Date: 2027-01-02.

## Context

One record had two names. Booth on a computer, the hub's API and the code said "playlist", the word of ProPresenter, which ordo began as a
replacement for. Booth on a phone and the band's page, made later and for people who never used ProPresenter, said "plan". Music playlists
(design/41) had the word as well.

A plan that holds a playlist beside other things of the day (who speaks, notes, a script), and an app of its own for it, were talked through on the
same day and left: nothing that went wrong on a Sunday asks for them yet.

## Decision

1. **It is a plan everywhere**: on every screen, in the API (`/plans`, `planId`), the events, the live state (`resolved.plan`), the database and the code.
2. **Two things are still playlists**: music playlists, and what ProPresenter calls so in its own files. The importer reads playlists and makes plans.
   The ids of imported plans go on beginning with `pro7-playlist-`, or an import would not find what it brought before.
3. **Versions before and after do not work together.** The hub, Booth, the screens and the iPads are updated at once; APP_VERSION 0.54.0 makes open
   pages load again.
4. **What is stored is carried over**, everywhere it is kept (`packages/domain/src/storedPlans.ts`):

   | Where                                                                 | How                                                                                          |
   | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
   | `ordo.db`                                                             | Migration 35 (`plansmove.ts`), after a copy of the library beside it: `ordo.db.before-plans` |
   | `live.db`, with a service that is running                             | Once, as it is opened                                                                        |
   | Copies of past services, weekend files                                | As they are read; the files stay as they are                                                 |
   | A browser's stores: unsaved work, what waits for the hub, the library | Version 2 of the store                                                                       |
   | Bookmarks (`#/playlists/…`)                                           | They open the plan                                                                           |

5. **No version from before opens the library any more** (`PLANS_FORMAT`). It would find no playlists and make an empty list.

## Consequences

- There is no way back but the copy. Delete `ordo.db.before-plans` once a few services went well; it is as large as the library's database.
- Whoever calls the API by themselves has to change the addresses.
- Decision records and reviews from before keep the word they were written with.
