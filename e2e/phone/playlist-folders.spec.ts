import { expect, test } from '@playwright/test';
import {
  type Pro7Doc,
  type Pro7Folder,
  proPlaylist,
} from '../../packages/importers/src/pro7-file.test-util.ts';
import { portOf } from '../ports.ts';
import { layoutChecks, phoneSlot, signInPhone, startPhoneHub } from './phonehelpers.ts';

/** Playlists in folders on a phone (design/40 §7.5), which looks at them and files nothing: the journey J11. */
const JOY: Pro7Doc = {
  id: 'JOY',
  title: 'Joy to the World',
  sections: { 'Verse 1': ['Joy to the world! the Lord is come;'], 'Verse 2': ['Joy to the earth!'] },
};
const YEARS: Pro7Folder[] = [
  {
    id: 'Y24',
    name: '2024',
    in: [
      {
        id: 'XMAS',
        name: 'Christmas',
        in: [{ id: 'EVE', name: '20241224 Christmas Eve', items: [JOY] }],
      },
      { id: 'JAN', name: '20240107', items: [JOY] },
    ],
  },
];

test('last year’s Christmas is found in its folder on a phone', async ({ browser }) => {
  test.setTimeout(120_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-folders', phoneSlot()));
  try {
    const buffer = Buffer.from(await proPlaylist(YEARS));
    const job = await api.post('import/pro7', {
      multipart: { file: { name: 'years.proPlaylist', mimeType: 'application/octet-stream', buffer } },
    });
    const { id } = await job.json();
    await expect
      .poll(async () => (await (await api.get(`jobs/${id}`)).json()).state, { timeout: 30_000 })
      .toBe('done');
    const { id: next } = await (
      await api.post('playlists', {
        data: {
          name: 'Youth night',
          items: [],
          serviceDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
        },
      })
    ).json();
    const { id: youth } = await (await api.post('playlist-folders', { data: { name: 'Youth' } })).json();
    await api.put(`playlists/${next}/folder`, { data: { folderId: youth } });

    const context = await browser.newContext(test.info().project.use);
    const p = await context.newPage();
    p.setDefaultTimeout(10_000);
    await signInPhone(p, url);
    await p.goto(`${url}#/playlists`);
    const plans = p.locator('[data-compact-plans]');
    // What is next is on top, with the folder it is in; the years are closed.
    await expect(
      plans.locator('.compact-row', { hasText: 'Youth night' }).locator('[data-plan-folder]'),
    ).toHaveText('Youth');
    // (A <details> in a closed one counts as visible in Playwright's WebKit, so a row in it is asked.)
    await expect(plans.locator('[data-plan-folders]')).not.toHaveAttribute('open');
    await expect(plans.locator('[data-plan-folder-row="Christmas"] .compact-row')).toBeHidden();
    await p.locator('[data-plan-folders] > summary').tap();
    await p.locator('[data-plan-folder-row="2024"] > summary').tap();
    await p.locator('[data-plan-folder-row="Christmas"] > summary').tap();
    const eve = p.locator('[data-plan-folder-row="Christmas"] .compact-row', { hasText: 'Christmas Eve' });
    await expect(eve).toBeVisible();
    expect(await layoutChecks(p, 'the folders', { root: '#root', focusFields: false })).toEqual([]);
    if (process.env.SHOTS) {
      await p.waitForTimeout(900);
      await p.screenshot({ path: `${process.env.SHOTS}/j11-${test.info().project.name}.png` });
    }
    await eve.tap();
    await expect(p.getByText('Joy to the World').first()).toBeVisible();
    await context.close();
  } finally {
    hub.kill();
    await api.dispose();
  }
});
