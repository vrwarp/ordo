import { expect, test } from '@playwright/test';
import { BandWeek, chart, openSong, pill } from './bandweek.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);
const S = process.env.ORDO_SHOTS;
let w: BandWeek;
test.beforeAll(async ({ browser }) => {
  w = await BandWeek.start(browser, portOf('worship-live', 0), portOf('worship-live', 1));
});
test.afterAll(() => w?.stop());

test('try', async ({ browser }) => {
  test.setTimeout(120_000);
  await w.plan('Sunday', [
    'well',
    'grace',
    { song: 'fount', band: { key: 'D', note: 'Start softly' } },
    'holy',
  ]);
  const leah = await w.ipad(browser, 'Leah');
  leah.on('pageerror', (e) => console.log('PAGE', e));
  await leah.waitForTimeout(1500);
  await leah.screenshot({ path: `${S}/t1.png` });
  const ben = await w.ipad(browser, 'Ben', 'Keys');
  await openSong(leah, 'It Is Well');
  await leah.waitForTimeout(500);
  await leah.screenshot({ path: `${S}/t2.png` });
  await ben.getByRole('button', { name: 'Lead the band' }).click();
  await openSong(ben, 'It Is Well');
  await expect(leah.locator('.say')).toContainText('Ben is leading');
  await leah.screenshot({ path: `${S}/t3.png` });
  await leah.getByRole('button', { name: 'Follow Ben' }).last().click();
  await ben.locator('.chart nav button', { hasText: 'C' }).first().click();
  await expect(pill(leah)).toContainText('With Ben');
  await expect(leah.locator('section.now')).toHaveAttribute('data-step', '2');
  await leah.screenshot({ path: `${S}/t4.png` });
  await ben.screenshot({ path: `${S}/t5.png` });
  await chart(leah).locator('.key').click();
  await leah.screenshot({ path: `${S}/t6.png` });
});
