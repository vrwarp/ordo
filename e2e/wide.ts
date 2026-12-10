/**
 * O61 (owner, Q180): in the release gate's tiers 1-3, a run that opens a 3840 window runs without
 * CHROMIUM_KEEP_GL_SWITCHES=1 (SwiftShader at 3840 on two CPUs is the gate's own cost, as O41 found for the timing
 * tiers), and a run with only 1080 windows keeps it. Which run that is comes from the tests themselves: a test that
 * opens a 3840 window declares it with the Playwright tag TAG_3840, `roleWindow` (pptxlive.ts) refuses to open one
 * for a test without it, and the gate driver (docs/design/29-b1/gate/gate.mjs) lists a run's selection and reads the
 * tag. e2e/wide-tags.test.ts pins which tests carry it.
 */
export const TAG_3840 = '@w3840';

/** A window of `size` CSS px whose query is `extra`: whether it draws at 3840 (its viewport or its `?res=`). */
export function opens3840(size: { width: number; height: number }, extra = ''): boolean {
  const res = /(?:^|&)res=(\d+)x(\d+)(?:&|$)/.exec(extra);
  const width = Math.max(size.width, res ? Number(res[1]) : 0);
  const height = Math.max(size.height, res ? Number(res[2]) : 0);
  return width >= 3840 || height >= 2160;
}

/** Why a test with `tags` may not open this window ('' when it may). */
export function wideRefusal(
  tags: readonly string[],
  size: { width: number; height: number },
  extra = '',
): string {
  if (!opens3840(size, extra) || tags.includes(TAG_3840)) return '';
  const res = /(?:^|&)res=([^&]*)/.exec(extra)?.[1];
  return `O61: this test opens a 3840 window (${size.width}x${size.height}${res ? `, ?res=${res}` : ''}) without the tag ${TAG_3840} (e2e/wide.ts): tag it, so the gate runs it as a 3840 run`;
}
