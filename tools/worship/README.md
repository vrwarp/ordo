# The worship team's journeys

`docs/prd/15` has 36 journeys with 317 steps and failures. These files keep what was decided about each, and make three things from it.

| File             | What it is                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `check.txt`      | Which requirement of `docs/prd/16` delivers a step or a failure. Judged by hand                |
| `tests.txt`      | Which end-to-end test holds it today, and what of it is still to come                          |
| `journeys.ts`    | Reads prd/15 and puts the two together. `journeys.test.ts` fails when one of them falls behind |
| `write-check.ts` | Writes `docs/prd/17-journey-check.md`                                                          |
| `walkthrough/`   | One picture for each: ordo's demo where it does the thing, a drawing where it does not yet     |

`e2e/worship.spec.ts` runs what is there on the demo, and lists the rest as tests that wait.

When you build a step: write its test in `e2e/worship.spec.ts`, change its line in `tests.txt`, give it a `shot(...)` in `walkthrough/frames.js`, and run

```bash
node tools/worship/write-check.ts && npx prettier --write docs/prd/17-journey-check.md
```

The walkthrough is a folder of static files. It needs the demo (`pnpm build && pnpm build:pages`):

```bash
ORDO_SHOTS=/tmp/shots pnpm exec playwright test e2e/worship.spec.ts --project=chromium && node tools/worship/walkthrough/build.ts /tmp/shots /tmp/walkthrough
```
