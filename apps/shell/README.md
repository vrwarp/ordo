# ordo shell (prototype)

A minimal Electron wrapper for the venue PC. It asks once for a hub, then loads the operator the hub serves.
The hub keeps serving the current client (and the version guard reloads a stale one), so the shell holds no app
code. Pages get no bridge into the shell: there is no preload script and no IPC, so there is nothing to keep in
step between a shell and a client.

What the shell does is main-process policy (`src/main.ts`, rules in `src/policy.ts`):

- **Fullscreen outputs.** The operator already opens each output with
  `window.open(url, name, 'popup,fullscreen,left=…,top=…,width=…,height=…')`. The shell opens that as a
  frameless fullscreen window on the display the rectangle names, keeps the opener (ADR 0003) and grants
  fullscreen without a gesture, so the output's own `requestFullscreen()` succeeds and no "Enter full screen"
  prompt shows.
- **Permissions without prompts or Chrome policies** (design/22 step 4 and 6), for the hub's origins only:
  Window Management, WebHID, MIDI, microphone (device labels), speaker selection, wake lock, pop-ups, autoplay
  with sound, no background throttling.
- **A hub on plain HTTP** is treated as a secure context, and an optional **hub IP address** makes the hub's
  names resolve inside the shell, in place of the hosts file.
- **Nothing else loads.** Navigation and `window.open` to anything but the hub go to the system browser.
- Outputs outlive the operator window, and a renderer that crashes is reloaded.

## Run

```bash
pnpm build
pnpm --filter @ordo/shell start
```

The Electron binary (about 100 MB) is downloaded on the first `start`, not by `pnpm install`
(`ignoredBuiltDependencies` in `pnpm-workspace.yaml`), so CI and the Docker image do not fetch it.
"Change hub…" is in the menu (Alt shows it). `ORDO_SHELL_DATA` names another profile directory.

## Smoke test

`pnpm --filter @ordo/shell smoke` starts a real hub on a domain that only resolves inside the shell, over plain
HTTP, and drives the shell with Playwright: the connect form, PIN login, Launch outputs, an operator reload and
the operator window closing (`smoke/smoke.ts`). Use `xvfb-run -a` in front on a machine without a display. It is
not part of CI.

## Not verified yet

- **Two displays.** The display check in the smoke test only runs with two real displays; Xvfb has one.
- **Windows and mixed DPI.** Everything so far ran on Linux. On Windows the rectangle from `getScreenDetails`
  has to land on the right display when displays have different scale factors.
- **A real Stream Deck.** `requestDevice()` settles without Chrome's chooser (the shell hands over the first
  matching device), but no HID device was attached in the test.

## Not built yet

Packaging, signing, auto-update and a CI job. The shell pins its own Chromium, so it needs a release now and
then for engine fixes even though the client comes from the hub.
