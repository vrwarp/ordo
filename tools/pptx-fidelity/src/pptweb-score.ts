/**
 * One renderer's picture scored against a PowerPoint-for-the-web golden (`pptweb.ts`): the picture is scaled to the
 * golden's own size (ffmpeg, area), and three greyscale SSIMs are taken in one ffmpeg pass:
 * - `ssim`: the scaled picture against the golden, as the LibreOffice mode scores (but at the golden's size);
 * - `jpeg`: the scaled picture saved as the goldens are (IJG quality 90, 4:2:0, ImageMagick) against the golden, so
 *   the JPEG's own blocks and ringing are on both sides;
 * - `blur`: both blurred (Gaussian, sigma 1.5 px), which also hides antialiasing and hinting differences.
 */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { run } from '../../../apps/hub/src/media/tools.ts';
import { type GoldenScore, parseSsimLog } from './pptweb.ts';

export const BLUR_SIGMA = 1.5;
export const JPEG_QUALITY = 90;

/** Score `picture` against `golden` (of `w`x`h`); `scratch` is a folder of the caller's for the two in-between files. */
export async function scoreGolden(
  golden: string,
  picture: string,
  w: number,
  h: number,
  scratch: string,
): Promise<GoldenScore> {
  await mkdir(scratch, { recursive: true });
  const scaled = join(scratch, 'scaled.png');
  const jpeg = join(scratch, 'scaled.jpg');
  try {
    await run(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostats',
        '-loglevel',
        'error',
        '-y',
        '-i',
        picture,
        '-vf',
        `scale=${w}:${h}:flags=area,format=rgb24`,
        '-frames:v',
        '1',
        scaled,
      ],
      { timeoutMs: 60_000 },
    );
    await run(
      'convert',
      [scaled, '-quality', String(JPEG_QUALITY), '-sampling-factor', '2x2,1x1,1x1', `jpeg:${jpeg}`],
      { timeoutMs: 60_000 },
    );
    const g = `gblur=sigma=${BLUR_SIGMA}`;
    const graph = [
      '[0:v]format=gray,split=3[g0][g1][g2]',
      '[1:v]format=gray,split[c0][c1]',
      '[2:v]format=gray[j]',
      '[g0][c0]ssim[o0]',
      '[g1][j]ssim[o1]',
      `[g2]${g}[gb]`,
      `[c1]${g}[cb]`,
      '[gb][cb]ssim[o2]',
    ].join(';');
    const r = await run(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostats',
        '-i',
        golden,
        '-i',
        scaled,
        '-i',
        jpeg,
        '-lavfi',
        graph,
        ...['[o0]', '[o1]', '[o2]'].flatMap((o) => ['-map', o, '-f', 'null', '-']),
      ],
      { timeoutMs: 60_000 },
    );
    const [ssim = 0, jp = 0, blur = 0] = parseSsimLog(r.stderr);
    return { ssim, jpeg: jp, blur };
  } finally {
    await rm(scaled, { force: true });
    await rm(jpeg, { force: true });
  }
}
