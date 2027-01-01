import { execFileSync } from 'node:child_process';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CHROMIUM_ARGS } from './chromiumargs.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

/**
 * A slide's own sound in Decks (design/31 W5): put in from Insert, seen on the slide, and heard when presented. What the
 * slides' page sends to the loudspeakers is measured: its level and its pitch. The browser has its everyday rule that a
 * page is silent until somebody clicks, which the other specs switch off.
 */
test.use({
  launchOptions: {
    args: [
      ...CHROMIUM_ARGS.filter((a) => !a.startsWith('--autoplay-policy')),
      '--autoplay-policy=document-user-activation-required',
    ],
  },
});

const PORT = portOf('decks-sound', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const EDIT_PIN = '018642';
const PITCH = 440;

type Heard = { peak: number; hz: number };

/**
 * What the slides' page plays, told by the page itself: Playwright's `evaluate` counts as a click of the person, and would
 * let a blocked sound through.
 */
async function listen(ctx: BrowserContext): Promise<() => Heard> {
  await ctx.addInitScript(() => {
    if (!location.pathname.startsWith('/output')) return;
    const taps: AnalyserNode[] = [];
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
      if (a[0] instanceof AudioDestinationNode) {
        const tap = new AnalyserNode(this.context, { fftSize: 8192, smoothingTimeConstant: 0 });
        connect.call(this, tap);
        taps.push(tap);
      }
      return connect.apply(this, a);
    } as typeof AudioNode.prototype.connect;
    setInterval(() => {
      const tap = taps.at(-1);
      if (!tap) return;
      const wave = new Float32Array(tap.fftSize);
      tap.getFloatTimeDomainData(wave);
      const pitches = new Float32Array(tap.frequencyBinCount);
      tap.getFloatFrequencyData(pitches);
      const hz = (pitches.indexOf(Math.max(...pitches)) * tap.context.sampleRate) / tap.fftSize;
      console.debug(`HEARD ${JSON.stringify({ peak: Math.max(...wave.map(Math.abs)), hz })}`);
    }, 100);
  });
  let last: Heard = { peak: 0, hz: 0 };
  ctx.on('console', (m) => {
    if (m.text().startsWith('HEARD ')) last = JSON.parse(m.text().slice(6)) as Heard;
  });
  return () => last;
}

const menu = async (page: Page, name: string, item: string) => {
  await page.locator('.gs-menu', { hasText: name }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};

test('a sound from Insert is on the slide and is heard when presented, by itself and on a click', async ({
  browser,
}, info) => {
  test.setTimeout(240_000);
  const tone = info.outputPath('walk in.mp3');
  execFileSync('ffmpeg', [
    ...['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${PITCH}:duration=60`, tone],
  ]);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const heard = await listen(ctx);
    const plays = (why: string) =>
      expect
        .poll(() => heard().peak > 0.02 && Math.abs(heard().hz - PITCH) < 15, {
          message: why,
          timeout: 20_000,
        })
        .toBe(true);
    const silent = (why: string) =>
      expect.poll(() => heard().peak, { message: why, timeout: 10_000 }).toBeLessThan(0.001);
    const page = await ctx.newPage();
    await page.addInitScript(() => localStorage.setItem('ordo.myName', 'Maria'));
    await page.goto(`${DECKS}/`);
    await page.locator('input.pin').fill(EDIT_PIN);
    await page.getByRole('button', { name: 'OK' }).click();
    await page
      .getByRole('button', { name: /^Blank/ })
      .first()
      .click();
    await expect(page.getByLabel('Deck title')).toBeVisible();
    await page.getByRole('button', { name: 'New slide', exact: true }).click();
    await page.getByRole('button', { name: 'Title and points' }).click();
    await expect(page.locator('.ed-slide-card')).toHaveCount(2);
    await page.locator('.ed-slide-card').first().click();

    // ---- Insert > Sound…: the picker, then the slide's Sound section with its options.
    const speaker = page.locator('[data-slide-sound]');
    const section = page.locator('[data-ed-section="sound"]');
    await expect(speaker).toHaveCount(0);
    await menu(page, 'Insert', 'Sound…');
    const picker = page.getByRole('dialog', { name: 'Slide sound' });
    await picker.locator('input[type=file]').setInputFiles(tone);
    await picker.getByRole('button', { name: /walk in/ }).click({ timeout: 60_000 });
    await expect(picker).toHaveCount(0);
    await expect(section.getByLabel('Start')).toBeInViewport();
    await expect(section).toContainText('walk in');
    await expect(speaker).toHaveCount(1);
    await expect(speaker).toHaveAccessibleName('Plays a sound: walk in');
    // Presented before the hub is done with the file it would be silent, which the section says.
    await expect(section.getByRole('status')).toHaveCount(0, { timeout: 60_000 });
    // One step back takes it off, and one forward puts it back.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(speaker).toHaveCount(0);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(speaker).toHaveCount(1);
    // With a sound there already: straight to its options; the speaker on the slide goes there too.
    await page.getByRole('button', { name: 'Close panel' }).click();
    await menu(page, 'Insert', 'Sound…');
    await expect(section).toBeVisible();
    await expect(picker).toHaveCount(0);
    await page.getByRole('button', { name: 'Close panel' }).click();
    await speaker.click();
    await expect(section).toBeInViewport();

    // ---- On this screen: heard from the click on Present, gone on the next slide, back with the slide, over with the show.
    await page.getByRole('button', { name: 'Present', exact: true }).click();
    await plays('as the slide comes up');
    await page.keyboard.press('PageDown');
    await silent('on the next slide');
    await page.keyboard.press('PageUp');
    await plays('back on its slide');
    await page.keyboard.press('Escape');
    await expect(page.locator('.show-here')).toHaveCount(0);

    // ---- On click: Next plays it, and the Next after that goes on.
    await page.locator('.ed-slide-card').first().click();
    await section.getByLabel('Start').click();
    await page.getByRole('option', { name: /^On click/ }).click();
    const inWindow = async () => {
      const opened = ctx.waitForEvent('page');
      await page.getByRole('button', { name: 'Where to present' }).click();
      await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
      return opened;
    };
    const slides = await inWindow();
    const count = page.locator('[data-count]');
    const next = page.getByRole('button', { name: 'Next', exact: true });
    await expect(page.locator('[data-sound-waits]')).toBeVisible();
    await silent('until the click');
    await next.click();
    await plays('on the click');
    await expect(page.locator('[data-sound-waits]')).toHaveCount(0);
    await expect(count).toHaveText(/^1 \//);
    await next.click();
    await silent('on the next slide');
    await expect(count).toHaveText(/^2 \//);

    // ---- The slides' window is loaded again: nobody has clicked it, so the browser keeps it silent, and both say so.
    await page.keyboard.press('PageUp');
    await next.click();
    await plays('again');
    await slides.reload();
    const prompt = slides.getByRole('button', { name: /^The browser blocked the sound/ });
    // Nothing is asked of the slides' page before this: a look at it by Playwright would count as the click.
    await expect(page.locator('[data-sound-blocked]')).toBeVisible({ timeout: 20_000 });
    await silent('blocked');
    await expect(prompt).toBeVisible();
    await prompt.click();
    await plays('after the click');
    await expect(prompt).toHaveCount(0);
    await expect(page.locator('[data-sound-blocked]')).toHaveCount(0);
    await expect(count).toHaveText(/^1 \//);
    const closed = slides.waitForEvent('close');
    await page.getByRole('button', { name: 'End show' }).click();
    await closed;
  } finally {
    hub.kill();
  }
});
