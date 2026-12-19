import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { TAG_3840 } from './wide.ts';

/**
 * O61: the tests tagged TAG_3840, read from Playwright's own list of the chromium project (every spec, the picture
 * arms included). The gate runs a selection that lists one of them without CHROMIUM_KEEP_GL_SWITCHES=1; `roleWindow`
 * refuses a 3840 window to a test without the tag, so a new 3840 test cannot run untagged. live-frame.spec.ts is one
 * serial group around its 3840 tests (A) and (D), so the whole group is tagged and always runs together.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TAG = TAG_3840.slice(1);

type Listed = { file: string; title: string; tags: string[] };

function listed(): Listed[] {
  const out = execFileSync('npx', ['playwright', 'test', '--list', '--reporter=json', '--project=chromium'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ORDO_E2E_NO_PICTURE_ARMS: '', PLAYWRIGHT_JSON_OUTPUT_FILE: '' },
    maxBuffer: 64 * 1024 * 1024,
  });
  const rows: Listed[] = [];
  // Each top-level suite is one spec file; its arms are defined in a helper (prerender-arms.ts), so a spec's own
  // `file` names the helper: the row names the spec that registers it.
  const walk = (s: { specs?: { title: string; tags?: string[] }[]; suites?: unknown[] }, file: string) => {
    for (const x of s.specs ?? []) rows.push({ file, title: x.title, tags: x.tags ?? [] });
    for (const c of s.suites ?? []) walk(c as typeof s, file);
  };
  for (const s of (JSON.parse(out.slice(out.indexOf('{'))) as { suites: { file: string }[] }).suites)
    walk(s as never, s.file);
  return rows;
}

const ARMS_3840 = [
  'arm Q2: an edited slide across a 1920 and a 3840 window on one hub shows its new picture on both, never the old',
  'arm L 3840: rapid GOs: none lost, the residue against ?picture=off bounded',
  'arm J 3840: random-order GOs: none lost, never stale, live jobs first',
  'arm K 3840: revisits and jumps: none lost, a first visit never serves a revisit',
  'arm Q: a 3840 window shows the 1920 picture upscaled to the whole canvas',
  'arm N 3840: 222 GOs: no ring wrapped, none lost, memory bounded',
  'arm E4k: GO timing with pictures against ?picture=off, interleaved windows (printed, not judged)',
];

describe('O61: the tests that open a 3840 window carry @w3840, and no other test does', () => {
  let rows: Listed[] = [];
  beforeAll(() => {
    rows = listed();
  }, 120_000);

  it('the tagged tests, file by file', () => {
    const tagged = rows.filter((r) => r.tags.includes(TAG)).map((r) => `${r.file} :: ${r.title}`);
    const want = [
      'effect-units.spec.ts :: shadows past the effect budget and the soft edge are drawn on the Audience screens',
      'effect-units.spec.ts :: hostile lone line art is drawn on the Audience screens, as the harness draws it',
      'live-by-ref.spec.ts :: the service by reference: small records per GO, a restart that sends it by name, a storm beside GOs, a take-over beside a GO, on two Audience windows and the Stage',
      'live-frame.spec.ts :: (A) a crowded slide is drawn whole on both Audience screens',
      'live-frame.spec.ts :: (B) a jump to it shows its direct part at once and the frame fades in once made',
      'live-frame.spec.ts :: (C) ?frame=off and ?effects=base give the cut drawing back',
      'live-frame.spec.ts :: (D) shadows past one frame of units are all drawn',
      'live-frame.spec.ts :: (E) an ordinary slide is drawn as it always was, with the frame on or off, and makes no frame',
      'pptx-lineart.spec.ts :: line art past the slide budget is drawn whole on the Audience screens, as the harness draws it',
      'pptx-native.spec.ts :: an imported PowerPoint deck draws like the harness, shows its text everywhere and skips its hidden slide',
      'prerender-moving.spec.ts :: a composite at 3840 prepares its picture away from the asset worker',
      'prerender-moving.spec.ts :: a composite at 3840 with ?prepare=in prepares its picture on the asset worker, as 0.14.0',
      'prerender-moving.spec.ts :: on: a 3840 composite of heavy bent live text is pictured in turns and lets them go',
      'prerender-moving.spec.ts :: off (?bent=direct): a 3840 composite of heavy bent live text draws it directly, as 0.14.0',
      ...ARMS_3840.map((t) => `prerender.spec.ts :: ${t}`),
      ...ARMS_3840.map((t) => `prerender-lo.spec.ts :: ${t}`),
    ];
    expect([...tagged].sort()).toEqual([...want].sort());
  });

  it('the 1080 arms of the same names are not tagged', () => {
    for (const t of ['arm L: ', 'arm J: ', 'arm K: ', 'arm N: ', 'arm E: ', 'arm I: ', 'S7c'])
      for (const r of rows.filter((x) => x.title.startsWith(t)))
        expect(r.tags, `${r.file} :: ${r.title}`).not.toContain(TAG);
  });
});
