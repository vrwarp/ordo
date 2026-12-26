import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import * as args from './chromiumargs.ts';

/**
 * Q202: the picture-arm specs start Chromium without the SwiftShader GL switch. With `--use-angle=swiftshader` every
 * Canvas 2D draw goes to SwiftShader's GPU process, which saturates a 2-CPU runner (CI's nightly: arm N's GPU process
 * past its memory ceiling, arm J 3840 stalled in `newPage`). The arms' windows are all `renderer=2d`, so the arms drop
 * exactly what the sandbox's headless-shell wrapper drops (`--use-gl=swiftshader*`, `--use-angle=swiftshader*`,
 * `--use-gl=angle`, the ADR 0017 O41/O72 runs); the Vulkan and WebGPU switches stay, and CHROMIUM_KEEP_GL_SWITCHES=1
 * keeps the config's whole list.
 */
const E2E = fileURLToPath(new URL('.', import.meta.url));
const src = (f: string) => readFileSync(`${E2E}${f}`, 'utf8');
const DROPPED = /^--?(use-gl=swiftshader|use-angle=swiftshader|use-gl=angle$)/;
const keep = process.env.CHROMIUM_KEEP_GL_SWITCHES;

describe('Q202: the picture arms launch without the SwiftShader GL switch', () => {
  afterEach(() => {
    if (keep === undefined) delete process.env.CHROMIUM_KEEP_GL_SWITCHES;
    else process.env.CHROMIUM_KEEP_GL_SWITCHES = keep;
  });

  it('NO_GL_SWITCH_ARGS is CHROMIUM_ARGS less the wrapper-dropped switches, and only those', () => {
    const no = (args as Record<string, unknown>).NO_GL_SWITCH_ARGS as string[] | undefined;
    expect(no, 'chromiumargs.ts exports NO_GL_SWITCH_ARGS').toBeDefined();
    expect(no?.filter((a) => /^--?use-(gl|angle)=/.test(a))).toEqual([]);
    expect(no).toEqual(args.CHROMIUM_ARGS.filter((a) => !DROPPED.test(a)));
    // The config's list does carry the switch (else the test proves nothing), and the rest stays.
    expect(args.CHROMIUM_ARGS).toContain('--use-angle=swiftshader');
    for (const a of ['--enable-unsafe-webgpu', '--use-vulkan=swiftshader', '--enable-features=Vulkan'])
      expect(no).toContain(a);
    expect(no).not.toContain('--disable-gpu');
  });

  it('armLaunchArgs() is NO_GL_SWITCH_ARGS, or CHROMIUM_ARGS under CHROMIUM_KEEP_GL_SWITCHES=1', () => {
    const fn = (args as Record<string, unknown>).armLaunchArgs as (() => string[]) | undefined;
    expect(fn, 'chromiumargs.ts exports armLaunchArgs').toBeTypeOf('function');
    delete process.env.CHROMIUM_KEEP_GL_SWITCHES;
    expect(fn?.()).toEqual((args as Record<string, unknown>).NO_GL_SWITCH_ARGS);
    process.env.CHROMIUM_KEEP_GL_SWITCHES = '0';
    expect(fn?.()).toEqual((args as Record<string, unknown>).NO_GL_SWITCH_ARGS);
    process.env.CHROMIUM_KEEP_GL_SWITCHES = '1';
    expect(fn?.()).toEqual(args.CHROMIUM_ARGS);
  });

  it('armIgnoredArgs() keeps shared memory in RAM where there is room, and never in a small container', () => {
    const { armIgnoredArgs } = args;
    expect(armIgnoredArgs(2 ** 30, false)).toEqual(['--disable-dev-shm-usage']);
    expect(armIgnoredArgs(64 * 2 ** 20, false)).toEqual([]);
    expect(armIgnoredArgs(2 ** 33, true)).toEqual([]);
  });
  it('prerender-arms.ts exports one ARMS_USE with launchOptions.args = armLaunchArgs(), and both arm specs use it', () => {
    const arms = src('prerender-arms.ts');
    expect(arms).toMatch(
      /export const ARMS_USE = \{[^}]*launchOptions: \{ args: armLaunchArgs\(\), ignoreDefaultArgs: armIgnoredArgs\(\) \}/,
    );
    for (const spec of ['prerender.spec.ts', 'prerender-lo.spec.ts']) {
      const s = src(spec);
      expect(s, spec).toMatch(/^test\.use\(ARMS_USE\);$/m);
      // No other test.use in the file that could replace the launch list.
      expect(s.match(/test\.use\(/g), spec).toHaveLength(1);
    }
  });

  it('editor-iw.spec.ts launches with armLaunchArgs() and opens no WebGL or WebGPU window', () => {
    // Its timing test queues more slider and hover frames than SwiftShader draws on two CPUs: the GPU process kept
    // growing after the page had closed, and CI's runner was lost at this file five times (2026-12-26).
    const s = src('editor-iw.spec.ts');
    expect(s).toMatch(/^test\.use\(\{ launchOptions: \{ args: armLaunchArgs\(\) \} \}\);$/m);
    expect(s.match(/test\.use\(/g)).toHaveLength(1);
    expect(s).not.toMatch(/renderer=webgpu|webgpuLaunch/);
  });

  it('no arm window in prerender-arms.ts asks for another renderer than Canvas 2D', () => {
    const arms = src('prerender-arms.ts');
    expect(arms).not.toMatch(/renderer=webgpu/);
    expect(arms.match(/renderer=(?!2d\b)/g) ?? []).toEqual([]);
    expect(arms).toMatch(/renderer=2d/);
  });
});

describe('a WebGPU spec launches with the GL switches kept (deepen2-FLK)', () => {
  it('webgpuLaunch() is the config list, the wrapper told to keep its GL switches, the rest of the environment kept', () => {
    const l = args.webgpuLaunch();
    expect(l.args).toEqual(args.CHROMIUM_ARGS);
    expect(l.args).toContain('--use-angle=swiftshader');
    expect(l.env.CHROMIUM_KEEP_GL_SWITCHES).toBe('1');
    expect(l.env.PATH).toBe(process.env.PATH);
  });

  it.each([
    'pptx-text.spec.ts',
    'effect-units.spec.ts',
    // d/svc item 1 (0.16.0 RB): the five specs whose WebGPU windows lost their device without the GL switches.
    'pptx-lineart.spec.ts',
    'pptx-native.spec.ts',
    'pptx-media.spec.ts',
    'live-frame.spec.ts',
    'slide-media.spec.ts',
  ])('%s, whose Audience asserts WebGPU, launches with it', (file) => {
    const s = src(file);
    expect(s).toMatch(/^test\.use\(\{ launchOptions: webgpuLaunch\(\) \}\);$/m);
    expect(s.match(/test\.use\(/g)).toHaveLength(1);
  });
});
