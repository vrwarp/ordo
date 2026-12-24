import { expect, test } from '@playwright/test';
import { HOTKEYS_ON, PRO7_KEEP_ON } from '../packages/domain/src/serviceOrder.ts';
import { pro7Type } from '../packages/importers/src/proto.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

/**
 * 0.16.0 SO-3: a ProPresenter song whose Chorus group has hot key C, imported through the import route, goes live;
 * pressing C on the operator jumps to the Chorus exactly when PRO7_KEEP_ON (the import keeps the key) and
 * HOTKEYS_ON (the key acts); otherwise C does nothing (0.15.0).
 */
const PORT = portOf('pro7-hotkeys');
const op = `http://op.localhost:${PORT}`;
const api = `http://localhost:${PORT}/api/v1`;

const rtf = (t: string) =>
  new TextEncoder().encode(
    `{\\rtf1\\ansi\\ansicpg1252\n{\\fonttbl\\f0\\fnil\\fcharset0 Helvetica;}\n\\pard\\qc\\f0\\fs120 ${t}}`,
  );
const cue = (id: string, text: string) => ({
  uuid: { string: id },
  isEnabled: true,
  actions: [
    {
      uuid: { string: `A-${id}` },
      type: 'ACTION_TYPE_PRESENTATION_SLIDE',
      isEnabled: true,
      slide: {
        presentation: {
          baseSlide: {
            size: { width: 1920, height: 1080 },
            elements: [
              {
                element: {
                  uuid: { string: `E-${id}` },
                  bounds: { origin: { x: 100, y: 100 }, size: { width: 1720, height: 800 } },
                  opacity: 1,
                  text: { rtfData: rtf(text) },
                },
              },
            ],
          },
        },
      },
    },
  ],
});
function song(): Buffer {
  const T = pro7Type('rv.data.Presentation');
  const obj = {
    uuid: { string: 'P-HOTKEYS' },
    name: 'Hot Key Song',
    cues: [cue('C-1', 'Verse line one'), cue('C-2', 'Verse line two'), cue('C-3', 'Chorus line')],
    cueGroups: [
      {
        group: { uuid: { string: 'G-V' }, name: 'Verse 1' },
        cueIdentifiers: [{ string: 'C-1' }, { string: 'C-2' }],
      },
      {
        group: { uuid: { string: 'G-C' }, name: 'Chorus', hotKey: { code: 'KEY_CODE_ANSI_C' } },
        cueIdentifiers: [{ string: 'C-3' }],
      },
    ],
  };
  return Buffer.from(T.encode(T.fromObject(obj)).finish());
}

test('a ProPresenter group hot key jumps to its section during a service (when on)', async ({ page }) => {
  test.setTimeout(90_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    expect((await page.request.post(`${api}/auth/pin`, { data: { pin: '246810' } })).ok()).toBe(true);
    const queued = await json<{ id: string }>(
      page.request.post(`${api}/import/pro7`, {
        multipart: {
          file: { name: 'Hot Key Song.pro', mimeType: 'application/octet-stream', buffer: song() },
        },
      }),
    );
    type Job = { state: string; log: string[]; result?: { presentationId?: string } };
    let job: Job | undefined;
    await expect
      .poll(
        async () => {
          job = await json<Job>(page.request.get(`${api}/jobs/${queued.id}`));
          return job.state;
        },
        { timeout: 60_000 },
      )
      .toMatch(/^(done|failed)$/);
    expect(job!.state, job!.log.join('\n')).toBe('done');
    const pid = job!.result!.presentationId!;
    const p = await json<{ sections: { label: string; hotKey?: string }[] }>(
      page.request.get(`${api}/presentations/${pid}`),
    );
    expect(p.sections.find((s) => s.label === 'Chorus')?.hotKey).toBe(PRO7_KEEP_ON ? 'C' : undefined);
    const pl = await json<{ id: string }>(
      page.request.post(`${api}/playlists`, {
        data: { name: 'Hot keys', items: [{ id: 'it', kind: 'presentation', presentationId: pid }] },
      }),
    );
    const live = await page.request.post(`${api}/live/events`, {
      data: { id: `hk-golive-${Date.now()}`, event: { k: 'goLive', playlistId: pl.id } },
    });
    expect(live.ok(), await live.text()).toBe(true);
    const liveSection = async () => {
      const st = await json<{ state: { live?: number; cues: { sectionLabel?: string }[] } }>(
        page.request.get(`${api}/live`),
      );
      return st.state.live === undefined ? undefined : st.state.cues[st.state.live]?.sectionLabel;
    };

    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByRole('button', { name: 'End service' })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await expect(page.locator('[data-playlist-item-index="0"]')).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Space');
    await expect.poll(liveSection).toBe('Verse 1');
    await page.keyboard.press('KeyC');
    if (PRO7_KEEP_ON && HOTKEYS_ON) await expect.poll(liveSection).toBe('Chorus');
    else {
      await page.waitForTimeout(800);
      expect(await liveSection()).toBe('Verse 1');
    }
    expect(errors).toEqual([]);
  } finally {
    hub.kill();
  }
});
