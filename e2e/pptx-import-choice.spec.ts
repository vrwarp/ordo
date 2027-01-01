import { expect, test } from '@playwright/test';
import { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/**
 * The import screen's PowerPoint choice (design/27 M3): 'Editable (recommended)' by default or 'Images (LibreOffice)',
 * remembered on the device. Its port: e2e/ports.ts row 'pptx-import-choice', #0.
 */
const PORT = portOf('pptx-import-choice', 0);

test('the import screen offers editable slides by default and remembers the choice', async ({ page }) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    await login(page, `http://op.localhost:${PORT}`);
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    // The import screen: editable slides by default; the choice is remembered on this device.
    const editable = page.getByRole('radio', { name: /Editable \(recommended\)/ });
    const pictures = page.getByRole('radio', { name: /Images \(LibreOffice\)/ });
    const extend = page.getByRole('checkbox', { name: /Extend plain backgrounds to 16:9/ });
    await expect(editable).toBeChecked();
    await expect(extend).toBeEnabled();
    await pictures.check();
    await expect(extend).toBeDisabled();
    await page.reload();
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await expect(pictures).toBeChecked();
  } finally {
    hub.kill();
  }
});

/**
 * A hub without LibreOffice (design/27 M9, `ORDO_LIBREOFFICE=off`): the import screen has no 'Pictures
 * (LibreOffice)' choice; a choice remembered on this device from a hub that had it imports as editable slides,
 * and the screen says so; the route refuses pictures with 501. Port #1 of its row.
 */
test('without LibreOffice the import screen offers editable slides only', async ({ page }) => {
  test.setTimeout(120_000);
  const LITE_PORT = portOf('pptx-import-choice', 1);
  const hub = HubProcess.fresh(LITE_PORT);
  hub.env.ORDO_LIBREOFFICE = 'off';
  // pictures on, the shipped default (Q120), pinned: an exported ORDO_PRERENDER does not change this spec
  hub.env.ORDO_PRERENDER = 'on';
  await hub.start();
  try {
    await login(page, `http://op.localhost:${LITE_PORT}`);
    await page.evaluate(() => {
      localStorage.setItem('ordo.pptxImport', 'libreoffice');
      location.hash = '#/library/import';
    });
    await page.reload();
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await expect(page.locator('[data-pptx-import-mode]')).toContainText('Editable slides');
    await expect(page.locator('[data-pptx-import-mode]').getByRole('radio')).toHaveCount(0);
    await expect(
      page.getByText('This hub has no LibreOffice, so PowerPoint files are imported as editable slides.'),
    ).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /Extend plain backgrounds to 16:9/ })).toBeEnabled();
    const a = await hubApi(LITE_PORT);
    const res = await a.post('import/document', {
      multipart: {
        renderer: 'libreoffice',
        file: {
          name: 'Sermon.pptx',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from('PK\x03\x04'),
        },
      },
    });
    expect(res.status()).toBe(501);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('libreoffice_unavailable');
  } finally {
    hub.kill();
  }
});
