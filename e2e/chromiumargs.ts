import { statfsSync } from 'node:fs';

/**
 * The arguments the suite starts Chromium with (`playwright.config.ts`, every Chromium project). A spec that needs a
 * variation names the lists here and its own additions: `test.use({ launchOptions: { args } })` REPLACES the config's
 * list (Playwright does not merge them; the headless shell's own defaults, a few of which repeat these, are all that
 * stays).
 */

/** What asks Chromium for WebGPU and for WebGL through SwiftShader (no machine of the suite has a GPU). */
export const GPU_ARGS: string[] = [
  '--enable-unsafe-webgpu',
  '--use-angle=swiftshader',
  '--use-vulkan=swiftshader',
  '--enable-features=Vulkan',
];

/** Colour, text, timers and the permission prompts: what every window of the suite needs, GPU or not. */
export const COMMON_ARGS: string[] = [
  '--force-color-profile=srgb',
  // Text with the fonts' own advances. Playwright's headless shell defaults to full hinting, which rounds
  // every glyph advance to a whole pixel: the CI runner's outputs drew a verse line 0.25 % to 0.6 %
  // narrower than the fidelity harness's page (which draws unhinted, `unhintedFontconfig`), SSIM 0.971
  // (e2e/pptx-native.spec.ts cue 1), and narrower than Chrome draws it under fontconfig's default, slight
  // hinting, which keeps the advances. With the switch the outputs keep them on every machine.
  '--font-render-hinting=none',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--use-fake-ui-for-media-stream',
  '--disable-popup-blocking',
];

/** The config's list. */
export const CHROMIUM_ARGS: string[] = [...GPU_ARGS, ...COMMON_ARGS];

/**
 * For a spec whose windows are all `renderer=2d` (Canvas 2D, drawn on the CPU): no GPU switches and no GPU, so no GPU
 * process work at all. On two CPUs (a CI runner) the SwiftShader process of `CHROMIUM_ARGS` takes about 170 % of a CPU
 * for one idle 1920 x 1080 window, and `--disable-gpu` beside the GPU switches does not stop it.
 */
export const CPU_ONLY_ARGS: string[] = [...COMMON_ARGS, '--disable-gpu'];

/**
 * Q202 (ADR 0017 O41/O72): the switches the sandbox's headless-shell wrapper drops from a launch unless
 * CHROMIUM_KEEP_GL_SWITCHES=1, matched as it matches them: `--use-gl=swiftshader*`, `--use-angle=swiftshader*` and
 * `--use-gl=angle` (one dash or two). `--use-angle=swiftshader` moves every Canvas 2D draw, not just WebGL, into
 * SwiftShader's GPU process; on a 2-CPU runner that process saturates both CPUs and grows without bound.
 */
const WRAPPER_DROPPED = /^--?(?:use-gl=swiftshader|use-angle=swiftshader|use-gl=angle$)/;

/** The config's list less the wrapper-dropped GL switches; the Vulkan and WebGPU switches stay, and the GPU is not disabled. */
export const NO_GL_SWITCH_ARGS: string[] = CHROMIUM_ARGS.filter((a) => !WRAPPER_DROPPED.test(a));

/**
 * The picture arms' launch list (e2e/prerender-arms.ts `ARMS_USE`; every arm window is `renderer=2d`): CI starts
 * Playwright's plain headless shell, which has no wrapper, so the arms drop the switch themselves, the way the gate
 * ran them. CHROMIUM_KEEP_GL_SWITCHES=1 keeps the config's whole list, as it does for the wrapper.
 */
export function armLaunchArgs(): string[] {
  return process.env.CHROMIUM_KEEP_GL_SWITCHES === '1' ? CHROMIUM_ARGS : NO_GL_SWITCH_ARGS;
}

/**
 * The default switches of Playwright that the picture arms leave out. `--disable-dev-shm-usage` moves Chromium's shared
 * memory (the buffers a worker reads a picture through, bitmaps) from RAM to deleted files under /tmp. Closing one then
 * waits for the disk: on some CI runners the asset thread stood still for 200 to 400 ms in `close()` (kernel:
 * `submit_bio_wait`), which the arms measure as a stall of Ordo's. No browser at a venue starts with the switch. Kept
 * where /dev/shm has less than 1 GiB free (a container has 64 MB by default), where Chromium would crash, and with
 * CHROMIUM_NO_DEV_SHM=1.
 */
export function armIgnoredArgs(
  freeShm = shmFree(),
  keep = process.env.CHROMIUM_NO_DEV_SHM === '1',
): string[] {
  return !keep && freeShm >= 2 ** 30 ? ['--disable-dev-shm-usage'] : [];
}
function shmFree(): number {
  try {
    const s = statfsSync('/dev/shm');
    return s.bavail * s.bsize;
  } catch {
    return 0;
  }
}

/**
 * The launch for a spec whose windows must composite with WebGPU (`renderer=webgpu`) through SwiftShader: the config's
 * list with the GL switches kept (CHROMIUM_KEEP_GL_SWITCHES=1 for the sandbox's wrapper, which otherwise drops
 * `--use-angle=swiftshader`). Without them the GPU process cannot make a WebGPU canvas's swap buffer ("Could not find
 * SharedImageBackingFactory ... WebgpuSwapChainTexture"), every device that presents is lost, and after the third
 * loss in a minute the output keeps Canvas 2D (ADR 0013): measured 28 of 28 windows at 1920x1080 here, 0 of 6 with
 * the switches kept (deepen2-FLK). CI starts Playwright's plain headless shell, which keeps them already; the variable
 * changes nothing there.
 */
export function webgpuLaunch(): { args: string[]; env: Record<string, string | undefined> } {
  return { args: CHROMIUM_ARGS, env: { ...process.env, CHROMIUM_KEEP_GL_SWITCHES: '1' } };
}
