import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { startPretendGoogle } from '../../apps/hub/test/pretend-google.ts';
import { HubProcess } from '../hubproc.ts';
import { portOf } from '../ports.ts';
import { layoutChecks, phoneSlot } from './phonehelpers.ts';

/**
 * A musician (Booth: view; design/28 §17.10) reads the plan, the words and the slides, on a phone and on a computer, and
 * finds nothing that changes them.
 */
const SHOTS = process.env.ORDO_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-musician-${name}.png` });
};
const who = (name: string) => ({ sub: `sub-${name}`, email: `${name.toLowerCase()}@example.org`, name });

async function ask<T>(
  page: Page,
  method: string,
  path: string,
  data?: unknown,
): Promise<{ status: number; body: T }> {
  return page.evaluate(
    async ({ method, path, data }) => {
      const r = await fetch(`/api/v1/${path}`, {
        method,
        headers: {
          'x-ordo': '1',
          'x-ordo-app': 'booth',
          ...(data === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : undefined };
    },
    { method, path, data },
  );
}
/** A context of this project is a phone's unless it says otherwise. */
const size = { width: 1280, height: 800 };
const PC = { viewport: size, screen: size, isMobile: false, hasTouch: false };
const SONG = `Amazing Grace

Verse 1
Amazing grace how sweet the sound
That saved a wretch like me

CCLI Song # 1234567
John Newton
`;

test('a musician reads the plan and the words, and can change nothing', async ({ browser }) => {
  test.setTimeout(120_000);
  const at = phoneSlot() * 2;
  const port = portOf('phone-musician', at);
  const booth = `http://localhost:${port}`;
  const google = await startPretendGoogle(portOf('phone-musician', at + 1));
  const hub = HubProcess.fresh(port);
  Object.assign(hub.env, google.env, { ORDO_ADMIN_EMAILS: who('Ruth').email });
  await hub.start();
  const signIn = async (ctx: BrowserContext, name: string) => {
    google.person = who(name);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(booth);
    await page.locator('[data-google]').click();
    await expect(page.locator('[data-google]')).toHaveCount(0);
    await expect(page.locator('nav').first()).toBeVisible();
    return page;
  };
  try {
    const ruth = await signIn(await browser.newContext(PC), 'Ruth');
    const song = await ask<{ id: string }>(ruth, 'POST', 'import/songselect', { text: SONG });
    expect(song.status, JSON.stringify(song.body)).toBeLessThan(300);
    const plan = await ask<{ id: string }>(ruth, 'POST', 'playlists', {
      name: 'Next service',
      serviceDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      serviceTime: '10:00',
      items: [{ id: 'i1', kind: 'presentation', presentationId: song.body.id }],
    });
    expect(plan.status, JSON.stringify(plan.body)).toBeLessThan(300);
    const invited = await ask(ruth, 'POST', 'invitations', {
      kind: 'address',
      email: who('Sam').email,
      decks: false,
      booth: 'view',
      admin: false,
      teams: [],
    });
    expect(invited.status, JSON.stringify(invited.body)).toBeLessThan(300);

    const reads = async (p: Page, on: string) => {
      await p.goto(`${booth}/#/playlists/${plan.body.id}`);
      await expect(p.locator('[data-compact-plan] .compact-items > li')).toHaveCount(1);
      await expect(p.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
      await expect(p.getByRole('button', { name: 'Plan settings' })).toHaveCount(0);
      await shot(p, `plan-${on}`);
      await p.locator('[data-compact-plan] .compact-items a').click();
      await expect(p.locator('[data-compact-view="words"]')).toContainText('how sweet the sound');
      await expect(p.getByRole('link', { name: 'Edit words' })).toHaveCount(0);
      await shot(p, `words-${on}`);
      // A link to the words' editor shows the words.
      await p.goto(`${booth}/#/edit/${song.body.id}`);
      await expect(p.locator('[data-compact-view="words"]')).toBeVisible();
      await expect(p.locator('[data-words-page]')).toHaveCount(0);
      const put = await ask(p, 'PUT', `playlists/${plan.body.id}`, { name: 'Mine', items: [] });
      expect(put.status).toBe(403);
    };
    const phone = await signIn(await browser.newContext(test.info().project.use), 'Sam');
    await reads(phone, 'phone');
    expect(await layoutChecks(phone, 'the words')).toEqual([]);
    const pc = await signIn(await browser.newContext(PC), 'Sam');
    await reads(pc, 'computer');
  } finally {
    hub.kill();
    await google.close();
  }
});
