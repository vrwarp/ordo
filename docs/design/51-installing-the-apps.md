# Design 51: Booth, Decks and Band as installed apps

Status: built (2027-01-02). Tried in Chromium that says it is Safari; not yet on a real iPad, iPhone, Mac or Android phone.

Packages and apps involved: `packages/client` (`install.ts`), `apps/operator` (Booth and Decks), `apps/band`.

## 1. What it is for

Installed, an app has an icon and a window of its own, and the browser is less ready to delete what it keeps for running without the hub. On an iPad
that is the only place where a musician's copy stays ([prd/15](../prd/15-worship-team.md) W7). Until now Booth and Band could be installed by whoever
knew where the browser hides it, and Decks could not.

## 2. Three apps, not one

| App   | Page                                            | Manifest                                    | Starts at      |
| ----- | ----------------------------------------------- | ------------------------------------------- | -------------- |
| Booth | `op.` or `/`                                    | `apps/operator/public/manifest.webmanifest` | `./`           |
| Decks | `decks.` or `/decks/`; `decks.html` in the demo | `apps/operator/public/decks.webmanifest`    | `./decks.html` |
| Band  | `/band/`                                        | written by `apps/band/vite.config.ts`       | `./`           |

- **A page offers its own app only**: the one its `<link rel="manifest">` names.
- **No manifest has an `id`.** A browser reads an `id` against the host, not against the manifest: with `./` in both, Booth and Band on `op.` were one
  app to it. Without one, the start address is the identity, and that differs. A Band installed in Chrome or Edge before this stays as
  it is, and is installed anew to become an app of its own.
- **Booth is called Booth** under its icon, not ordo, so that the three can be told apart. Each has an icon of its own too: a
  screen, slides, and for Band a note on yellow (`apps/band/public/icon.svg`, which its PNGs are drawn from).
- **A link to one deck, a drop-off link and the pairing page have no manifest** (`decks/main.tsx` removes it). On a Home Screen they would
  otherwise open the start of Decks, which asks for a sign-in.

## 3. How it is installed

`installWay()` says which of these it is, and the button is there only when one is:

1. **The browser asks** (Chrome, Edge, Samsung Internet). It offers this once, soon after the page has loaded (`beforeinstallprompt`), so each
   entry calls `watchInstall()` first thing. The click opens the browser's own question, with no window of ours before it.
2. **It is done by hand** (iPhone and iPad, Safari 17 and later on a Mac, Firefox on Android).
   [`@khmyznikov/pwa-install`](https://github.com/khmyznikov/pwa-install) (MIT) shows the steps with pictures for the browser and version.

The library and `lit`, which it needs, are a chunk of their own, loaded at the click: none of it is in the first load. It is shown in a `<dialog>` of the browser, which
lies above ordo's own dialogs; Escape and Back close only it, and no key pressed in it reaches Booth's live keys.

Nothing opens by itself. A volunteer before a service needs no window about icons.

## 4. Where the button is

- **Booth**: Settings > General, the account window, "Run without the hub" beside Storage while the browser may clear it, and More on a phone.
  Not on a device used as a booth in Safari: an installed app cannot put the audience window on another screen.
- **Decks**: the account menu or the account window.
- **Band**: on an iPad in the note that the copy can be deleted, and in "Am I ready" and More on every device. A guest has
  it not in More: their code is for one evening.

## 5. Not known yet

- Whether Chrome offers Band at `/band/` while Booth, whose scope is the whole host, is installed. If it does not, there is no button, and the
  browser's own menu is the way.
- How the pictures of the library look on each version of iPadOS.
