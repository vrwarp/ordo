/**
 * The operator's entry (design/28 §3.1 "Code split", §7): what src/main.tsx imports statically, followed
 * through every static import (`import ... from`, `import '...'`, `export ... from`; not `import type`, an
 * all-type import list or `import()`), never reaches the canvas editor or what only it reaches, Konva, the live
 * view, the settings and Setup pages, the output and control-surface services, @ordo/surfaces, the renderer's
 * barrel or its preset geometry. The bundle report checks the same on the build (tools/bundle-report.mjs
 * compact violations); this test fails before a build, naming the import chain.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { INITIAL_FORBIDDEN } from '../src/pageSets.ts';
import { APP, REPO, reach, staticSpecifiers } from './importGraph.ts';

const OP = 'apps/operator/src/';
/** What the entry must never reach (design/28 §3.1, §7). */
const FORBIDDEN: { why: string; test: (m: string) => boolean }[] = [
  { why: 'the canvas editor', test: (m) => m === `${OP}views/editor/EditorView.tsx` },
  {
    why: 'what only the editor reaches',
    test: (m) =>
      [
        'views/editor/SlideCanvas.tsx',
        'views/editor/FloatingContextBar.tsx',
        'views/editor/UnifiedTypography.tsx',
        'views/editor/ObjectPanel.tsx',
        'components/ColorPicker.tsx',
      ].some((p) => m === OP + p),
  },
  { why: 'Konva', test: (m) => m === 'pkg:konva' || m === 'pkg:react-konva' },
  { why: 'the live view', test: (m) => m.startsWith(`${OP}views/live/`) },
  { why: 'the settings pages', test: (m) => m.startsWith(`${OP}views/settings/`) },
  { why: 'Setup', test: (m) => m.startsWith(`${OP}views/setup/`) },
  {
    why: 'the operate services',
    test: (m) =>
      ['outputs', 'surfaces', 'programView', 'cacheCheck', 'reacquire'].some(
        (s) => m === `${OP}services/${s}.ts`,
      ),
  },
  {
    why: "the compact views' strings (the compact chunk's)",
    test: (m) => m === `${OP}i18n/enCompact.ts` || m === `${OP}i18n/compactStrings.ts`,
  },
  { why: '@ordo/surfaces', test: (m) => m.startsWith('packages/surfaces/') },
  { why: "the renderer's barrel", test: (m) => m === 'packages/renderer/src/index.ts' },
  { why: "the renderer's preset geometry", test: (m) => m.startsWith('packages/renderer/src/geom/') },
  {
    why: 'the embedded-font decoder (C4: the font decode worker only)',
    test: (m) => m.startsWith('packages/importers/src/fonts/'),
  },
  {
    why: 'the library media tab (a page: pages.ts media)',
    test: (m) => m === `${OP}views/library/MediaTab.tsx`,
  },
  {
    why: 'the new song dialog (pages.ts newSong)',
    test: (m) => m === `${OP}views/library/NewSongDialog.tsx`,
  },
  { why: 'first-run hub setup (pages.ts hubSetup)', test: (m) => m === `${OP}views/auth/SetupView.tsx` },
  {
    why: 'uploads (mediaShared, reached from lazy chunks only)',
    test: (m) => m === `${OP}services/upload.ts` || m === `${OP}views/library/mediaShared.tsx`,
  },
  {
    why: 'the picture UI and the bake store and services (B2 Q99.a: built lazy from birth)',
    test: (m) =>
      [
        'state/bake.ts',
        'services/bake.ts',
        'services/bakeBoot.ts',
        'services/bakePlan.ts',
        'services/bakeGate.ts',
        'lib/pictureWords.ts',
        'views/editor/PictureCard.tsx',
        'components/PictureSlot.tsx',
      ].some((p) => m === OP + p),
  },
  {
    why: 'the pages of accounts (views/auth/chunks.ts, PresentationsTab.tsx: only where the hub has accounts)',
    test: (m) =>
      [
        'views/auth/SignIn.tsx',
        'views/auth/Arrivals.tsx',
        'views/account/AccountWindow.tsx',
        'views/library/boothActions.ts',
        'i18n/enAccounts.ts',
      ].some((p) => m === OP + p),
  },
  {
    why: 'the drafts of an earlier session (state/recoveryGate.ts: loaded when there are any)',
    test: (m) => m === `${OP}state/draftRecovery.ts`,
  },
  {
    why: 'the window of the demo (components/DemoHost.tsx)',
    test: (m) => m === `${OP}components/DemoBanner.tsx`,
  },
];

/** The statements of a module that do something when it is loaded (a line that starts at the margin, as Biome sets it). */
function topLevelEffects(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/`(?:\\.|[^`\\])*`/g, '``');
  return (
    code.match(
      /^(?:import\s*['"].*|(?:if|for|while|try|switch|do)\b.*|\(.*|(?:new|void|await|delete)\s.*|[A-Za-z_$][\w$]*\s*[(.=[].*)$/gm,
    ) ?? []
  );
}

/** The entry's violations, each with its import chain. */
export function violations(entry = join(APP, 'src/main.tsx')): string[] {
  const out: string[] = [];
  for (const [m, chain] of reach(entry))
    for (const f of FORBIDDEN) if (f.test(m)) out.push(`${f.why}: ${chain.join(' -> ')}`);
  return out;
}

describe('the operator entry', () => {
  it('reaches no editor, live, settings, Setup, output or control-surface code statically', () => {
    expect(violations()).toEqual([]);
  });

  it('forbids every module the bundle report keeps out of the built first load (pageSets.ts INITIAL_FORBIDDEN)', () => {
    // The report checks the build (a merged small chunk), this test the sources: the two lists must agree.
    // An entry is an app path (under src/) or a package path (`packages/...`), as `pageSets.ts` `sourceMatches` reads it.
    const missing = INITIAL_FORBIDDEN.filter(
      (e) => !FORBIDDEN.some((f) => f.test(e.startsWith('packages/') ? e : OP + e)),
    );
    expect(missing).toEqual([]);
  });

  it('takes from the packages what it uses: they have no side effects, as their package.json says', () => {
    // Else the build keeps every schema and table the packages' barrels name (design/24 "Bundle budget"). A module that
    // did something when it is loaded would be left out silently.
    for (const pkg of ['cache', 'client', 'domain', 'live-state', 'protocol']) {
      const dir = join(REPO, 'packages', pkg);
      expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).sideEffects, pkg).toBe(false);
      for (const f of readdirSync(join(dir, 'src'), { recursive: true, encoding: 'utf8' })) {
        // A worklet is never imported: it is a file of its own, loaded by its address, and registers itself there.
        if (!/\.tsx?$/.test(f) || /\.(test(-util)?|worklet)\.tsx?$/.test(f)) continue;
        expect(topLevelEffects(readFileSync(join(dir, 'src', f), 'utf8')), `${pkg}/src/${f}`).toEqual([]);
      }
    }
    expect(
      topLevelEffects("import './a.ts';\nregister(1);\nif (x) y();\nconst a = 1;\nx.y = 2;"),
    ).toHaveLength(4);
  });

  it('carries the names of the accounts API, not the schemas of its bodies', () => {
    for (const f of ['index.ts', 'api.ts', 'account-names.ts']) {
      const code = readFileSync(join(REPO, 'packages/protocol/src', f), 'utf8');
      expect(code, f).not.toMatch(/^import (?!type )[^;]*from '\.\/accounts\.ts'/m);
    }
  });

  it('still reaches what the first paint needs (the walk follows real imports)', () => {
    const r = reach(join(APP, 'src/main.tsx'));
    for (const m of [
      `${OP}App.tsx`,
      `${OP}pages.ts`,
      `${OP}views/library/LibraryView.tsx`,
      `${OP}views/auth/LoginView.tsx`,
      `${OP}lib/layout.ts`,
      'packages/renderer/src/text/fonts.ts',
      'pkg:react',
    ])
      expect(r.has(m), m).toBe(true);
  });

  it('sees through the import forms it must (a probe of the parser)', () => {
    expect(
      staticSpecifiers(`import a from './a.ts';
import { type B } from './b.ts';
import type { C } from './c.ts';
import { type D, e } from './d.ts';
export { f } from './f.ts';
export * from './g.ts';
export type { H } from './h.ts';
import './i.css';
const j = () => import('./j.ts');
// import k from './k.ts';
import {
  l,
  m,
} from './l.ts';`),
    ).toEqual(['./a.ts', './d.ts', './f.ts', './g.ts', './i.css', './l.ts']);
  });

  it('uses no React.lazy in App.tsx or pages.ts (the registry renders loaded pages synchronously)', () => {
    for (const f of ['src/App.tsx', 'src/pages.ts']) {
      const code = readFileSync(join(APP, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/\blazy\(/);
    }
  });

  it('ADR 0018 records the first-load split (B2 Q99.a, owner OQ2): no runtime switch, the revert is the off switch', () => {
    const adr = readFileSync(join(REPO, 'docs/adr/0018-b2-moving-pictures.md'), 'utf8').replace(/\s+/g, ' ');
    const at = adr.indexOf('## As built');
    expect(at, 'an As built section').toBeGreaterThanOrEqual(0);
    const built = adr.slice(at);
    for (const word of [
      'Q99.a',
      'OQ2',
      'MediaTab.tsx',
      'NewSongDialog.tsx',
      'SetupView.tsx',
      'entry.test.ts',
    ])
      expect(built, word).toContain(word);
    expect(built).toMatch(/the revert (of [^.]*)?is the off switch/i);
  });
});
