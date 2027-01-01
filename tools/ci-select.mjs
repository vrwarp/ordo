#!/usr/bin/env node
// Which browser tests a CI run needs (.github/workflows/ci.yml, job "plan"; design/23 "CI"):
//
//   node tools/ci-select.mjs --full             every test: a merge to main, the nightly run, a run by hand
//   node tools/ci-select.mjs --files <list.txt>  a pull request: the core set, and the areas its changed files touch
//
// Prints one `key=value` line per output, for $GITHUB_OUTPUT. The unit tests, lint, types and builds are not chosen
// here: they always run. A test nothing here chooses for a pull request runs on main after the merge.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The core set: what would hurt most if it broke on a Sunday, about 11 minutes. It runs for every change of code, the
 * iPad specs (all of e2e/ipad) first. When a run on main or the nightly one catches what this set let through, the
 * owner decides whether that spec joins it.
 */
export const CORE = [
  'e2e/live-safety.spec.ts',
  'e2e/live-frame.spec.ts',
  'e2e/operator.spec.ts',
  'e2e/outputs.spec.ts',
  'e2e/reload-live.spec.ts',
  'e2e/show.spec.ts',
  'e2e/venue-services.spec.ts',
  'e2e/accounts.spec.ts',
  'e2e/decks-saving.spec.ts',
  'e2e/playlist-loops.spec.ts',
  'e2e/split-full.spec.ts',
  'e2e/triggers.spec.ts',
];
export const CORE_PHONE = ['e2e/phone/shell.spec.ts', 'e2e/phone/live-boundary.spec.ts'];

/** Each spec's area, first match wins; `live` takes what no other area names. */
const AREAS = [
  ['ipad', /^e2e\/ipad\//],
  ['phone', /^e2e\/phone\//],
  ['shell', /^e2e\/electron\//],
  ['arms', /^e2e\/prerender(-lo)?\.spec/],
  ['editor', /^e2e\/(editor-|list-swipe|touch-holds)/],
  ['decks', /^e2e\/(decks|team-decks|show\.)/],
  ['accounts', /^e2e\/accounts/],
  ['demo', /^e2e\/(pages-demo|worship)/],
  // Booth without its hub (design/42)
  ['away', /^e2e\/(venue-|journeys|retreat-)/],
  ['import', /^e2e\/(pptx-|pro7-|svg-media|prerender-moving|bottom-third|sw2-seams)/],
  ['backgrounds', /^e2e\/(generated-backgrounds|bake)/],
  ['playlists', /^e2e\/(playlist-|loop-|countdown-|item-media|song-)/],
  ['live', /^e2e\//],
];
export const areaOf = (spec) => AREAS.find(([, re]) => re.test(spec))?.[0];

/** The picture chain: its arms (ci.yml "picture-arms") run for these. nightly.yml's `paths` name the same files. */
const PICTURES =
  /^(e2e\/(prerender|flipring|causalcheck|memsample|reportonly|ranktest|armhelpers|armh-classify)|tools\/arms-ran\.mjs|\.github\/workflows\/nightly\.yml|apps\/hub\/src\/prerender|packages\/domain\/src\/prerender|apps\/output\/src\/(link-(core|trace|init)|link\/|link\.worker|asset(\.worker|\/)|render\.worker|lanes|picture|watchdog|giveup-clock|host|fill-order|wire-plan|bitmap-count|opfs|switches)|packages\/renderer\/src\/(stacks|ring|picture|canvas2d|cue-flip|gpu|engine|compositor|bake)\b)/;

const TEST_ONLY = /(\.test\.tsx?$|\.test-util\.|\/test\/)/;

/**
 * What a changed file asks for, first match wins: '' nothing in a browser, 'core' the core set alone, 'full'
 * everything, or areas (the core set comes with them). Shared code asks for the core set alone, on purpose: it changes
 * in most pull requests, and main runs everything after the merge.
 */
const RULES = [
  [/^(docs|reference|deploy)\/|\.md$|^\.(git|docker)ignore$/, ''],
  [/^\.github\/workflows\/ci\.yml$|^playwright\.config\.ts$|^tools\/ci-select\.mjs$/, 'full'],
  [/^\.github\//, ''],
  [/^e2e\/.*\.spec\.ts$/, 'spec'],
  [/^e2e\/.*\.test\.ts$/, ''],
  [/^e2e\/(editorhelpers|ipad\/)/, 'editor'],
  [/^e2e\/phone\//, 'phone'],
  [/^e2e\/pptx/, 'import'],
  [/^e2e\/link/, 'live'],
  [/^e2e\/bake/, 'backgrounds'],
  [/^e2e\/venue\.ts$/, 'away'],
  [/^e2e\//, 'core'],
  [TEST_ONLY, ''],
  [/^tools\/ipad-test\//, 'demo'],
  [/^packages\/renderer\/golden\/|^(tools|third_party)\/|^biome\.json$|^vitest\.config\.ts$/, ''],
  [/^apps\/shell\//, ''],
  // the operator app
  [/^apps\/operator\/src\/views\/editor\/(Generated|Background)/, 'editor backgrounds'],
  [/^apps\/operator\/src\/(views\/(editor|countdown)\/|ipad\.css)/, 'editor'],
  [
    /^apps\/operator\/src\/(decks\/phone|views\/(compact|words))\/|^apps\/operator\/src\/compact\.css/,
    'phone',
  ],
  [/^apps\/operator\/src\/decks\//, 'decks'],
  [/^apps\/operator\/src\/views\/(account|auth|people|LockCover)/, 'accounts'],
  [/^apps\/operator\/src\/views\/(playlists|plans|checklist)\//, 'playlists'],
  [/^apps\/operator\/src\/views\/library\//, 'import'],
  [/^apps\/operator\/src\/views\/(live\/|OutputLamps)/, 'live'],
  [/^apps\/operator\/src\/(lib|services|workers)\/(pptx|import)/, 'import'],
  [/^apps\/operator\/src\/(lib|state|services)\/playlist/, 'playlists'],
  [/^apps\/operator\/src\/(lib|state|services|workers)\/(generated|bake|mixer|idea|finder)/, 'backgrounds'],
  [/^apps\/operator\/src\/(core\/keptDecks|services\/showPage)/, 'decks'],
  [
    /^apps\/operator\/src\/(core|views\/home)\/|^apps\/operator\/src\/(services|workers)\/(away|sendDocument)/,
    'away live',
  ],
  [/^apps\/operator\//, 'core'],
  // the output and stage apps, and what they are made of
  [/^(apps\/(output|stage)|packages\/(live-core|live-state|client|surfaces|audio|cache))\//, 'live'],
  // the hub
  [/^apps\/hub\/src\/(pptx|fonts|media)\/|^apps\/hub\/src\/(pro7|imports)/, 'import'],
  [/^apps\/hub\/src\/(auth|access|people|teams|google|signin|shar|routes-(accounts|shares))/, 'accounts'],
  [/^apps\/hub\//, 'core'],
  [/^packages\/(importers|pptx-scene|pptx-render)\//, 'import'],
  [/^packages\/local-hub\//, 'away demo'],
  [/^apps\/demo\//, 'demo'],
  [/^packages\/renderer\/src\/motion\//, 'backgrounds'],
  [/^packages\/renderer\//, 'live import'],
  [/^packages\/(domain|protocol)\//, 'core'],
  [/^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig[\w.]*\.json|Dockerfile)$/, 'core'],
];

/** Every spec of e2e/, as a path from the repository's root. */
export function allSpecs(root = fileURLToPath(new URL('..', import.meta.url))) {
  return readdirSync(`${root}/e2e`, { recursive: true })
    .map((f) => `e2e/${String(f).replaceAll('\\', '/')}`)
    .filter((f) => /^[\w./-]+\.spec\.ts$/.test(f))
    .sort();
}

/** What to run, given the changed files (null: everything). */
export function select(files, specs = allSpecs()) {
  const areas = new Set();
  const edited = new Set();
  let full = files === null;
  let core = full;
  let arms = full;
  for (const f of files ?? []) {
    if (PICTURES.test(f) && !TEST_ONLY.test(f)) arms = true;
    // a file no rule knows is a new part of the repository: run everything until it has one
    const wants = RULES.find(([re]) => re.test(f))?.[1] ?? 'full';
    if (wants === '') continue;
    core = true;
    if (wants === 'full') full = true;
    else if (wants === 'spec') edited.add(f);
    else if (wants !== 'core') for (const a of wants.split(' ')) areas.add(a);
  }
  const chosen = (s) => full || edited.has(s) || areas.has(areaOf(s));
  const desktop = specs.filter(
    (s) => !CORE.includes(s) && !['ipad', 'phone', 'shell', 'arms'].includes(areaOf(s)) && chosen(s),
  );
  const phone = specs.filter((s) => areaOf(s) === 'phone' && !CORE_PHONE.includes(s) && chosen(s));
  // the Android tablet project runs the iPad specs: with the editor's own, or when one of them changed
  const tablet = full || areas.has('editor') || [...edited].some((s) => areaOf(s) === 'ipad');
  return { full, core, arms: arms || full, areas: [...areas].sort(), desktop, phone, tablet };
}

/** The job outputs of a selection, all strings. */
export function outputs(sel) {
  // One runner has 90 minutes, set-up and retries included. Everything is about 135 minutes of tests (2027-01-01), and
  // Playwright splits by the number of tests, not by their time: of two shards the second took over 80 and was cut off.
  const n = sel.desktop.length;
  const shards = n > 80 ? [1, 2, 3, 4] : n > 20 ? [1, 2] : [1];
  return {
    full: String(sel.full),
    core: String(sel.core),
    arms: String(sel.arms),
    core_specs: CORE.join(' '),
    core_phone_specs: CORE_PHONE.join(' '),
    area: String(sel.desktop.length > 0),
    area_specs: sel.desktop.join(' '),
    area_shards: JSON.stringify(shards),
    area_shard_count: String(shards.length),
    // the demo's machine takes three minutes to build, so only for the spec that drives it
    vm: String(sel.desktop.includes('e2e/pages-demo-vm.spec.ts')),
    pages: String(sel.desktop.some((s) => areaOf(s) === 'demo')),
    phones: String(sel.phone.length > 0 || sel.tablet),
    phone_specs: sel.phone.join(' '),
    tablet: String(sel.tablet),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, list] = process.argv.slice(2);
  if (mode !== '--full' && !(mode === '--files' && list)) {
    console.error('usage: node tools/ci-select.mjs --full | --files <list.txt>');
    process.exit(2);
  }
  const files = mode === '--full' ? null : readFileSync(list, 'utf8').split('\n').filter(Boolean);
  for (const [k, v] of Object.entries(outputs(select(files)))) console.log(`${k}=${v}`);
}
