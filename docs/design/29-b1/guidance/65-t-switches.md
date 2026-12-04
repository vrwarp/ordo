# 65 - Ticket: output URL switches (`?res` bounds, page-zoom case, `?picture=off` wired)

Builds on guidance 11 Q1 (bound `?res`), 17 #3 (capability unknown = off, legacy demo) and #5 (page zoom), 4 A7
(`switches.picture` parsed, read by nobody). All line numbers at origin/claude/gallant-cray-w126y8.

## State found (verified by reading, nothing run)

- apps/output/src/switches.ts:83-84: `?res` regex `\d{2,5}x\d{2,5}`, returned unchecked. `00x00` -> 0x0 canvas,
  `99999x99999` -> 10 gigapixels, `1921x1081` stays odd although the comment (l.72-76) says "even sides".
- switches.ts:85-87: `sw = round(screen.width * dpr)`; with dpr 0.8 on a 1080 screen -> 1536x864 (guidance 17 #5).
  No test pins dpr < 1 (switches.test.ts has dpr 1, 1.5, 2 and 0 only).
- switches.ts:49-53 parses `picture`; main.ts:39-49 builds `OutputHost` WITHOUT it; `HostOptions` (host.ts:38-50)
  has no picture field; `MainToLink` init (host-protocol.ts:85-98) has none; link-core.ts has no reader. So
  `?picture=off` does nothing today.
- `outputResolution` returns no `refused`; main.ts:25 prints only `outputSwitches().refused`, and its text says
  "works only in test mode", wrong for a bad `?res`.

## Change 1: bound `?res` (switches.ts:78-95)

```ts
export const OUTPUT_MIN = { width: 320, height: 180 };
export const OUTPUT_MAX = { width: 7680, height: 4320 };
export type OutputResolution = { width: number; height: number; /** `?res` given but not taken */ refusedRes?: string };

export function outputResolution(res, screen, dpr): OutputResolution {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(res ?? '');
  if (m) {
    const w = Number(m[1]), h = Number(m[2]);
    if (w >= 320 && w <= 7680 && h >= 180 && h <= 4320) return { width: w - (w % 2), height: h - (h % 2) };
  }
  const refusedRes = res !== null && res !== '' ? { refusedRes: res.slice(0, 32) } : {};
  ... default computation unchanged ...
  return { width: ..., height: ..., ...refusedRes };
}
```

- Out of range or malformed -> the DEFAULT size (not clamped: a typo `?res=19200x1080` must not give a 7680-wide
  canvas), and named. Even rounding is DOWN (321x181 -> 320x180, still >= floor because floors are even).
- main.ts:28-32: destructure `refusedRes` and warn with its own text:
  `console.warn('[ordo] ?res=<v> is not a size from 320x180 to 7680x4320; using the default')`. Do not push it
  into `switches.refused` (that message says "test mode"). `res.slice(0,32)` keeps a pasted long string out of the log.
- Update the doc comment l.71-77: "(320..7680 by 180..4320, made even; anything else is refused and the default
  used)"; main.ts:14 says "(any `WxH`)": change to the range.
- Non-16:9 `?res` (e.g. 1080x1920) stays ACCEPTED: bounds only. The picture path must treat such a window as
  "picture does not cover -> draw live" (guidance 11 Q1 tail); that test belongs to the C1 cover check, not here.
  Note the bounds allow 320x4320; fine, bounded area <= 33 MP.

## Change 2: page zoom (switches.ts:85)

Proposal (pins "1080 whatever the pixel ratio", README.md:24-25): a pixel ratio below 1 is taken as 1.
```ts
const ratio = dpr >= 1 ? dpr : 1; // was: dpr > 0 ? dpr : 1
```
Reason: dpr < 1 on a real display only comes from page zoom-out (kept per origin, shared with the operator page
in the demo and a path-mode hub). The screen still has screen.width CSS px >= that many device px, so drawing
1920 on a 1080 panel zoomed to 80 % is right; 1536x864 resamples every 1920 picture. NaN also falls to 1
(`NaN >= 1` false). If the owner prefers main's behaviour, keep the code and pin 1536x864 instead; either way add
the case. Zoom IN (dpr 1.25 on 1080) already gives 1920 via the min. Not verified in a browser that Chromium zoom
leaves screen.width unchanged (guidance 17 said the same); the unit case is valid regardless.
