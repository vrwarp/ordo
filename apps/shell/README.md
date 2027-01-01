# ordo shell (prototype)

A minimal Electron wrapper for the booth computer. It asks once for a hub, then loads the operator the hub serves.
The hub keeps serving the current client (and the version guard reloads a stale one), so the shell holds no app
code. Pages get no bridge into the shell: there is no preload script and no IPC, so there is nothing to keep in
step between a shell and a client.

What the shell does is main-process policy (`src/main.ts`, rules in `src/policy.ts`):

- **Full-screen outputs.** The operator already opens each output with
  `window.open(url, name, 'popup,fullscreen,left=…,top=…,width=…,height=…')`. The shell opens that as a
  frameless full-screen window on the display the rectangle names, keeps the opener (ADR 0003) and grants
  full screen without a gesture, so the output's own `requestFullscreen()` succeeds and no "Enter full screen"
  prompt shows. On a computer with one display that window lies over Booth, so it keeps a frame: Escape leaves full
  screen and a small window with a title bar is left, to move or close. (Booth asks first and offers small windows.)
- **Permissions without prompts or Chrome policies** (design/22 step 4 and 6), for the hub's origins only:
  Window Management, WebHID, MIDI, microphone (device labels), speaker selection, wake lock, pop-ups, autoplay
  with sound, no background throttling.
- **A hub on plain HTTP** is treated as a secure context, and an optional **hub IP address** makes the hub's
  names resolve inside the shell, in place of the hosts file.
- **Nothing else loads.** Navigation and `window.open` to anything but the hub go to the system browser.
- Outputs outlive the operator window, and a renderer that crashes is reloaded.
- **A page that asks before it is left** (Booth while a service is live, or with work unsaved) gets a question, as in
  Chrome: "Leave this page?", with Stay first. Electron alone would keep the window open without a word, whether it
  was closed, reloaded or sent to another hub.

An output window in the shell is the same output page as in a browser, so it draws at the size the output
chooses (`apps/output/src/switches.ts` `outputResolution`): 1920x1080 whatever the display's pixel ratio
(owner decision Q105.a, release 0.13.0), so a 4K display, or a 1080 display at 200%, gets a 1080 canvas that the
window scales to the screen; a display with fewer device pixels gets the largest 16:9 inside it. `?res=3840x2160`
on an output's URL still asks for 4K. The shell itself changes nothing here.

## Run

```bash
pnpm build
pnpm --filter @ordo/shell start
```

The Electron binary (about 100 MB) is downloaded on the first `start`, not by `pnpm install`
(`ignoredBuiltDependencies` in `pnpm-workspace.yaml`), so CI and the Docker image do not fetch it.
"Change hub…" is in the menu (Alt shows it); Cancel on its page goes back to the hub in use.
`ORDO_SHELL_DATA` names another profile directory.

## Download

`.github/workflows/shell-build.yml` packages the shell for Windows x64 as a zipped folder
(`ordo-shell-<version>-win-x64.zip`): unzip it anywhere and run `ordo.exe`. There is no installer and no
auto-update, and the build is not signed, so Windows SmartScreen warns on the first start ("More info", "Run
anyway").

- **Latest build:** each merge to main that touches the shell, and a run by hand on main (Actions, "Shell
  build", Run workflow), replaces the zip of the pre-release `shell-latest`:
  `https://github.com/vrwarp/ordo/releases/download/shell-latest/ordo-shell-win-x64.zip`. Older builds are not
  kept.
- **Any run**, a pull request's included, leaves the zip as the run's artifact `ordo-shell-windows-x64` for 30
  days.

`pnpm --filter @ordo/shell dist` builds the same locally into `apps/shell/release/` for the platform it runs on
(`--win` or `--linux` to name one). `ORDO_SHELL_APP=<path to the packaged executable>` runs the end-to-end tests
against a packaged shell.

## Tests

- `apps/shell/test/policy.test.ts` (in `pnpm test`): which URLs are the hub's, the Chromium switches a hub
  needs, the window feature string, the connect form.
- `e2e/electron/shell.spec.ts` (Playwright project `electron-shell`, design/23 "Projects"): the built shell
  against a real hub on plain HTTP whose names resolve only inside the shell. It covers the connect form, PIN
  sign-in, Launch (full screen without a click, opener kept, a process per role), the output's 1080 size on
  its display and on an emulated 4K display at 100% and 200%, an operator reload, the
  operator window closing (and the question before it during a service), a crashed output, foreign pages, WebHID
  without a chooser and "Change hub…".

```bash
pnpm build
pnpm --filter @ordo/shell electron:install
xvfb-run -a pnpm e2e --project=electron-shell
```

`xvfb-run -a` is only for a Linux machine without a display. Without the Electron binary or a display the tests
skip; CI's job "End-to-end, Electron shell" has both.

## Not verified yet

- **Two displays.** The end-to-end test checks placement only with two real displays; Xvfb and CI have one.
- **Windows and mixed DPI.** Everything so far ran on Linux. On Windows the rectangle from `getScreenDetails`
  has to land on the right display when displays have different scale factors.
- **A real Stream Deck.** `requestDevice()` settles without Chrome's chooser (the shell hands over the first
  matching device), but no HID device was attached in the test.

## Not built yet

Signing, an installer, auto-update and an icon of its own. The shell pins its own Chromium, so it needs a release now and
then for engine fixes even though the client comes from the hub.
