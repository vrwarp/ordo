import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { HubProcess } from '../hubproc.ts';
import { portOf } from '../ports.ts';
import { textDeck } from '../pptxdecks.ts';
import { pretendDrive, SLIDES } from '../pretenddrive.ts';
import { EDIT_PIN, layoutChecks, phoneSlot, signInPhone } from './phonehelpers.ts';

/** Import on a phone (design/28 §17.11): a file of the phone, or of a pretend Google Drive, becomes a new deck. */
// WebKit sends what goes through the service worker past `page.route`: the pretend Google would be the real one.
test.use({ serviceWorkers: 'block' });
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `phone-${name}.png`) });
};

test('a phone imports a file of its own and one of Google Drive as new decks', async ({ page }) => {
  test.setTimeout(120_000);
  const port = portOf('phone-import', phoneSlot());
  const hub = HubProcess.fresh(port);
  Object.assign(hub.env, {
    ORDO_GOOGLE_CLIENT_ID: '123456789012-pretend.apps.googleusercontent.com',
    ORDO_GOOGLE_PICKER_KEY: 'AIzaSyPretendKeyPretendKeyPretendKey000',
  });
  await hub.start();
  const dir = mkdtempSync(join(tmpdir(), 'ordo-phone-import-'));
  try {
    const data = readFileSync(await textDeck(dir));
    const g = await pretendDrive(page, [
      { id: 'slides1', name: 'Winter camp', mimeType: SLIDES, data },
      { id: 'gone', name: 'Old deck', mimeType: SLIDES },
    ]);
    await signInPhone(page, `http://decks.localhost:${port}/`, EDIT_PIN);
    const open = page.getByRole('button', { name: 'Import', exact: true });
    await expect(open).toBeVisible();
    expect(await layoutChecks(page, 'Home')).toEqual([]);
    await shot(page, 'home');
    await open.tap();
    const sheet = page.getByRole('dialog', { name: 'Import a deck' });
    const input = sheet.getByLabel('File to import');
    expect(await layoutChecks(page, 'Import', { root: '.dialog.sheet' })).toEqual([]);
    await shot(page, 'import');

    await input.setInputFiles({ name: 'Camp.ordo', mimeType: 'application/zip', buffer: Buffer.from('x') });
    await expect(sheet.getByRole('alert')).toContainText('only be imported on a computer');
    await input.setInputFiles({ name: 'Retreat.pptx', mimeType: PPTX, buffer: data });
    const retreat = sheet.getByRole('region', { name: 'Retreat' });
    await expect(retreat).toHaveAttribute('data-phone-import-item', 'done', { timeout: 60_000 });
    await shot(page, 'imported');

    // Google's window has the whole screen, upright and on its side.
    await sheet.getByRole('button', { name: 'Choose from Google Drive…' }).tap();
    const picker = page.locator('.picker-dialog-frame');
    await expect(picker).toBeVisible();
    const upright = page.viewportSize()!;
    expect(await picker.boundingBox()).toEqual({ x: 0, y: 0, ...upright });
    await shot(page, 'picker');
    await page.setViewportSize({ width: 780, height: 360 });
    await expect.poll(() => picker.boundingBox()).toEqual({ x: 0, y: 0, width: 780, height: 360 });
    await page.setViewportSize(upright);
    await g.choose('Winter camp', 'Old deck');
    await expect(sheet.locator('[data-drive-missed]')).toContainText('Old deck');
    const camp = sheet.getByRole('region', { name: 'Winter camp' });
    await expect(camp).toHaveAttribute('data-phone-import-item', 'done', { timeout: 60_000 });
    expect(await layoutChecks(page, 'Imported', { root: '.dialog.sheet' })).toEqual([]);
    expect(g.refusals).toEqual([]);

    await camp.getByRole('link', { name: 'Open deck' }).tap();
    await expect(page.locator('[data-slide-position]')).toBeVisible();
    await expect(sheet).toHaveCount(0);

    // Closed while a file is on its way: it goes on, and says when it is there.
    await page.goto(`http://decks.localhost:${port}/#/`);
    await expect(page.locator('.deck-card')).toHaveCount(2);
    await open.tap();
    await input.setInputFiles({ name: 'Picnic.pptx', mimeType: PPTX, buffer: data });
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await expect(page.getByText('“Picnic” was imported.')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.deck-card')).toHaveCount(3);
  } finally {
    hub.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
