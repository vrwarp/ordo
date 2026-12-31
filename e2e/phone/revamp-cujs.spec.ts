import { type Browser, expect, type Page, test } from '@playwright/test';
import { portOf } from '../ports.ts';
import { layoutChecks, phoneSlot, signInPhone, startPhoneHub, watchRefusals } from './phonehelpers.ts';

/**
 * Mobile UX Revamp CUJs (everyday + rare/load-bearing "don't open a laptop" flows):
 * - M1/M6: Plans search, + New plan creation, single-row inline Plan Edit
 * - M2/M4: Rehearsal Viewer (Aa text size, Prev/Next item in plan) + Thumb-Zone Look Preview
 * - R1/R2: Library visual filters + "+ New song" quick-paste → Focused Words Editor + 2-line wrap meter
 * - R3: Sermon Presenter View (16:9 + speaker notes) → zero-canvas Light Deck Editor (text, notes, hide, + text slide)
 * - R4: Pre-service Loop & Announcements Manager (44px toggle switch + cadence) + 3-col Media Grid upload
 * - R5: More & Offline Hub (Pending drafts queue + Rehearsal & Display switches)
 */

const songText = (title: string, author: string) => `${title}
${author}

Chorus
Bless the Lord, O my soul
O my soul
Worship His holy name

Verse 1
The sun comes up, it's a new day dawning
It's time to sing Your song again
`;

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

// Minimal valid 1x1 PNG buffer for Camera Roll upload E2E verification.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function phone(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext(test.info().project.use)).newPage();
  page.setDefaultTimeout(12_000);
  return page;
}

test('Mobile UX Revamp CUJs: Plans, Rehearsal, Sermon Deck Editor, Loop Manager, Library Paste, Media Grid & More Hub', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const { hub, api, url } = await startPhoneHub(portOf('phone-revamp-cujs', phoneSlot()));
  const p = await phone(browser);
  const refusals = watchRefusals(p);

  try {
    // Seed songs, Sermon deck with speaker notes, Welcome & Announcements deck, and a service plan with Pre-service Loop.
    const s1 = await (
      await api.post('import/songselect', { data: { text: songText('10,000 Reasons', 'Matt Redman') } })
    ).json();
    const s2 = await (
      await api.post('import/songselect', { data: { text: songText('Amazing Grace', 'John Newton') } })
    ).json();

    const white = { r: 255, g: 255, b: 255, a: 1 };
    const sermon = await (
      await api.post('presentations', {
        data: {
          title: 'Sermon: Walking in Grace',
          kind: 'slides',
          sections: [
            {
              id: 'sec-s',
              label: 'Sermon',
              short: 'S',
              slides: [
                {
                  id: 'sm-1',
                  notes: 'Open with the story from Tuesday night prayer.',
                  objects: [
                    {
                      id: 'o1',
                      type: 'text',
                      box: { x: 150, y: 260, w: 1620, h: 260, rotation: 0 },
                      text: 'Walking in Grace',
                      style: { fontFamily: 'Inter', fontSizePx: 88, color: white, align: 'center' },
                    },
                  ],
                },
                {
                  id: 'sm-2',
                  notes: 'Pause before reading verse 10.',
                  objects: [
                    {
                      id: 'o2',
                      type: 'text',
                      box: { x: 190, y: 260, w: 1540, h: 430, rotation: 0 },
                      text: 'For it is by grace you have been saved.',
                      style: { fontFamily: 'Inter', fontSizePx: 64, color: white, align: 'center' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      })
    ).json();

    const welcome = await (
      await api.post('presentations', {
        data: {
          title: 'Welcome & Announcements',
          kind: 'slides',
          sections: [
            {
              id: 'sec-w',
              label: 'Announcements',
              short: 'A',
              slides: [
                {
                  id: 'w-1',
                  objects: [
                    {
                      id: 'ow1',
                      type: 'text',
                      box: { x: 0.08, y: 0.3, w: 0.84, h: 0.24, rotation: 0 },
                      text: 'Welcome! Glad you are here',
                      style: { fontFamily: 'Inter', fontSizePx: 72, color: white, align: 'center' },
                    },
                  ],
                },
                {
                  id: 'w-2',
                  objects: [
                    {
                      id: 'ow2',
                      type: 'text',
                      box: { x: 0.08, y: 0.3, w: 0.84, h: 0.24, rotation: 0 },
                      text: 'Youth Camp Registration Closes Friday',
                      style: { fontFamily: 'Inter', fontSizePx: 64, color: white, align: 'center' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      })
    ).json();

    const plan = await (
      await api.post('playlists', {
        data: {
          name: 'Sunday Morning 10:00',
          serviceDate: day(2),
          serviceTime: '10:00',
          items: [
            {
              id: 'it-loop',
              kind: 'loop',
              title: 'Pre-service',
              defaultSlideMs: 8000,
              entries: [{ id: 'le-1', kind: 'presentation', presentationId: welcome.id }],
            },
            { id: 'h-w', kind: 'header', title: 'Worship' },
            { id: 'it-s1', kind: 'presentation', presentationId: s1.id },
            { id: 'it-s2', kind: 'presentation', presentationId: s2.id },
            { id: 'h-m', kind: 'header', title: 'Message' },
            { id: 'it-sermon', kind: 'presentation', presentationId: sermon.id },
          ],
        },
      })
    ).json();

    // Sign in on phone
    await signInPhone(p, url);
    await p.goto(`${url}#/playlists`);
    await expect(p.locator('[data-compact-plans]')).toBeVisible();

    // --- CUJ M6: Plans search + layout checks ---
    await p.getByRole('searchbox', { name: 'Search plans, songs, dates' }).fill('Sunday Morning');
    await expect(p.locator('.compact-plan-card', { hasText: 'Sunday Morning 10:00' })).toBeVisible();
    await p.getByRole('searchbox', { name: 'Search plans, songs, dates' }).fill('');

    // --- CUJ M1: + New plan from phone ---
    await p.locator('[data-new-plan]').tap();
    const newPlanSheet = p.locator('[data-new-plan-sheet]');
    await expect(newPlanSheet).toBeVisible();
    await newPlanSheet.getByLabel('Name').fill('Midweek Prayer Night');
    await p.getByRole('button', { name: 'Create plan', exact: true }).tap();
    await expect(p.locator('[data-compact-header] h1')).toHaveText('Midweek Prayer Night');

    // Return to Plans and open Sunday Morning 10:00
    await p.locator('[data-back]').tap();
    await p.locator('.compact-plan-card', { hasText: 'Sunday Morning 10:00' }).tap();
    await expect(p.locator('[data-compact-plan]')).toBeVisible();

    // --- CUJ M1: Single-row inline Plan Edit ---
    await p.getByRole('button', { name: 'Edit', exact: true }).tap();
    await expect(p.locator('.plan-edit-row').first()).toBeVisible();
    await expect(p.locator('.plan-add-bar')).toBeVisible();
    await p.getByRole('button', { name: 'Done', exact: true }).tap();

    // --- CUJ R4: Pre-service Loop & Announcements Manager ---
    await p.locator('[data-open-loop="it-loop"]').tap();
    const loopMgr = p.locator('[data-loop-manager]');
    await expect(loopMgr).toBeVisible();
    // Toggle off Youth Camp announcement slide via 44px accessible switch
    const youthSwitch = loopMgr.getByRole('switch', { name: /Youth Camp/ });
    await expect(youthSwitch).toHaveAttribute('aria-checked', 'true');
    await youthSwitch.tap();
    await expect(youthSwitch).toHaveAttribute('aria-checked', 'false');
    // Verify read-only cadence updates round duration as slide is toggled
    await expect(loopMgr).toContainText('8s (8s round)');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();

    // --- CUJ M2 & M4: Rehearsal Viewer (Aa, Prev/Next in plan) + Thumb-Zone Look Preview ---
    await p.locator('.compact-row', { hasText: '10,000 Reasons' }).first().tap();
    await expect(p.locator('[data-compact-view="words"]')).toBeVisible();
    // Toggle Aa large text
    const aaBtn = p.locator('[data-text-size-toggle]');
    await aaBtn.tap();
    await expect(aaBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('.compact-words.is-large')).toBeVisible();
    // Step to next item in plan via bottom thumb bar without bouncing back
    await p.locator('[data-plan-next]').tap();
    await expect(p.locator('[data-compact-header] h1')).toHaveText('Amazing Grace');
    // Switch to Slides and open Look Preview -> verify bottom thumb stepper
    await p.getByRole('button', { name: 'Slides', exact: true }).tap();
    await p.locator('.compact-slide').first().tap();
    await expect(p.locator('[data-preview-thumbbar]')).toBeVisible();
    await expect(p.locator('[data-slide-position]')).toContainText('Slide 1 of');
    await expect(p.locator('[data-preview-edit]')).toBeVisible();

    // --- CUJ R3: Sermon Presenter View + Zero-Canvas Light Deck Editor ---
    await p.goto(
      `${url}#/view/${encodeURIComponent(sermon.id)}?plan=${encodeURIComponent(plan.id)}&item=it-sermon`,
    );
    await expect(p.locator('[data-compact-view="presenter"]')).toBeVisible();
    await expect(p.locator('[data-presenter-view]')).toContainText(
      'Open with the story from Tuesday night prayer.',
    );
    await p.locator('[data-edit-deck]').tap();
    await expect(p.locator('[data-deck-editor]')).toBeVisible();
    await expect(p.locator('[data-deck-stepper] [data-slide-position]')).toHaveText('Slide 1 of 2');
    // Step to Slide 2 and back via the bottom thumbbar stepper.
    await p.locator('[data-deck-stepper]').getByRole('button', { name: 'Next' }).tap();
    await expect(p.locator('[data-deck-stepper] [data-slide-position]')).toHaveText('Slide 2 of 2');
    await p.locator('[data-deck-stepper]').getByRole('button', { name: 'Previous' }).tap();
    await expect(p.locator('[data-deck-stepper] [data-slide-position]')).toHaveText('Slide 1 of 2');
    // Slide preview renders above the auto-expanding Speaker notes field.
    const preview = p.locator('[data-deck-editor] [data-deck-preview]').first();
    await expect(preview).toBeVisible();
    const notesField = p.locator('[data-deck-editor] .ph-deck-notes-field textarea');
    const [previewBox, notesBox] = await Promise.all([preview.boundingBox(), notesField.boundingBox()]);
    expect(previewBox!.y + previewBox!.height).toBeLessThanOrEqual(notesBox!.y);
    const shortHeight = notesBox!.height;
    await notesField.fill(
      'Open with the story from Tuesday night prayer.\nLine two\nLine three\nLine four\nLine five',
    );
    const tallMetrics = await notesField.evaluate((el: HTMLTextAreaElement) => ({
      height: el.getBoundingClientRect().height,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }));
    expect(tallMetrics.height).toBeGreaterThan(shortHeight);
    expect(tallMetrics.scrollHeight).toBeLessThanOrEqual(tallMetrics.clientHeight + 2);
    // Tap text directly on the WYSIWYG preview to show the caret canvas and the 1.5-line fine-tuning dock.
    const hit = p.locator('[data-deck-hit]').first();
    await hit.tap();
    const caretCanvas = p.locator('[data-deck-caret-canvas]');
    await expect(caretCanvas).toBeVisible();
    // Regression: hit button must stay transparent (never an opaque gray box covering the slide text).
    const hitBg = await hit.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(hitBg).toBe('rgba(0, 0, 0, 0)');
    // Regression: caret pixels must be drawn inside the text box (not double-offset outside it).
    const caretInBox = await p.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-deck-caret-canvas]');
      const boxEl = document.querySelector<HTMLElement>('[data-deck-hit]');
      if (!canvas || !boxEl) return false;
      const cr = canvas.getBoundingClientRect();
      const br = boxEl.getBoundingClientRect();
      const ctx = canvas.getContext('2d');
      if (!ctx || cr.width <= 0 || cr.height <= 0) return false;
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const sx = width / cr.width;
      const sy = height / cr.height;
      const x0 = Math.floor((br.left - cr.left) * sx) - 4;
      const x1 = Math.ceil((br.right - cr.left) * sx) + 4;
      const y0 = Math.floor((br.top - cr.top) * sy) - 4;
      const y1 = Math.ceil((br.bottom - cr.top) * sy) + 4;
      let drawn = 0;
      let inside = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (data[(y * width + x) * 4 + 3]! > 20) {
            drawn++;
            if (x >= x0 && x <= x1 && y >= y0 && y <= y1) inside++;
          }
        }
      }
      return drawn > 0 && inside === drawn;
    });
    expect(caretInBox).toBe(true);
    const dockInput = p.locator('[data-deck-dock-input]');
    await expect(dockInput).toBeVisible();
    // Regression: the fine-tuning dock must fit completely inside the viewport without bottom clipping.
    const dockBox = await p.locator('[data-deck-dock]').boundingBox();
    const vpHeight = await p.evaluate(() => window.innerHeight);
    expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(vpHeight + 1);
    await dockInput.fill('Walking in Amazing Grace');
    await p.locator('[data-deck-dock]').getByRole('button', { name: 'Done' }).tap();
    await expect(p.locator('[data-deck-stepper]')).toBeVisible();
    await p.getByRole('button', { name: 'Text slide' }).tap();
    await expect(p.locator('[data-deck-stepper] [data-slide-position]')).toHaveText('Slide 3 of 3');
    // Fixed-height header must not expand when dirty.
    const dirtyHeadH = (await p.locator('.ph-top').boundingBox())!.height;
    expect(dirtyHeadH).toBeLessThanOrEqual(64);
    await p.getByRole('button', { name: 'Save', exact: true }).tap();
    const saveDialog = p.getByRole('dialog', { name: 'Save to deck?' });
    await expect(saveDialog).toBeVisible();
    await expect(saveDialog.locator('[data-draft-changes="2"]')).toBeVisible();
    await expect(saveDialog.locator('[data-draft-compare="1"] input[type="range"]')).toBeVisible();
    await saveDialog.getByRole('button', { name: 'Save to deck' }).tap();
    await expect(p.locator('[data-draft-saved]')).toContainText('Saved to deck');
    // The new slide's words have a box of the slide's size (1920×1080), not a fraction of one.
    const boxes = async (id: string): Promise<{ w: number; h: number }[]> => {
      const deck = await (await api.get(`presentations/${id}`)).json();
      return deck.sections
        .flatMap((s: { slides: { objects: { box: { w: number; h: number } }[] }[] }) => s.slides)
        .map((s: { objects: { box: { w: number; h: number } }[] }) => s.objects[0]!.box);
    };
    expect((await boxes(sermon.id)).at(-1)!.w).toBeGreaterThan(960);

    // --- CUJ R1 & R2: Library Filters + "+ New song" Quick-Paste + Focused Words Editor Wrap Meter ---
    await p.goto(`${url}#/library`);
    await expect(p.locator('[data-compact-library]')).toBeVisible();
    await p.locator('[data-library-filters]').getByRole('button', { name: 'Decks' }).tap();
    await expect(p.locator('.compact-row', { hasText: 'Sermon: Walking in Grace' })).toBeVisible();
    await p.locator('[data-new-song]').tap();
    const songSheet = p.locator('[data-new-song-sheet]');
    await expect(songSheet).toBeVisible();
    await songSheet
      .getByLabel('Song lyrics')
      .fill('Great Is Thy Faithfulness\nThomas Chisholm\n\nVerse 1\nLine one\nLine two\nLine three\n');
    await p.getByRole('button', { name: 'Create & edit words', exact: true }).tap();
    await expect(p.locator('[data-words-page]')).toBeVisible();
    await expect(p.locator('[data-wrap-meter]')).toBeVisible();
    const pasted = (await (await api.get('presentations')).json()).find(
      (x: { title: string }) => x.title === 'Great Is Thy Faithfulness',
    );
    expect(pasted.meta.author).toBe('Thomas Chisholm');
    for (const b of await boxes(pasted.id)) expect(b.w).toBeGreaterThan(960);

    // --- CUJ M5 / R4: Visual 3-Col Media Grid + Camera Roll Upload ---
    await p.goto(`${url}#/library/media`);
    await expect(p.locator('[data-compact-media]')).toBeVisible();
    await p.locator('[data-media-upload-input]').setInputFiles({
      name: 'youth-camp-flyer.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await expect(
      p.locator('[data-media-grid] [data-media-row]', { hasText: 'youth-camp-flyer' }),
    ).toBeVisible({
      timeout: 15_000,
    });

    // --- CUJ R5: More & Offline Hub ---
    await p.getByRole('button', { name: 'More', exact: true }).tap();
    await expect(p.locator('[data-more-drafts]')).toBeVisible();
    const awakeSwitch = p.locator('[data-more-prefs]').getByRole('switch', { name: /Keep screen awake/ });
    await awakeSwitch.tap();
    await expect(awakeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(await layoutChecks(p, 'More Hub')).toEqual([]);

    expect(await refusals()).toEqual([]);
  } finally {
    await p.context().close();
    hub.kill();
  }
});
