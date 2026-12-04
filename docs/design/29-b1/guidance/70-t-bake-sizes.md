# 70. TICKET: the operator sends 1920 and 640 only; a key is ready with its 1920

Read on origin/claude/gallant-cray-w126y8. Builds on guidance 33 (B1-1, B1-2, B1-5) and 10 item 9. Operator only,
plus one optional renderer step (S5). No hub change, no key or PRERENDER_VERSION change, no golden change.

## 1. Changes (file:line at the branch tip)

### S1. apps/operator/src/services/bakeConsts.ts:45-48

```ts
/** The sizes the renderer's bake makes, in its order: the renderer's `BAKE_UPLOAD_ORDER` (a test holds them equal). */
export const BAKE_UPLOAD_ORDER: readonly number[] = [1920, 3840, 640]; // unchanged: pinned to the renderer
/** The sizes this release uploads, in order: the picture a screen draws, then the preview. The 3840 picture is
 *  made (the 1920 copy comes from it) and not sent: no screen reads it yet. */
export const BAKE_SEND_SIZES: readonly number[] = [1920, 640];
/** A key that has these is ready: the one size a screen draws. */
export const BAKE_READY_SIZES: readonly number[] = [1920];
```
Keep `BAKE_UPLOAD_ORDER` (bakeService.test.ts:1190 pins it to the renderer's text; the worker still returns three).

### S2. apps/operator/src/services/bakePlan.ts

- :22-26 import `BAKE_SEND_SIZES`; drop `BAKE_UPLOAD_ORDER` from the import if nothing else in the file uses it.
- :148 and :152 (`unknown`, `pending`): `missingSizes: [...BAKE_SEND_SIZES]`.
- :163 unchanged in text (`BAKE_READY_SIZES.every`), now true with 1920 alone.
- :178 `missingSizes: BAKE_SEND_SIZES.filter((s) => !have.has(s))`.
- :140-141 comment: "A key is ready with its 1920 picture (the one a screen draws); its 640 preview is not made
  again for being absent (D8), and the 3840 picture is not sent in this release."

### S3. apps/operator/src/services/bake.ts

- :56 import `BAKE_SEND_SIZES`; :1164 `for (const size of BAKE_SEND_SIZES) {`.
- The `missingSizes.includes(size)` filter at :1165 stays (a second guard: a stale item carrying 3840 sends nothing
  for it).
- `bytes` in the "picture made" log and `madeFacts` now counts sent bytes only (1920 + 640): intended.

### S4. Order inside one slide

1920 first, 640 second: Go live between the two leaves the key ready (S1) and the preview absent, which D8 already
accepts. Do not reorder.

### S5. (renderer, optional in B1, first in the later list otherwise) packages/renderer/src/bake.ts:901-904

```ts
const checked = await verifyPicture(big, source, { opaque: made.opaque });
if (!checked.ok) return fail('verify', checked.detail);
const checkedMid = await verifyPicture(mid, half.canvas, { opaque: made.opaque });   // the picture screens show
ms.verify = Math.round(now() - t8);
if (!checkedMid.ok) return fail('verify', `1920: ${checkedMid.detail}`);
```
