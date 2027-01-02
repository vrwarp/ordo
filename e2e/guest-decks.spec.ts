import { expect, test } from '@playwright/test';
import { DEFAULT_LOOK } from '../apps/operator/src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../apps/operator/src/views/editor/ops/layouts.ts';
import { closeContextsAfterEach } from './contexts.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

closeContextsAfterEach(test);

const PORT = portOf('guest-decks', 0);
const DECKS = `http://decks.localhost:${PORT}`;
const EDIT_PIN = '018642';

test('Guest Decks & Bridges: admin gate, local guest deck, claim (B2), drop-off (B1/B3), edit-pass & fork (B4/G4), room pairing (B5)', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const api = await hubApi(PORT);

    // 1. Default off: sign-in screen shows "Open with presentation code", NOT "Continue as guest".
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestPage = await guestCtx.newPage();
    await guestPage.goto(`${DECKS}/`);
    await expect(guestPage.locator('[data-pair-open]')).toBeVisible();
    await expect(guestPage.locator('[data-guest-decks]')).toHaveCount(0);

    // 2. Admin enables Guest Decks in settings -> sign-in screen now shows "Continue as guest".
    const booth = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await login(booth, `http://op.localhost:${PORT}`);
    await booth.evaluate(() => {
      location.hash = '#/settings/decks';
    });
    const allow = booth.getByRole('checkbox', { name: 'Allow guests to use Decks without signing in' });
    const saved = async () => (await (await api.get('settings/guests')).json()).enabled;
    await expect(allow).not.toBeChecked();
    await allow.click();
    await expect.poll(saved).toBe(true);
    await expect(allow).toBeEnabled();
    await expect(allow).toBeChecked();
    // It can be turned off again, follows a change made elsewhere, and reads the same after a reload.
    await allow.click();
    await expect.poll(saved).toBe(false);
    await expect(allow).not.toBeChecked();
    expect((await api.put('settings/guests', { data: { enabled: true } })).ok()).toBe(true);
    await expect(allow).toBeChecked();
    await booth.reload();
    await expect(allow).toBeChecked({ timeout: 20_000 });
    await guestPage.reload();
    await expect(guestPage.locator('[data-guest-decks]')).toBeVisible();

    // 3. Enter Guest Mode (G1/G2): banner visible, create local deck without hitting hub /presentations.
    let hubPresentationWrites = 0;
    guestPage.on('request', (req) => {
      if (req.url().includes('/api/v1/presentations') && req.method() !== 'GET') hubPresentationWrites++;
    });
    await guestPage.locator('[data-guest-decks]').click();
    await expect(guestPage.locator('[data-guest-banner]')).toBeVisible();
    await expect(guestPage.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();

    await guestPage.getByRole('button', { name: /^Sermon/ }).click();
    await guestPage.getByRole('button', { name: 'Create deck' }).click();
    const titleInput = guestPage.getByLabel('Deck title');
    await expect(titleInput).toBeVisible();
    await titleInput.fill('Guest Sermon Draft');
    // Wait for local autosave, then return to Decks home
    await expect(guestPage.getByRole('button', { name: 'Saved' })).toBeVisible({ timeout: 10_000 });
    expect(hubPresentationWrites).toBe(0);
    await guestPage.getByRole('link', { name: 'Decks home' }).click();
    await expect(guestPage.locator('[data-guest-banner]')).toBeVisible();

    // 4. Bridge B2 (Account Claim): click "Sign in", authenticate, ClaimDialog appears unchecked by default.
    await guestPage.locator('[data-guest-signin]').click();
    await guestPage.locator('input.pin').fill(EDIT_PIN);
    await guestPage.getByRole('button', { name: 'OK' }).click();
    await expect(guestPage.locator('[data-claim-dialog]')).toBeVisible();
    const firstCheckbox = guestPage.locator('[data-claim-dialog] input[type="checkbox"]').first();
    await expect(firstCheckbox).not.toBeChecked();
    await firstCheckbox.check();
    await guestPage.locator('[data-claim-import]').click();
    await expect(guestPage.locator('[data-claim-dialog]')).toHaveCount(0);
    await expect
      .poll(async () => {
        const list = (await (await api.get('presentations')).json()) as { title: string }[];
        return list.some((d) => d.title === 'Guest Sermon Draft');
      })
      .toBe(true);

    // 5. Bridge B1 & B3 (Drop-off Intake & Proposed Revision):
    const dropRes = await api.post('dropoffs', { data: { title: 'Sunday Guest Speaker', days: 7 } });
    expect(dropRes.ok()).toBe(true);
    const dropLink = (await dropRes.json()) as { id: string; secret: string };

    const speakerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const speakerPage = await speakerCtx.newPage();
    await speakerPage.goto(`${DECKS}/#/dropoff/${dropLink.id}.${dropLink.secret}`);
    await expect(speakerPage.locator('[data-dropoff-page]')).toBeVisible();
    await speakerPage.locator('[data-dropoff-name]').fill('Pastor Kim');
    await speakerPage.locator('[data-dropoff-title]').fill('Grace & Hope');
    await speakerPage.locator('[data-dropoff-slides]').fill('Grace & Hope\n---\nJohn 3:16');
    await speakerPage.locator('[data-dropoff-submit]').click();
    await expect(speakerPage.locator('[data-dropoff-sent]')).toBeVisible();

    // Update submission (B3)
    await speakerPage
      .locator('[data-dropoff-slides]')
      .fill('Grace & Hope (Rev 2)\n---\nJohn 3:16\n---\nAmen');
    await speakerPage.locator('[data-dropoff-update]').click();
    await expect(speakerPage.locator('[data-dropoff-sent]')).toContainText('revision 2');

    // Trusted user accepts in DropoffInbox
    await guestPage.locator('[data-dropoff-open]').click();
    await expect(guestPage.locator('[data-dropoff-inbox]')).toBeVisible();
    // Look at the slides first. The guest sends once more meanwhile: that version is shown before it can be accepted.
    await guestPage.locator('[data-look-submission]').click();
    await expect(guestPage.locator('[data-review-slide]')).toHaveCount(3);
    await expect(guestPage.getByRole('img', { name: 'Slide 1. Grace & Hope (Rev 2)' })).toBeVisible();
    await speakerPage.locator('[data-dropoff-slides]').fill('Grace & Hope (Rev 3)\n---\nJohn 3:16');
    await speakerPage.locator('[data-dropoff-update]').click();
    await expect(speakerPage.locator('[data-dropoff-sent]')).toContainText('revision 3');
    await guestPage.locator('[data-review-accept]').click();
    await expect(guestPage.locator('[data-review-problem]')).toContainText('Pastor Kim sent a newer version');
    await expect(guestPage.locator('[data-review-slide]')).toHaveCount(2);
    await expect(guestPage.getByRole('img', { name: 'Slide 1. Grace & Hope (Rev 3)' })).toBeVisible();
    await expect(guestPage.locator('[data-review-problem]')).toBeInViewport();
    await guestPage.locator('[data-review-accept]').click();
    await expect(guestPage.locator('[data-dropoff-inbox]')).toBeVisible();
    await expect
      .poll(async () => {
        const list = (await (await api.get('presentations')).json()) as { title: string }[];
        return list.some((d) => d.title === 'Grace & Hope');
      })
      .toBe(true);

    // 6. Bridge B4 (Guest Edit Pass) & G4 (Shared-Link Fork):
    const allDecks = (await (await api.get('presentations')).json()) as { id: string; title: string }[];
    const graceDeck = allDecks.find((d) => d.title === 'Grace & Hope')!;
    const withBlank = await (await api.get(`presentations/${graceDeck.id}`)).json();
    // A second text box on the second slide.
    const verse = withBlank.sections[0].slides[1].objects.find((o: { type: string }) => o.type === 'text');
    withBlank.sections[0].slides[1].objects.push({
      ...verse,
      id: crypto.randomUUID(),
      text: 'Placeholder points',
      box: { x: 200, y: 800, w: 1500, h: 200, rotation: 0 },
    });
    // A third slide, white and with no text box.
    withBlank.sections[0].slides.push({
      id: crypto.randomUUID(),
      objects: [
        {
          id: crypto.randomUUID(),
          type: 'shape',
          shape: 'rect',
          box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
          fill: { r: 255, g: 255, b: 255, a: 1 },
          opacity: 1,
          radius: 0,
          origin: { src: 'ordo', role: 'bg' },
        },
      ],
    });
    expect((await api.put(`presentations/${graceDeck.id}`, { data: withBlank })).ok()).toBe(true);
    const linkRes = await api.post(`presentations/${graceDeck.id}/links`, {
      data: { can: 'edit', notes: false, days: 7 },
    });
    expect(linkRes.ok()).toBe(true);
    const editLink = (await linkRes.json()) as { id: string; secret: string };

    const collabCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const collabPage = await collabCtx.newPage();
    await collabPage.goto(`${DECKS}/#/shared/${editLink.id}.${editLink.secret}`);
    await expect(collabPage.locator('[data-shared]')).toBeVisible();
    await expect(collabPage.locator('[data-guest-edit-pass]')).toBeVisible();
    await collabPage.locator('[data-guest-edit-slide="1"]').click();
    await collabPage.locator('[data-guest-edit-name]').fill('Guest Editor');
    await collabPage.locator('[data-guest-edit-text]').fill('Grace & Hope (Polished by Guest)');
    await collabPage.locator('[data-guest-save-slide]').click();
    await expect(collabPage.locator('[data-guest-slide-editor]')).toHaveCount(0);
    // Only the words changed: the box is the one the deck had.
    const edited = (await (await api.get(`presentations/${graceDeck.id}`)).json()) as {
      sections: { slides: { objects: { id: string; text?: string }[] }[] }[];
    };
    const was = (graceDeck as unknown as typeof edited).sections[0]!.slides[0]!.objects;
    expect(edited.sections[0]!.slides[0]!.objects).toEqual([
      { ...was[0]!, text: 'Grace & Hope (Polished by Guest)' },
    ]);

    // Every text box of a slide is offered with its words, and each goes back to its own.
    await collabPage.locator('[data-guest-edit-slide="2"]').click();
    const boxes = collabPage.locator('[data-guest-edit-text]');
    await expect(boxes).toHaveCount(2);
    await expect(boxes.nth(0)).toHaveValue('John 3:16');
    await expect(boxes.nth(1)).toHaveValue('Placeholder points');
    await boxes.nth(1).fill('Placeholder points, changed');
    await collabPage.locator('[data-guest-save-slide]').click();
    await expect(collabPage.locator('[data-guest-slide-editor]')).toHaveCount(0);
    await expect(collabPage.locator('#slide-2 img')).toHaveAttribute(
      'alt',
      /John 3:16.*Placeholder points, changed/,
    );

    // Words on the slide without a text box can be read there: dark on its white.
    const third = collabPage.locator('#slide-3 img');
    const darkest = () =>
      third.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const { data } = g.getImageData(0, 0, c.width, c.height);
        let least = 255;
        for (let i = 0; i < data.length; i += 4) least = Math.min(least, data[i]!);
        return least;
      });
    // A slide is drawn once it is near the window.
    await collabPage.locator('#slide-3').scrollIntoViewIfNeeded();
    await expect.poll(darkest).toBeGreaterThan(240);
    await collabPage.locator('[data-guest-edit-slide="3"]').click();
    await collabPage.locator('[data-guest-edit-text]').fill('Placeholder words');
    await collabPage.locator('[data-guest-save-slide]').click();
    await expect(collabPage.locator('[data-guest-slide-editor]')).toHaveCount(0);
    await expect(third).toHaveAttribute('alt', /Placeholder words/);
    // Read again while the new picture takes the old one's place.
    await expect(async () => expect(await darkest()).toBeLessThan(100)).toPass({ timeout: 15_000 });

    // Fork into Guest Decks (G4)
    await collabPage.getByRole('button', { name: 'Open local copy in Guest Decks' }).click();
    await expect(collabPage.locator('[data-guest-mode="1"]')).toBeVisible();
    await expect(collabPage.getByLabel('Deck title')).toHaveValue(/Grace & Hope/);

    // 7. Bridge B5 (Ephemeral "Present on Another Computer" Pairing):
    const pairRes = await api.post(`presentations/${graceDeck.id}/pair`, { data: {} });
    expect(pairRes.ok()).toBe(true);
    const paired = (await pairRes.json()) as { id: string; code: string };

    const roomCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const roomPage = await roomCtx.newPage();
    await roomPage.goto(`${DECKS}/#/pair`);
    await expect(roomPage.locator('[data-pair-entry]')).toBeVisible();
    await roomPage.locator('[data-pair-code-input]').fill(paired.code);
    await roomPage.locator('[data-pair-submit]').click();
    await expect(roomPage.locator('[data-pair-presenting]')).toBeVisible();
    await expect(roomPage.locator('canvas#out')).toBeVisible();

    // Trusted speaker disconnects -> room PC wipes cleanly back to entry screen with message
    const delPair = await api.delete(`pair/${paired.id}`);
    expect(delPair.ok()).toBe(true);
    await expect(roomPage.locator('[data-pair-entry]')).toBeVisible({ timeout: 10_000 });
    await expect(roomPage.locator('[data-pair-error]')).toBeVisible();

    // "End" on the room computer ends the session on the hub too.
    const again = (await (await api.post(`presentations/${graceDeck.id}/pair`, { data: {} })).json()) as {
      code: string;
    };
    await roomPage.locator('[data-pair-code-input]').fill(again.code);
    await roomPage.locator('[data-pair-submit]').click();
    await expect(roomPage.locator('[data-pair-presenting]')).toBeVisible();
    await roomPage.mouse.move(640, 400);
    await roomPage.getByRole('button', { name: 'End', exact: true }).click();
    await expect.poll(async () => (await (await api.get('pair/active')).json()) as unknown[]).toEqual([]);
  } finally {
    hub.kill();
  }
});

test('a guest sends the pictures of a deck: they are seen in the review, and come into the library with it', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(portOf('guest-decks', 1));
  await hub.start();
  try {
    const decks = `http://decks.localhost:${portOf('guest-decks', 1)}`;
    const api = await hubApi(portOf('guest-decks', 1));
    expect((await api.put('settings/guests', { data: { enabled: true } })).ok()).toBe(true);
    const link = (await (await api.post('dropoffs', { data: { title: 'Sunday' } })).json()) as {
      id: string;
      secret: string;
    };

    // The guest's own deck, with a picture of one colour that takes several requests to send.
    const guest = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await guest.goto(`${decks}/`);
    await guest.locator('[data-guest-decks]').click();
    await guest.getByRole('button', { name: /^Sermon/ }).click();
    await guest.getByRole('button', { name: 'Create deck' }).click();
    await guest.getByLabel('Deck title').fill('With a picture');
    await guest.evaluate(async () => {
      const c = new OffscreenCanvas(1600, 900);
      const g = c.getContext('2d')!;
      const px = g.createImageData(1600, 900);
      for (let i = 0; i < px.data.length; i += 4)
        px.data.set([215 + Math.random() * 40, Math.random() * 40, Math.random() * 40, 255], i);
      g.putImageData(px, 0, 0);
      const dt = new DataTransfer();
      dt.items.add(new File([await c.convertToBlob()], 'hall.png', { type: 'image/png' }));
      const el = document.querySelector('.canvasbox')!;
      const { x, y, width, height } = el.getBoundingClientRect();
      const at = { clientX: x + width / 2, clientY: y + height / 2 };
      for (const t of ['dragover', 'drop'])
        el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
    });
    await expect(guest.getByRole('button', { name: 'Saved' })).toBeVisible({ timeout: 10_000 });
    const pictures = () => guest.locator('[data-dropoff-pictures]');
    await expect(async () => {
      await guest.goto(`${decks}/#/dropoff/${link.id}.${link.secret}`);
      await guest.reload();
      await expect(pictures()).toHaveText('The picture of this deck is sent too.', { timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    let pieces = 0;
    guest.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().includes('/pictures/')) pieces++;
    });
    await guest.locator('[data-dropoff-name]').fill('Kim');
    await guest.locator('[data-dropoff-submit]').click();
    await expect(guest.locator('[data-dropoff-sent]')).toBeVisible({ timeout: 30_000 });
    await expect(guest.locator('[data-dropoff-sent]')).not.toContainText('not sent');
    expect(pieces).toBeGreaterThan(3);

    // Whoever looks at it sees the picture on its slide, before it is in the library.
    const team = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await team.goto(`${decks}/`);
    await team.locator('input.pin').fill(EDIT_PIN);
    await team.getByRole('button', { name: 'OK' }).click();
    await team.locator('[data-dropoff-open]').click();
    await team.locator('[data-look-submission]').click();
    const slide = team.locator('[data-review-slide="1"] img');
    await expect(slide).toBeVisible();
    const reddish = () =>
      slide.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        const c = new OffscreenCanvas(64, 36);
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0, 64, 36);
        const { data } = g.getImageData(0, 0, 64, 36);
        let n = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i]! > 180 && data[i + 1]! < 70 && data[i + 2]! < 70) n++;
        return n / (64 * 36);
      });
    await expect.poll(reddish).toBeGreaterThan(0.05);
    await expect(team.locator('[data-review-remark]')).toHaveCount(0);
    type Item = { id: string; name: string; state: string };
    const media = async () => (await (await api.get('media')).json()) as Item[];
    expect(await media()).toEqual([]);
    if (process.env.SHOTS) await team.screenshot({ path: `${process.env.SHOTS}/review.png` });

    await team.locator('[data-review-accept]').click();
    await expect(team.locator('[data-submission-review]')).toHaveCount(0);
    await expect.poll(async () => (await media()).map((m) => m.state)).toEqual(['ready']);
    const [hall] = await media();
    const list = (await (await api.get('presentations')).json()) as { id: string; title: string }[];
    const deck = await (
      await api.get(`presentations/${list.find((d) => d.title === 'With a picture')!.id}`)
    ).text();
    expect(deck).toContain(hall!.id);
  } finally {
    hub.kill();
  }
});

test('a room computer that is signed in takes a presentation code, and the speaker’s box for it is a dialog like the others', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const hub = HubProcess.fresh(PORT);
  await hub.start();
  try {
    const api = await hubApi(PORT);
    const made = await api.post('presentations', {
      data: {
        title: 'Placeholder deck',
        kind: 'slides',
        meta: { tags: [], look: DEFAULT_LOOK },
        sections: [
          {
            id: 's',
            label: '',
            short: '',
            slides: [
              layoutSlide('title', DEFAULT_LOOK, { title: 'Placeholder title', subtitle: 'Placeholder one' }),
              layoutSlide('title', DEFAULT_LOOK, { title: 'Placeholder title', subtitle: 'Placeholder two' }),
            ],
          },
        ],
        arrangements: [],
        archived: false,
      },
    });
    expect(made.ok(), await made.text()).toBe(true);
    const deck = (await made.json()) as { id: string };

    const signedIn = async (name: string) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx.addInitScript((n) => {
        localStorage.setItem('ordo.test', '1');
        localStorage.setItem('ordo.myName', n);
      }, name);
      const page = await ctx.newPage();
      await page.goto(`${DECKS}/`);
      await page.locator('input.pin').fill(EDIT_PIN);
      await page.getByRole('button', { name: 'OK' }).click();
      await expect(page.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
      return page;
    };

    // The speaker's box: the keyboard is in it, and Escape and Back close it and nothing else.
    const speaker = await signedIn('Speaker');
    const go = (hash: string) =>
      speaker.evaluate((h) => {
        location.hash = h;
      }, hash);
    const edit = `#/edit/${deck.id}`;
    await go(edit);
    const arrow = speaker.getByRole('button', { name: 'Where to present' });
    const box = speaker.getByRole('dialog', { name: 'Present on another computer' });
    const open = async () => {
      await arrow.click();
      await speaker.getByRole('menuitem', { name: 'Present on another computer (code)…' }).click();
      await expect(box.locator('[data-pair-dialog]')).toBeVisible();
    };
    const keysInBox = () => box.evaluate((el) => el.contains(document.activeElement));
    await open();
    await expect.poll(keysInBox).toBe(true);
    for (let i = 0; i < 4; i++) {
      await speaker.keyboard.press('Tab');
      expect(await keysInBox()).toBe(true);
    }
    await speaker.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    await expect(arrow).toBeFocused();
    await expect(speaker).toHaveURL(`${DECKS}/${edit}`);

    await open();
    await speaker.goBack();
    await expect(box).toHaveCount(0);
    await expect(speaker).toHaveURL(`${DECKS}/${edit}`);
    await expect(arrow).toBeVisible();

    // It doesn't stay over another page, nor come back with the first one.
    await open();
    await go('#/import');
    await expect(speaker.getByRole('heading', { name: 'Import decks' })).toBeVisible();
    await expect(box).toHaveCount(0);
    await go(edit);
    await expect(arrow).toBeVisible();
    await expect(box).toHaveCount(0);

    await open();
    await box.locator('[data-pair-mint]').click();
    const code = (await box.locator('[data-pair-code-display] strong').textContent())!.trim();
    expect(code).toMatch(/^\d{6}$/);

    // The room computer is signed in: the button is on its home, on a small phone's width too.
    const room = await signedIn('Room');
    const enter = room.getByRole('link', { name: 'Open with presentation code' });
    await room.setViewportSize({ width: 360, height: 740 });
    await expect(enter).toBeInViewport();
    const at = (await enter.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(360);
    await room.setViewportSize({ width: 1280, height: 800 });
    await enter.click();
    await expect(room.locator('[data-pair-entry]')).toBeVisible();

    // The way back is Decks, still signed in.
    await room.getByRole('link', { name: 'Back to Decks' }).click();
    await expect(room.getByRole('searchbox', { name: 'Search decks' })).toBeVisible();
    await expect(room.locator('input.pin')).toHaveCount(0);

    // The code opens the show there, and the speaker's box gives way to the presenter view, which stays.
    await enter.click();
    await room.locator('[data-pair-code-input]').fill(code);
    await room.locator('[data-pair-submit]').click();
    await expect(room.locator('[data-pair-presenting]')).toBeVisible();
    await expect(speaker.locator('.presenter')).toBeVisible();
    await expect(box).toHaveCount(0);
    await expect(speaker.locator('[data-count]')).toHaveText('1 / 2');
    await speaker.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(speaker.locator('[data-count]')).toHaveText('2 / 2');
    await expect(speaker).toHaveURL(`${DECKS}/#/present/${deck.id}`);

    await speaker.getByRole('button', { name: 'End show' }).click();
    await expect(arrow).toBeVisible();
    await expect(box).toHaveCount(0);
    await expect(room.locator('[data-pair-entry]')).toBeVisible({ timeout: 10_000 });
  } finally {
    hub.kill();
  }
});
