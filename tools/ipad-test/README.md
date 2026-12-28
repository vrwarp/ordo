# iPad test

A page to open on the band's own iPads. It tries what the charts of [prd/15](../../docs/prd/15-worship-team.md) rely on and only a real iPad
can answer: pedals, a screen that stays on, sleep, no network, several iPads that follow one device, a long PDF, reading distance, and the
Home Screen. No server, no church data: results stay on the iPad until someone sends them.

- `pnpm --filter @ordo/ipad-test dev` to work on it; iPads need https, so they open the published one.
- `pnpm build:pages` puts it into the demo site as `/ipad-test/`.
- Checked in Chromium by `e2e/pages-demo-ipad-test.spec.ts`.
- `pdfjs-dist` (Apache-2.0) is used here only. Whether ordo's own app takes it is for the design of the charts.
