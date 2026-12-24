import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { editorState } from '../editorhelpers.ts';
import { uploadMedia } from '../helpers.ts';
import { portOf } from '../ports.ts';
import { ffmpeg } from '../pptxdecks.ts';
import { auditTargets, TABLET_EXCEPTIONS } from '../touchaudit.ts';
import { json, shot, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * Track E on a tablet (design-editor-tools §3.3, P2, P6): a tapped picture's docked Object panel shows the Effects
 * section (Shadow, Soft edges, Reflection) and, with Options open, every control in it is a 44 px target (the touch
 * audit, e2e/touchaudit.ts); a tap on Subtle writes `DEFAULT_SHAPE_SHADOW`'s value. A tapped shape shows Shadow,
 * Glow and Soft edges, audited the same way with Options open; a tap on Glow Medium writes 18 px. No floating bar on
 * a coarse pointer, so no `Effects ▾`. Runs in the webkit-ipad projects and as an Android tablet (chromium-tablet).
 * Port row 'ipad-effects'.
 */

type Obj = { id: string; shadow?: unknown; glow?: { radius: number } };
type Pres = { sections: { slides: { objects: Obj[] }[] }[] };

test('picture and shape Effects in the docked panel are 44 px targets; a tap applies', async ({ page }) => {
  test.setTimeout(180_000);
  const { hub, api, url } = await startHub(portOf('ipad-effects', tabletSlot()));
  try {
    const dir = join(test.info().outputDir, 'media');
    mkdirSync(dir, { recursive: true });
    const png = join(dir, 'photo.png');
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=400x300', '-frames:v', '1', png]);
    const m = await uploadMedia(api, png, 'image/png');
    const p = await json<{ id: string }>(
      api.post('presentations', {
        data: {
          title: 'Effects',
          kind: 'slides',
          sections: [
            {
              id: 'sec',
              label: 'Main',
              short: 'M',
              slides: [
                {
                  id: 's1',
                  objects: [
                    {
                      id: 'pic',
                      type: 'image',
                      box: { x: 160, y: 200, w: 640, h: 480, rotation: 0 },
                      mediaId: m.id,
                    },
                    {
                      id: 'shape',
                      type: 'shape',
                      shape: 'rect',
                      box: { x: 1100, y: 300, w: 500, h: 300, rotation: 0 },
                      fill: { r: 30, g: 60, b: 200, a: 1 },
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, p.id);
    const stage = page.locator('.canvasbox .konvajs-content');
    await expect(stage).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const draft = () =>
      page.evaluate(
        () => (window as unknown as { __ordo: { editor(): { draft: Pres } } }).__ordo.editor().draft,
      );
    const obj = async (id: string) =>
      (await draft()).sections[0]!.slides[0]!.objects.find((o) => o.id === id)!;
    const except = TABLET_EXCEPTIONS.map(([s]) => s);
    const b = (await stage.boundingBox())!;
    const at = (x: number, y: number) => ({ x: (x / 1920) * b.width, y: (y / 1080) * b.height });

    // ---- The picture.
    await expect(async () => {
      await stage.tap({ position: at(480, 440) });
      expect((await editorState(page)).objectId).toBe('pic');
    }).toPass({ timeout: 15_000 });
    // 0.16.0 OPTIONS_PANEL_ON: the effects are in the docked panel's Look group, folded for a picture made here.
    const lookHead = page.locator('[data-options-panel] [data-fold-group="look"] > .fold-head');
    if ((await lookHead.getAttribute('aria-expanded')) !== 'true') await lookHead.tap();
    const pfx = page.locator('[data-fx-section="picture"]');
    await expect(pfx).toBeVisible();
    // Exact names: the section's Inner shadow row (no Options disclosure) holds the word "shadow" too.
    for (const row of ['Shadow', 'Soft edges', 'Reflection'])
      await expect(pfx.getByRole('group', { name: row, exact: true })).toBeVisible();
    await expect(page.locator('[data-bar-action="effects"]')).toHaveCount(0);
    // No Options disclosure: every row (Inner shadow too) is in the section, its sliders under it once it is on.
    await expect(pfx.getByRole('group', { name: 'Inner shadow' })).toBeVisible();
    expect(await auditTargets(page, 'picture effects', '[data-fx-section="picture"]', except)).toEqual([]);
    await shot(page, 'effects-picture');
    await pfx.getByRole('group', { name: 'Shadow', exact: true }).locator('[data-tile="subtle"]').tap();
    await expect
      .poll(async () => (await obj('pic')).shadow)
      .toEqual({ dx: 4.243, dy: 4.243, blur: 8, color: { r: 0, g: 0, b: 0, a: 0.4 } });

    // ---- The shape.
    await expect(async () => {
      await stage.tap({ position: at(1350, 450) });
      expect((await editorState(page)).objectId).toBe('shape');
    }).toPass({ timeout: 15_000 });
    if ((await lookHead.getAttribute('aria-expanded')) !== 'true') await lookHead.tap();
    const sfx = page.locator('[data-fx-section="shape"]');
    await expect(sfx).toBeVisible();
    for (const row of ['Shadow', 'Glow', 'Soft edges'])
      await expect(sfx.getByRole('group', { name: row, exact: true })).toBeVisible();
    await sfx.getByRole('group', { name: 'Glow', exact: true }).locator('[data-tile="medium"]').tap();
    await expect.poll(async () => (await obj('shape')).glow?.radius).toBe(18);
    // With a glow its colour pill shows too: audited with everything open.
    await expect(sfx.locator('[data-fx-colour="glow"]')).toBeVisible();
    expect(await auditTargets(page, 'shape effects', '[data-fx-section="shape"]', except)).toEqual([]);
    await shot(page, 'effects-shape');
  } finally {
    hub.kill();
  }
});
