import { expect, type Locator, test } from '@playwright/test';
import { openEditor } from '../editorhelpers.ts';
import { PORT } from '../helpers.ts';
import { hubApi } from '../linkhelpers.ts';
import { decodePng } from '../png.ts';
import { apiJson } from '../pptxlive.ts';

/**
 * 0.16.0 SO-5 (`LOOK_PROPS_ON`): the editor's look previews draw the look's props layer. Runs only on a build made
 * with `ORDO_E2E_SWITCHES=LOOK_PROPS_ON` (the TEST-ONLY override, tools/e2e-switches.mjs; playwright.config.ts gives
 * this folder to the chromium project only when that variable is set).
 *
 * An empty slide draws nothing on the Lobby look (lyrics only, no background), so whatever its preview lights is the
 * props layer: the look's countdown at the preview's sample instant. Turning the look's countdown off takes it away.
 */
type Look = { id: string; layers: { props: Record<string, unknown> } };

/** Pixels of the preview picture brighter than the look's black, 3 px in from its edge (where it meets the page). */
async function litOf(fig: Locator): Promise<number> {
  const shot = decodePng(await fig.locator('img').first().screenshot());
  let n = 0;
  for (let y = 3; y < shot.height - 3; y++)
    for (let x = 3; x < shot.width - 3; x++) {
      const i = (y * shot.width + x) * 4;
      if (shot.data[i]! + shot.data[i + 1]! + shot.data[i + 2]! > 150) n++;
    }
  return n;
}

test('a look preview draws the look props layer, and follows the look (SO-5)', async ({ page }) => {
  test.setTimeout(180_000);
  const a = await hubApi(PORT);
  const p = await apiJson<{ id: string }>(a, 'presentations', {
    post: {
      title: 'Props preview',
      kind: 'slides',
      sections: [{ id: 'sec', label: 'One', short: '1', slides: [{ id: 'empty', objects: [] }] }],
    },
  });
  const setCountdown = async (on: boolean) => {
    const looks = await apiJson<Look[]>(a, 'settings/looks');
    await apiJson(a, 'settings/looks', {
      put: looks.map((l) =>
        l.id === 'look-lower-third'
          ? { ...l, layers: { ...l.layers, props: { ...l.layers.props, countdown: on } } }
          : l,
      ),
    });
  };
  await setCountdown(true);

  await openEditor(page, PORT, p.id);
  const open = page.getByRole('button', { name: /All 4 screens/ });
  if (await open.isVisible()) await open.click();
  const fig = page.locator('[data-looks-tray] figure[data-look-id="look-lower-third"]');
  await expect(fig).toHaveAttribute('data-rendered', 'current', { timeout: 30_000 });
  await expect
    .poll(() => litOf(fig), {
      timeout: 20_000,
      message: 'the Lobby preview draws its countdown (a build without LOOK_PROPS_ON draws none)',
    })
    .toBeGreaterThan(40);
  const withProps = await litOf(fig);
  console.log(`Lobby preview, lit pixels with the countdown: ${withProps}`);

  // The look without its countdown: the preview is drawn again, without it.
  await setCountdown(false);
  await expect
    .poll(() => litOf(fig), { timeout: 30_000, message: 'no props: the countdown is gone' })
    .toBe(0);
  console.log(`Lobby preview, lit pixels without it: ${await litOf(fig)}`);
  await expect(fig).toHaveAttribute('data-rendered', 'current', { timeout: 30_000 });
  await setCountdown(true);
});
