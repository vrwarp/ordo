import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs tool without types
import * as tool from './ci-select.mjs';

/** tools/ci-select.mjs: which browser tests a CI run needs (design/23 "CI"). */
type Selection = {
  full: boolean;
  core: boolean;
  arms: boolean;
  areas: string[];
  desktop: string[];
  phone: string[];
  tablet: boolean;
};
const { CORE, CORE_PHONE, areaOf } = tool as {
  CORE: string[];
  CORE_PHONE: string[];
  areaOf: (spec: string) => string;
};
const select = tool.select as (files: string[] | null) => Selection;
const outputs = tool.outputs as (s: Selection) => Record<string, string>;
const specs = tool.allSpecs() as string[];
const text = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');

describe('ci-select', () => {
  it('names only specs that exist in the core set', () => {
    expect([...CORE, ...CORE_PHONE].filter((s) => !specs.includes(s))).toEqual([]);
  });

  it('a full run leaves no spec out: each is in the core set, an area list or a job of its own', () => {
    const all = select(null);
    const own = specs.filter((s) => ['ipad', 'shell', 'arms'].includes(areaOf(s)));
    expect([...CORE, ...CORE_PHONE, ...all.desktop, ...all.phone, ...own].sort()).toEqual(specs);
    expect(all).toMatchObject({ full: true, core: true, arms: true, tablet: true });
    expect(outputs(all)).toMatchObject({
      area_shards: '[1,2,3,4]',
      area_shard_count: '4',
      vm: 'true',
      pages: 'true',
      phones: 'true',
    });
  });

  it('documents alone need no browser', () => {
    const s = select(['docs/design/23-testing.md', 'README.md', 'apps/shell/README.md']);
    expect(s).toMatchObject({ full: false, core: false, arms: false, desktop: [], phone: [], tablet: false });
    expect(outputs(s)).toMatchObject({ area: 'false', phones: 'false', area_shards: '[1]' });
  });

  it('shared code asks for the core set alone', () => {
    for (const f of ['apps/operator/src/App.tsx', 'packages/domain/src/schemas.ts', 'apps/hub/src/routes.ts'])
      expect(select([f]), f).toMatchObject({ full: false, core: true, arms: false, desktop: [], phone: [] });
  });

  it('the editor brings its specs and the tablet; the iPad specs are in the core job (pull request 132)', () => {
    const s = select(['apps/operator/src/views/editor/SlideCanvas.tsx']);
    expect(s).toMatchObject({ full: false, core: true, tablet: true, areas: ['editor'], phone: [] });
    expect(s.desktop).toContain('e2e/editor-table.spec.ts');
    expect(s.desktop.filter((x) => areaOf(x) !== 'editor')).toEqual([]);
    expect(outputs(s).vm).toBe('false');
  });

  it('a changed spec runs, whatever its area; one of the core set is not run twice', () => {
    expect(select(['e2e/pptx-chart.spec.ts']).desktop).toEqual(['e2e/pptx-chart.spec.ts']);
    expect(select(['e2e/show.spec.ts'])).toMatchObject({ core: true, desktop: [] });
    expect(select(['e2e/ipad/touch.spec.ts'])).toMatchObject({ core: true, desktop: [], tablet: true });
    // a deleted spec is no longer in e2e/, so it is not handed to Playwright
    expect(select(['e2e/gone.spec.ts'])).toMatchObject({ core: true, desktop: [] });
  });

  it('the test setup itself, and a file no rule knows, ask for everything', () => {
    for (const f of [
      '.github/workflows/ci.yml',
      'playwright.config.ts',
      'tools/ci-select.mjs',
      'apps/new/main.ts',
    ])
      expect(select([f]).full, f).toBe(true);
  });

  it("the picture arms run for the files of nightly.yml's paths, and for no shared file", () => {
    const yml = text('.github/workflows/nightly.yml');
    const paths = [...yml.slice(0, yml.indexOf('\npermissions:')).matchAll(/^ {6}- "([^"]+)"$/gm)].map(
      (m) => m[1]!,
    );
    expect(paths.length).toBeGreaterThan(20);
    for (const p of paths) expect(select([p.replaceAll('*', 'x')]).arms, p).toBe(true);
    for (const f of ['apps/hub/src/hub.ts', 'pnpm-lock.yaml', 'apps/output/src/main.ts', 'e2e/helpers.ts'])
      expect(select([f]).arms, f).toBe(false);
  });

  it('every output is handed on by ci.yml', () => {
    const yml = text('.github/workflows/ci.yml');
    const passed = [...yml.matchAll(/^ {6}(\w+): \$\{\{ steps\.select\.outputs\.(\w+) \}\}$/gm)];
    for (const [, name, from] of passed) expect(name).toBe(from);
    expect(passed.map((m) => m[1]).sort()).toEqual(Object.keys(outputs(select(null))).sort());
  });

  it('a merge to main runs everything and no later merge cancels it', () => {
    const yml = text('.github/workflows/ci.yml');
    expect(yml).toContain("github.event_name == 'push' && github.sha || github.ref");
    expect(yml).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  });
});
