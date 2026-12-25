import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { json, SONG, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';

/**
 * Deepen round 1 of track W on a tablet (design-editor-tools §4.10, report only): All bends scrolled from top to
 * bottom while its tiles draw lazily, as frames per second (the budget is 50 fps on the iPad project). WebKit is
 * not installed here; chromium-tablet runs it (an Android tablet). Port row 'ipad-tools-timing'. The figures go to
 * test-results/ipad-tools-timing/<project>.json.
 */

type Obj = { id: string; type: string };
type Pres = { sections: { slides: { objects: Obj[] }[] }[] };

test('All bends scrolls with its tiles drawing lazily (fps, report only)', async ({ page }) => {
  test.setTimeout(240_000);
  const out = 'test-results/ipad-tools-timing';
  mkdirSync(out, { recursive: true });
  const { hub, api, url } = await startHub(portOf('ipad-tools-timing', tabletSlot()));
  try {
    const song = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${encodeURIComponent(id)}`;
    }, song.id);
    await expect(page.locator('.canvasbox .konvajs-content')).toBeVisible({ timeout: 20_000 });
    const draft = () =>
      page.evaluate(
        () => (window as unknown as { __ordo: { editor(): { draft: Pres } } }).__ordo.editor().draft,
      );
    const count = (await draft()).sections[0]!.slides[0]!.objects.length;
    await page.getByRole('button', { name: 'Add', exact: true }).tap();
    const panel = page.getByRole('dialog', { name: 'Insert' });
    // ed1 EO-8 (TEXT_EFFECTS_MENU_ON, owner-approved): no WordArt tile; Text inserts the box, the Look group opens.
    await panel.locator('[data-insert-tile="text"]').tap();
    await expect.poll(async () => (await draft()).sections[0]!.slides[0]!.objects.length).toBe(count + 1);
    const look = page.locator('[data-text-look]');
    await expect(look).toBeVisible();

    const runs: { fps: number; frames: number; ms: number; worstGapMs: number; drawn: number }[] = [];
    for (let k = 0; k < 5; k++) {
      // 0.16.0 OPTIONS_PANEL_ON: All bends opens from the Look group's "Bend: …" button (None first).
      await look.locator('[data-look-bend-open]').tap();
      const all = page.locator('[data-look-view="all-bends"]');
      await expect(all.locator('[data-bend]:not([data-bend="none"])')).toHaveCount(40);
      runs.push(
        await page.evaluate(async () => {
          const root = document.querySelector<HTMLElement>('[data-look-view="all-bends"]')!;
          let sc: HTMLElement | null = root;
          while (
            sc &&
            !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))
          )
            sc = sc.parentElement;
          if (!sc) sc = document.scrollingElement as HTMLElement;
          const top = root.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
          sc.scrollTop = Math.max(0, top - 8);
          await new Promise((r) => requestAnimationFrame(r));
          const end = Math.min(sc.scrollHeight - sc.clientHeight, top + root.offsetHeight);
          const gaps: number[] = [];
          let last = performance.now();
          const t0 = last;
          while (sc.scrollTop < end - 1) {
            await new Promise((r) => requestAnimationFrame(r));
            const now = performance.now();
            gaps.push(now - last);
            last = now;
            sc.scrollTop = Math.min(end, sc.scrollTop + 12);
            if (now - t0 > 30_000) break;
          }
          const ms = performance.now() - t0;
          const drawn = root.querySelectorAll('canvas.bend-art[data-drawn="1"]').length;
          return {
            fps: Math.round((gaps.length / ms) * 1000 * 10) / 10,
            frames: gaps.length,
            ms: Math.round(ms),
            worstGapMs: Math.round(Math.max(...gaps) * 10) / 10,
            drawn,
          };
        }),
      );
      await all.getByRole('button', { name: 'Back', exact: true }).tap();
      await expect(all).toHaveCount(0);
    }
    const project = test.info().project.name;
    writeFileSync(`${out}/${project}.json`, `${JSON.stringify({ project, runs }, null, 2)}\n`);
    test.info().annotations.push({ type: 'timing', description: JSON.stringify(runs) });
  } finally {
    hub.kill();
  }
});
