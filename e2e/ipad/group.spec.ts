import { expect, type Page, test } from '@playwright/test';
import { json, signInByTapping, startHub, tabletSlot } from './ipadhelpers.ts';
import { portOf } from '../ports.ts';

/**
 * A group under a finger (M4 item B; design/27 §11 item 5, design/15 "Touch"): a tap on a shape's text
 * selects the shape and its text together, a long press selects the text alone (Alt-click's touch
 * equivalent), 'Select the group' in the panel takes the pair back, and a finger drag moves both. Runs in
 * the webkit-ipad projects; the touches are dispatched in the page as `touch.spec.ts` does (pointer events
 * with pointerType "touch" and TouchEvents, as iPadOS sends them). Hubs on e2e/ports.ts row 'ipad-group'
 * (landscape, portrait, and chromium-tablet, which skips). Follow-up 0.17.0: the multi-selection panel's Select one
 * by a tap (item 3), an imported background under a finger (item 1), and a Lock under a finger (item 2).
 */

type Box = { x: number; y: number; w: number; h: number; rotation: number };
type Obj = {
  id: string;
  type: string;
  box: Box;
  origin?: { src: string; group?: number };
  [k: string]: unknown;
};
type Pres = { id: string; rev: number; sections: { slides: { id: string; objects: Obj[] }[] }[] };
type Pt = { x: number; y: number };

const SONG = `Group Song

Verse 1
A line under a box
Another line
`;

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'webkit', 'iPad touch spec runs in the webkit-ipad projects');
});

/** One finger: down at `from`, hold `holdMs`, move to `to` in steps, lift (pointer events and TouchEvents). */
async function finger(page: Page, from: Pt, to: Pt, holdMs = 0, steps = 12): Promise<void> {
  await page.evaluate(
    async ({ from, to, holdMs, steps }) => {
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const target = document.elementFromPoint(from.x, from.y) as HTMLElement;
      if (!target) throw new Error('nothing under the finger');
      const id = 11;
      const doc = document as unknown as {
        createTouch(...a: unknown[]): Touch;
        createTouchList(...t: Touch[]): TouchList;
      };
      const fire = (type: string, p: Pt, ended = false) => {
        const pe = type.replace('touch', 'pointer').replace('start', 'down').replace('end', 'up');
        const init = { clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, composed: true };
        target.dispatchEvent(
          new PointerEvent(pe, {
            ...init,
            pointerId: id,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: ended ? 0 : 1,
          }),
        );
        const t = doc.createTouch(window, target, id, p.x, p.y, p.x, p.y);
        const list = ended ? doc.createTouchList() : doc.createTouchList(t);
        target.dispatchEvent(
          new TouchEvent(type, {
            ...init,
            // WebKit takes the TouchLists it made itself; the DOM types ask for Touch[].
            touches: list as unknown as Touch[],
            targetTouches: list as unknown as Touch[],
            changedTouches: doc.createTouchList(t) as unknown as Touch[],
          }),
        );
      };
      fire('touchstart', from);
      await wait(holdMs);
      if (to.x !== from.x || to.y !== from.y)
        for (let i = 1; i <= steps; i++) {
          const k = i / steps;
          fire('touchmove', { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
          await wait(16);
        }
      await wait(50);
      fire('touchend', to, true);
      await wait(50);
    },
    { from, to, holdMs, steps },
  );
}

const editor = (page: Page) =>
  page.evaluate(() => {
    const e = (
      window as unknown as { __ordo: { editor(): { objectIds: string[]; draft?: Pres } } }
    ).__ordo.editor();
    return { objectIds: e.objectIds, draft: e.draft };
  });

test('a tap selects a shape with its text, a long press the text alone, a drag moves both', async ({
  page,
}) => {
  const { hub, api, url } = await startHub(portOf('ipad-group', tabletSlot()));
  try {
    const made = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    const p = await json<Pres>(api.get(`presentations/${made.id}`));
    const slide = p.sections[0]!.slides[0]!;
    const text = slide.objects.find((o) => o.type === 'text')!;
    // A box behind the lyric, grouped with it: what an imported PowerPoint shape with its text becomes.
    const shape: Obj = {
      id: 'pair-shape',
      type: 'shape',
      box: { ...text.box },
      shape: 'rect',
      fill: { r: 31, g: 78, b: 121, a: 1 },
      opacity: 1,
      radius: 0,
      origin: { src: 'pptx', role: 'shape', group: 1 },
    } as Obj;
    text.origin = { src: 'pptx', group: 1 };
    slide.objects = [shape, ...slide.objects];
    await json(api.put(`presentations/${p.id}`, { data: p }));

    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${id}`;
    }, p.id);
    const stage = page.locator('.canvasbox [data-stage-box]');
    await expect(stage).toBeVisible({ timeout: 20_000 });
    const sb = (await stage.boundingBox())!;
    const scale = sb.width / 1920;
    const c = {
      x: sb.x + (text.box.x + text.box.w / 2) * scale,
      y: sb.y + (text.box.y + text.box.h / 2) * scale,
    };

    // A tap: the pair.
    await expect(async () => {
      await stage.tap({ position: { x: c.x - sb.x, y: c.y - sb.y } });
      expect((await editor(page)).objectIds).toEqual(['pair-shape', text.id]);
    }).toPass({ timeout: 15_000 });
    // 0.16.0 MULTI_PANEL_ON (ed1 EO-5): two selected objects get the multi-selection panel, headed "N objects",
    // with the group's Ungroup (GROUP_CMD_ON, design/15 "Group") in place of 0.15.0's group note.
    const multi = page.locator('[data-multi-panel]');
    await expect(multi).toContainText('2 objects');
    await expect(multi.getByRole('button', { name: 'Ungroup', exact: true })).toBeVisible();
    await expect(page.locator('.ed-objtools')).toBeVisible();

    // Follow-up 0.17.0 item 3 (MULTI_SELECT_ONE_ON): the panel's Select one, the native picker (44 px) on a touch
    // screen, picks the lyric alone without a long press; 'Select the group' takes the pair back.
    const one = multi.getByLabel('Select one');
    await expect(one).toBeVisible();
    expect((await one.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await one.tap();
    await one.selectOption(text.id);
    await expect.poll(async () => (await editor(page)).objectIds).toEqual([text.id]);
    await expect(page.locator('[data-group-note]')).toContainText('Inside a group of 2');
    await page.getByRole('button', { name: 'Select the group' }).tap();
    await expect.poll(async () => (await editor(page)).objectIds).toEqual(['pair-shape', text.id]);

    // A long press: the text alone; 'Select the group' takes the pair back.
    await finger(page, c, c, 800);
    await expect.poll(async () => (await editor(page)).objectIds).toEqual([text.id]);
    // GROUP_CMD_ON (design/15 "Group"): a member selected alone reads "Inside a group of N".
    await expect(page.locator('[data-group-note]')).toContainText('Inside a group of 2');
    await page.getByRole('button', { name: 'Select the group' }).tap();
    await expect.poll(async () => (await editor(page)).objectIds).toEqual(['pair-shape', text.id]);

    // A finger drag moves both by the same delta.
    await finger(page, c, { x: c.x - 150 * scale, y: c.y - 80 * scale });
    await expect
      .poll(async () => (await editor(page)).draft!.sections[0]!.slides[0]!.objects[0]!.box.x)
      .not.toBe(text.box.x);
    const moved = (await editor(page)).draft!.sections[0]!.slides[0]!.objects;
    const sh = moved.find((o) => o.id === 'pair-shape')!.box;
    const tx = moved.find((o) => o.id === text.id)!.box;
    expect(Math.abs(sh.x - (text.box.x - 150))).toBeLessThanOrEqual(12);
    expect(Math.abs(sh.y - (text.box.y - 80))).toBeLessThanOrEqual(12);
    expect(tx).toEqual(sh);

    await page.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible({ timeout: 10_000 });
    const saved = await json<Pres>(api.get(`presentations/${p.id}`));
    expect(saved.sections[0]!.slides[0]!.objects.find((o) => o.id === text.id)!.box).toEqual(tx);
  } finally {
    await api.dispose();
    hub.kill();
  }
});

/**
 * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`) under a finger: an imported background (`origin.role 'bg'`) is no hit
 * target. A tap on it selects nothing, a long press on it selects nothing, and a one-finger drag from it is a box
 * select (MARQUEE_ON) that takes what it covers, never the background, which stays where it was.
 */
test('a tap or a long press on an imported background selects nothing; a drag from it box-selects', async ({
  page,
}) => {
  const { hub, api, url } = await startHub(portOf('ipad-group', tabletSlot()));
  try {
    const made = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    const p = await json<Pres>(api.get(`presentations/${made.id}`));
    const slide = p.sections[0]!.slides[0]!;
    const text = slide.objects.find((o) => o.type === 'text')!;
    const bg: Obj = {
      id: 'imported-bg',
      type: 'shape',
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      shape: 'rect',
      fill: { r: 255, g: 255, b: 255, a: 1 },
      opacity: 1,
      radius: 0,
      origin: { src: 'pptx', role: 'bg' },
    } as Obj;
    slide.objects = [bg, ...slide.objects];
    await json(api.put(`presentations/${p.id}`, { data: p }));

    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${id}`;
    }, p.id);
    const stage = page.locator('.canvasbox [data-stage-box]');
    await expect(stage).toBeVisible({ timeout: 20_000 });
    const sb = (await stage.boundingBox())!;
    const scale = sb.width / 1920;
    const at = (x: number, y: number) => ({ x: sb.x + x * scale, y: sb.y + y * scale });
    const c = at(text.box.x + text.box.w / 2, text.box.y + text.box.h / 2);
    const corner = at(12, 1068);

    // The lyric first (the canvas takes taps once it drew), then a tap on the background: nothing selected.
    await expect(async () => {
      await stage.tap({ position: { x: c.x - sb.x, y: c.y - sb.y } });
      expect((await editor(page)).objectIds).toEqual([text.id]);
    }).toPass({ timeout: 15_000 });
    await stage.tap({ position: { x: corner.x - sb.x, y: corner.y - sb.y } });
    await expect.poll(async () => (await editor(page)).objectIds).toEqual([]);
    // A long press on it: still nothing.
    await finger(page, corner, corner, 800);
    await page.waitForTimeout(300);
    expect((await editor(page)).objectIds).toEqual([]);

    // A one-finger drag from it: a box select of what lies wholly inside, never the background. It starts at the
    // top-right corner: with OBJECT_LOCK_ON the top-left corner holds the background's padlock badge ("Unlock
    // background"), a 44 px button on a touch screen, which a finger there presses.
    const from = { x: 1914, y: 6 };
    const to = { x: 6, y: 1074 };
    const b = text.box;
    const inside = b.x >= to.x && b.y >= from.y && b.x + b.w <= from.x && b.y + b.h <= to.y;
    await finger(page, at(from.x, from.y), at(to.x, to.y));
    await expect.poll(async () => (await editor(page)).objectIds).toEqual(inside ? [text.id] : []);
    const now = (await editor(page)).draft!.sections[0]!.slides[0]!.objects;
    expect(now.find((o) => o.id === bg.id)!.box).toEqual(bg.box);
  } finally {
    await api.dispose();
    hub.kill();
  }
});

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`) under a finger: Lock from the docked Object panel by a tap; a one-finger
 * drag on the locked lyric leaves it where it is; its padlock badge is a 44 px touch target, and a tap on it unlocks
 * the lyric (still selected), which a finger drag then moves.
 */
test('a locked lyric stays put under a finger drag; a tap on its badge unlocks it', async ({ page }) => {
  const { hub, api, url } = await startHub(portOf('ipad-group', tabletSlot()));
  try {
    const made = await json<{ id: string }>(api.post('import/songselect', { data: { text: SONG } }));
    const p = await json<Pres>(api.get(`presentations/${made.id}`));
    const text = p.sections[0]!.slides[0]!.objects.find((o) => o.type === 'text')!;
    const lyric = async () =>
      (await editor(page)).draft!.sections[0]!.slides[0]!.objects.find((o) => o.id === text.id)!;

    await signInByTapping(page, url);
    await page.evaluate((id) => {
      location.hash = `#/edit/${id}`;
    }, p.id);
    const stage = page.locator('.canvasbox [data-stage-box]');
    await expect(stage).toBeVisible({ timeout: 20_000 });
    const sb = (await stage.boundingBox())!;
    const scale = sb.width / 1920;
    const c = {
      x: sb.x + (text.box.x + text.box.w / 2) * scale,
      y: sb.y + (text.box.y + text.box.h / 2) * scale,
    };
    await expect(async () => {
      await stage.tap({ position: { x: c.x - sb.x, y: c.y - sb.y } });
      expect((await editor(page)).objectIds).toEqual([text.id]);
    }).toPass({ timeout: 15_000 });

    // Lock is in the panel title row's Arrange menu (owner, 2026-12-25).
    const arrange = page
      .locator('[data-options-panel] .ed-object-title')
      .getByRole('button', { name: 'Arrange' });
    await expect(arrange).toBeVisible();
    await arrange.tap();
    const lock = page.getByRole('menuitem', { name: 'Lock', exact: true });
    await expect(lock).toBeVisible();
    await lock.tap();
    await expect.poll(async () => (await lyric()).lock).toBe('all');

    // A finger drag on it: nothing moves.
    await finger(page, c, { x: c.x - 150 * scale, y: c.y - 80 * scale });
    await page.waitForTimeout(300);
    expect((await lyric()).box).toEqual(text.box);

    // The badge: a 44 px target; a tap unlocks the lyric and keeps it selected.
    const badge = page.locator('button[data-user-lock-badge][aria-label="Unlock"]');
    await expect(badge).toHaveCount(1);
    const bb = (await badge.boundingBox())!;
    expect(Math.min(bb.width, bb.height)).toBeGreaterThanOrEqual(44);
    await badge.tap();
    await expect.poll(async () => (await lyric()).lock).toBeUndefined();
    expect((await editor(page)).objectIds).toEqual([text.id]);
    await expect(badge).toHaveCount(0);

    // Unlocked, a finger drag moves it.
    await finger(page, c, { x: c.x - 150 * scale, y: c.y - 80 * scale });
    await expect.poll(async () => (await lyric()).box.x).not.toBe(text.box.x);
  } finally {
    await api.dispose();
    hub.kill();
  }
});
