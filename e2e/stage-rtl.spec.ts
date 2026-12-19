import { expect, test } from '@playwright/test';
import { STAGE_RTL_ON } from '../packages/domain/src/serviceOrder.ts';
import { json, type OutputRec } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

/**
 * 0.16.0 SO-4: an English paragraph the slide marks right-to-left, ending with "!", on the stage screen: with
 * STAGE_RTL_ON its computed direction is rtl and the "!" glyph sits left of the first word (Range rects, no
 * screenshot); off it keeps ltr (0.15.0's `dir="auto"`, an English first strong character).
 */
const PORT = portOf('stage-rtl');
const api = `http://localhost:${PORT}/api/v1`;

test('an explicit right-to-left paragraph on the stage screen', async ({ page, context }) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const pres = await json<{ id: string }>(
      page.request.post(`${api}/presentations`, {
        data: {
          title: 'RTL check',
          kind: 'slides',
          sections: [
            {
              id: 'sec',
              label: 'Main',
              short: 'M',
              slides: [
                {
                  id: 'sl1',
                  lyricObjectId: 't1',
                  objects: [
                    {
                      id: 't1',
                      type: 'text',
                      box: { x: 100, y: 100, w: 1600, h: 300, rotation: 0 },
                      text: 'Hello world!',
                      paras: [{ rtl: true }],
                      style: {
                        fontFamily: 'Inter',
                        fontWeight: 600,
                        fontSizePx: 72,
                        color: { r: 255, g: 255, b: 255, a: 1 },
                        align: 'left',
                        valign: 'middle',
                        padding: 24,
                      },
                    },
                  ],
                },
              ],
            },
          ],
          arrangements: [],
        },
      }),
    );
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: { name: 'RTL', items: [{ id: 'it', kind: 'presentation', presentationId: pres.id }] },
      }),
    );
    for (const event of [
      { k: 'goLive', playlistId: pl.id },
      { k: 'go', cueIndex: 0, at: Date.now() },
    ]) {
      const r = await page.request.post(`${api}/live/events`, {
        data: { id: `rtl-${event.k}-${Date.now()}`, event },
      });
      expect(r.ok(), await r.text()).toBe(true);
    }
    const outs = await json<OutputRec[]>(page.request.get(`${api}/settings/outputs`));
    const st = outs.find((o) => o.kind === 'stage')!;
    const stage = await context.newPage();
    await stage.goto(
      `http://stage.localhost:${PORT}/?output=${encodeURIComponent(st.id)}&token=${encodeURIComponent(st.token ?? '')}&test=1`,
    );
    const para = stage.locator('.lyrics .para', { hasText: 'Hello world!' });
    await expect(para).toBeVisible({ timeout: 20_000 });
    const geo = await para.evaluate((el) => {
      const node = el.firstChild as Text;
      const r = (a: number, b: number) => {
        const range = document.createRange();
        range.setStart(node, a);
        range.setEnd(node, b);
        return range.getBoundingClientRect();
      };
      const t = node.data;
      return {
        dir: getComputedStyle(el).direction,
        bang: r(t.length - 1, t.length).left,
        hello: r(0, 5).left,
      };
    });
    expect(geo.dir).toBe(STAGE_RTL_ON ? 'rtl' : 'ltr');
    if (STAGE_RTL_ON) expect(geo.bang).toBeLessThan(geo.hello);
    else expect(geo.bang).toBeGreaterThan(geo.hello);
  } finally {
    hub.kill();
  }
});
