# 48. Files from Google Drive

Status: **built** (2026-12-30), not yet tried with a real Google account: the tests have a pretend Google (§7). The decision is
[ADR 0041](../adr/0041-googles-own-picker-for-drive.md).

## 1. What it is

**Choose from Google Drive…** where a PowerPoint file can be chosen: the Import page of Decks, "Import a deck" and "Slides from a deck or file" in its
editor, and Library → Import in Booth. Google's own picker opens over the page. What is chosen there is imported as if it had been
downloaded and dropped: Google Slides, PowerPoint files (.pptx, .ppsx, .potx, .pptm) and PDFs, from My Drive, shared files and shared drives.

It is there when the hub has a picker key (`ORDO_GOOGLE_PICKER_KEY` with `ORDO_GOOGLE_CLIENT_ID`; [deploy](../../deploy/README.md#files-from-google-drive)).
It needs no accounts: a hub with PINs only can have it, with the client's ID and no secret.

## 2. What Google lets ordo see

The scope is `drive.file`: the files somebody chooses in the picker, one by one, and nothing else in their Drive. Google counts it as not
sensitive, so the church's app needs no security review.

A token is asked for at every use and kept nowhere: not in the page after the files are there, not on the hub. On a shared computer the next
person would otherwise see the files of the one before in the picker. Google's window closes by itself when the person has agreed before. With accounts
it opens for the address they are signed in with; under a PIN Google asks which account.

## 3. In the page

`lib/googlePicker.ts` has Google's two libraries: Google Identity Services for the token, and the picker. Google allows no other copy of
them. They are loaded when the button appears, because a browser opens Google's window only right after a click.

The picker's tabs: **Recent** (files that can be imported, without folders, the last changed first), **My Drive** from its top folder,
**Shared with me**, **Starred** and **Shared drives**. Google calls the call that names a tab (`setLabel`) deprecated and has no other. Without it
the tabs work and have the names that Google gives them.

On a phone ([design/28](28-mobile.md) §17.11) the picker has the whole screen. Google makes its window as wide as a phone but at least 480 px
high, which a phone on its side does not have; `decks.css` overrides the size by Google's class names, tried against its real window without a
sign-in (2027-01-02). If Google renames them, the picker is as Google sizes it.

While the picker is open no key of ordo's acts, and a dialog under it does not take the focus back (`registerModal`).

**In Booth not during a service.** The button is off then and says so, and nothing of Google's is loaded into the page that runs the
service. If it was loaded before, it stays, and does nothing.

## 4. How a file comes

`services/driveFiles.ts`. The page fetches each file from Google itself, one after another:

1. PowerPoint and PDF files as they are (`files.get`, `alt=media`), of any size that an import takes.
2. Google Slides converted to PowerPoint by Google (`files.export`).
3. **Google stops that conversion at 10 MB** (`exportSizeLimitExceeded`), which a deck with many photos passes. Drive also names an address for
   each format of a file (`exportLinks`), and that one has no such limit. It is meant for a browser window, and a page of another site may not read it. So the hub fetches it:
   `POST /drive/slides { id, token }` (`apps/hub/src/drive.ts`).
4. When that does not work either, the page says that the deck is too large, with a link that downloads it from Google. The person drops
   that file on the page, as everybody had to before.

A file that does not come says why and leaves the others.

The other way that Google documents for a large file is `files.download`, a job that is asked until it is done. It ends in an address
like that of step 3, so it would need the hub too, for more steps.

## 5. What the hub does with a token

It gets one only in step 3, for one file, and only to pass on. It asks Drive for the address by the file's ID and takes no address from the
page. It follows it over https to `docs.google.com` and `*.googleusercontent.com` and nowhere else; only the first is shown the token.
Two decks at a time, 1 GB and ten minutes at most, nothing stored, nothing of it in a log.

## 6. The policy

Only on a hub with the picker, and only for Decks and Booth, never for a screen, the stage or the band
([design/21](21-security.md)):

| Directive         | Added                                                                                                     | For                          |
| ----------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `script-src`      | `https://apis.google.com/js/`, `https://apis.google.com/_/scs/`, `https://accounts.google.com/gsi/client` | the two libraries            |
| `frame-src`       | `https://docs.google.com`                                                                                 | the picker                   |
| `connect-src`     | `https://www.googleapis.com/drive/v3/files/`                                                              | the chosen files             |
| `Referrer-Policy` | `strict-origin-when-cross-origin` in place of `same-origin`                                               | the check of the key (below) |

Google checks on which site a key is used by the address the browser sends along. Under `same-origin` it sends none, and the picker says
"The API developer key is invalid". Now Google is told the name of the site, never the page.

The key, the client's ID and the project's number are no secrets. `GET /auth/me` gives them to who is signed in.

## 7. Tests

- `apps/hub/test/drive.test.ts`: the settings, the policy, and large decks against a pretend Google, with addresses that lead elsewhere.
- `apps/operator/test/driveFiles.test.ts`: names, formats, and what is said of a file that does not come.
- `e2e/decks-drive.spec.ts`: Decks, its editor and Booth, with a pretend Google at Google's own addresses (`e2e/pretenddrive.ts`), so the hub's policy is held
  against them.

## 8. Open

1. **A real account.** Not known until then: whether Google's libraries load only from the folders of §6, whether a token for `drive.file` opens
   the address of §4 step 3 (it did with a wider one, for others, up to 33 MB), whether the tabs have the names of §3, and Safari on an iPad.
2. **Deck files (.ordo) in Drive.** The picker filters by kind, and Google has none for them.
3. **Pictures and videos** for the media library.
4. **The Electron shell** ([apps/shell](../../apps/shell/README.md)): Google does not sign people in inside such apps.
