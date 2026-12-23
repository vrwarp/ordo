import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FONT_MATCHES } from '../../packages/domain/src/standins.ts';
import { startHub, type TestHub, tempDir } from '../../apps/hub/test/helpers.ts';

/*
 * The image smoke script of docker-pr.yml ("The fonts that come with ordo are inside the image"): it passes against a hub
 * that has the files, fails against one that lacks them, and asks for every match whose files come with ordo.
 */

const script = join(import.meta.dirname, 'match-fonts.mjs');

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const run = (url: string) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [script, url],
      { env: { PATH: process.env.PATH, PIN: '246810' } },
      (e, stdout, stderr) => resolve({ code: e ? Number(e.code) : 0, stdout, stderr }),
    );
  });

describe('the smoke script of the fonts that come with ordo', () => {
  it('passes against a hub with the files, for every included family', async () => {
    hub = await startHub({ devPin: '246810' });
    const r = await run(hub.url);
    expect(r).toMatchObject({ code: 0, stderr: '' });
    for (const [family, faces] of Object.entries(FONT_MATCHES))
      for (const f of faces)
        if (f.included) expect(r.stdout).toContain(`${family} ${f.weight}: ${f.family} ${f.faceWeight}, `);
  });

  it('fails, naming the font, against a hub without them', async () => {
    hub = await startHub({ devPin: '246810', matchFontsDir: tempDir() });
    const r = await run(hub.url);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/The font file of .+ is missing from this installation of ordo/);
  });
});
