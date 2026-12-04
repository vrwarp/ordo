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

## Change 3: wire `?picture=off` (switches -> host -> link)

The link core has no picture path yet at this tip (grep of link-core.ts for capabilities/prerender is empty; C1
adds it). So this ticket lands the PLUMBING and the single gate; C1's picture code must read only the gate.
1. host.ts:38-50 `HostOptions`: add `picture?: PictureSwitch` (import from './picture-contract.ts').
2. main.ts:39-49: add `picture: switches.picture,` to the `new OutputHost({...})` literal.
3. host-protocol.ts:85-98 `MainToLink` init: add `picture?: 'off'` (absent = on). host.ts:305-316: add
   `...(this.opts.picture === 'off' ? { picture: 'off' as const } : {}),`. The spread matters: with pictures
   on, the init message is byte-for-byte what it was (the "off sends nothing new" rule turned around: ON adds
   no field either, so old tests that `toEqual` the init keep passing). It is sent on every generation
   (host.ts:305 runs per restart), so a restarted link worker keeps the switch.
4. link.worker.ts:68-77: pass `picture: m.picture === 'off' ? 'off' : 'on'` into `LinkCoreDeps`
   (link-core.ts:153-170: add `picture?: PictureSwitch`, default 'on').
5. link-core.ts, one function, the only place C1 may ask "pictures?":
```ts
/** Pictures of heavy slides are drawn only when the URL has not turned them off AND the hub said prerender on.
 *  Unknown capabilities (not fetched yet, fetch failed, legacy demo / LEGACY_CAPABILITIES) = off. */
export function picturesOn(sw: PictureSwitch, caps: { prerender?: { state?: string } } | undefined): boolean {
  return sw !== 'off' && caps?.prerender?.state === 'on';
}
```
LinkCore keeps `private caps?: HubCapabilities` (undefined until the hub answered; reset to undefined on a
reconnect to a different hub) and `private get pictures() { return picturesOn(this.deps.picture ?? 'on', this.caps); }`.
`packages/protocol/src/api.ts:341 LEGACY_CAPABILITIES.prerender.state` is 'off' (api.prerender.test.ts:45), so
the demo is off by the same rule, no special case (guidance 17 #3).
6. Off path sends nothing new. With `pictures === false` the link must not: post a probe / expectFlip to the
render worker, post a picture or fallback job to the asset worker, start the give-up timer
(PICTURE_FIRST_DRAW_MS) or the watchdog/heartbeat (HEARTBEAT_MS), GET any slide-picture URL, or add link-trace
records of the picture kinds. Put the check at the ENTRY of C1's "cue has a picture?" decision so everything
downstream is unreachable, not a check per message. The asset worker's init is unchanged (`drawing` does not
carry it: switches.test.ts already asserts `drawing` is `{}`).
7. A flip from on to off while running (capabilities change on reconnect): cancel what is in flight (asset
cancel + clear timers) once, then silent. Off to on: applies from the next arm, never re-draws the cue on air.

## Tests (red first)

T1 switches.test.ts, new `describe('?res bounds (guidance 11 Q1)')`:
- `r('3840x2160',1920,1080,1)` -> 3840x2160, no refusedRes; `r('320x180',..)`, `r('7680x4320',..)` taken (edges).
- `r('00x00')`, `r('319x180')`, `r('320x179')`, `r('7681x4320')`, `r('7680x4321')`, `r('99999x99999')`,
  `r('1920x')`, `r('1920X1080')`, `r('1920x1080 ')`, `r('-1920x1080')`, `r('1e3x1e3')` -> HD and `refusedRes` set.
- `r('1921x1081')` -> 1920x1080; `r('321x181')` -> 320x180 (even, down).
- `r(null)` and `r('')` -> no `refusedRes` key (`toEqual(HD)` in the existing tests must still pass: use the
  conditional spread, never `refusedRes: undefined`... toEqual ignores undefined, but keep it absent anyway).
- `r('1080x1920')` -> accepted as is (portrait allowed; documents the decision).
- property (fast-check if the package has it, else a 500-step loop over a seeded LCG): any string -> width in
  [320,7680], height in [180,4320], both even, finite integers.
  Mutations: delete the range check -> `00x00` case red; `w <= 7680` to `<` -> edge red; drop `- (w % 2)` ->
  1921 case red; clamp instead of refuse -> `99999x99999` expects HD, red.
  T2 switches.test.ts 'takes a pixel ratio below 1 (page zoom out) as 1': `r(null,1920,1080,0.8)` -> HD;
  `r(null,1920,1080,0.5)` -> HD; `r(null,1280,720,0.9)` -> 1280x720; `r(null,1920,1080,NaN)` -> HD;
  `r(null,1920,1080,-2)` -> HD. Mutation: restore `dpr > 0` -> first case gives 1536x864, red.
  Existing line `r(null,1280,720,0)` stays green.
  T3 link-core.test.ts (or picture-gate.test.ts) `picturesOn` table: ('on',{prerender:{state:'on'}}) true;
  ('off', same) false; ('on', undefined) false; ('on', {}) false; ('on', LEGACY_CAPABILITIES) false;
  ('on', {prerender:{state:'off'}}) false; ('on', HubCapabilities.parse({prerender:{state:'maybe'}})) false.
  Mutations: `&&` to `||`; `=== 'on'` to `!== 'off'` (unknown must be off) -> rows 3-4 red.
  T4 host wiring, host-protocol level (no DOM needed): extract the init literal into
  `linkInit(opts, gen, ...)` in host-protocol.ts or host.ts and test: picture 'on'/absent -> `'picture' in init`
  false and `Object.keys(init)` equals today's list (snapshot of key names); picture 'off' -> `init.picture === 'off'`.
  Mutation: remove the main.ts/host line -> red on the second; always sending `picture:'on'` -> red on the first.
  T5 link-core.test.ts 'picture off: the message stream is main's' (the pre-flip test guidance 4 asked for; needs
  C1's picture path to exist to be able to go red): build two cores with the harness at link-core.test.ts:78-80
  (`posts: LinkToMain[]`), same recorded service with a heavy slide that has a picture; A = picture 'off' + caps
  on, B = picture 'on' + caps undefined, C = picture 'on' + LEGACY_CAPABILITIES. Drive GO/next/prev/clear with
  fake timers, advance 2 s. Assert for A, B, C: the posts to main, render port and asset port are `toEqual` to a
  baseline run D taken with the picture code path compiled out the cheap way (caps `{prerender:{state:'off'}}`),
  AND contain no message type from the picture set (list the `t` values from picture-contract.ts once, in a
  const shared with C1), no fetch of a slide-picture URL (fake `fetchNetwork` records hashes), and
  `vi.getTimerCount()` equal to D's. Then E = on + caps on: must DIFFER from D (a probe is posted): this is the
  guard that the test can fail. Mutation: make `picturesOn` return true -> A/B/C red; return false -> E red.
  T6 e2e (existing output spec, one case, cheap): open `/output/?test=1&picture=off&res=1280x720`, read
  `__ordo` view: canvas 1280x720, no console warning; open without `test=1`: warning text contains `?picture`.
  Add `?res=99999x99999`: canvas is the default and the `?res` warning is printed. Do not run in this ticket's
  author loop if e2e is frozen (guidance 15); unit T1-T5 are the gate.

## Order and dependencies

1. Change 1 + T1, Change 2 + T2 (switches.ts, switches.test.ts, main.ts warn): independent of C1, land first,
   one commit. No protocol or schema change -> no APP_VERSION digest change.
2. Change 3 steps 1-5 + T3, T4: plumbing and the gate; independent of C1's body; second commit.
3. Step 6-7 + T5: with or right after C1's link picture path; T5 is the precondition of the flip (guidance 4:
   "check it exists before the flip"). T5's E arm cannot be written before C1.
4. Docs: README.md:24-25 one sentence ("zooming the page out does not shrink the output"; `?res` range);
   switches.ts header l.17-19 unchanged except "wired: host init -> link gate".
   Risks: (a) the owner may prefer main's dpr<1 behaviour: Change 2 is one line either way, T2 pins it;
   (b) `?res` above 1920 with pictures: pictures are never decoded above 1920 (Q110.c), so 3840 upscales them x2;
   guidance 33 covers that, not this ticket; (c) the refuse-not-clamp choice differs from `unitTurnMs` (clamped
   to 5000): deliberate, a canvas size typo should not silently become 7680.
