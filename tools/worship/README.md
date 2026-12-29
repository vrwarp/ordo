# The worship team's journeys

`docs/prd/15` has 36 journeys with 317 steps and failures. Two files keep what was decided about each. Which test does it is read from the tests.

| File             | What it is                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `check.txt`      | Which requirement of `docs/prd/16` delivers a step or a failure. Judged by hand                            |
| `untested.txt`   | The few that no browser test does, and why                                                                 |
| `journeys.ts`    | Reads prd/15 and the tests, and puts them together. `journeys.test.ts` fails when one of them falls behind |
| `write-check.ts` | Writes `docs/prd/17-journey-check.md`                                                                      |
| `walkthrough/`   | A page with a picture of each, taken by the test that does it                                              |

`e2e/worship.spec.ts` runs on the demo. `e2e/worship-*.spec.ts` run on a hub, with several people at once.

A step of a test begins with the numbers it is about, and takes a picture:

```ts
await step('W14.f W32.2', 'Grace leads without a hub', async () => {
  …
  await shot(leah, 'W14.f');
});
```

After adding or moving one, run

```bash
node tools/worship/write-check.ts && npx prettier --write docs/prd/17-journey-check.md
```

The walkthrough is a folder of static files. It needs the built apps and the demo (`pnpm build && pnpm build:pages`):

```bash
ORDO_SHOTS=/tmp/shots pnpm exec playwright test e2e/worship --project=chromium && node tools/worship/walkthrough/build.ts /tmp/shots /tmp/walkthrough
```
