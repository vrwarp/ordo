import { expect, type Page } from '@playwright/test';

/**
 * Snapshot of the visible navigation/modal/sub-screen state of an Ordo page.
 * Used by back-button fidelity tests to verify that injecting `page.goBack()`
 * after any navigational, sub-screen, or modal/sheet transition returns the user
 * to the exact preceding screen rather than jumping all the way home.
 */
export interface ScreenSnapshot {
  hash: string;
  dialogs: string[];
  phoneEditor: string | null;
  commandPalette: boolean;
}

export async function captureScreen(page: Page): Promise<ScreenSnapshot> {
  return page.evaluate(() => {
    const isVisible = (el: Element): boolean => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const dialogs: string[] = [];
    for (const el of document.querySelectorAll('[role="dialog"], dialog[open]')) {
      if (!isVisible(el)) continue;
      // Ignore non-modal floating Find & Replace card.
      if (el.getAttribute('aria-modal') !== 'true' && el.tagName !== 'DIALOG') continue;
      const label =
        el.getAttribute('aria-label') || el.querySelector('h1, h2, h3')?.textContent?.trim() || 'dialog';
      dialogs.push(label);
    }
    const phoneEl = document.querySelector('[data-phone-editor]');
    const phoneEditor = phoneEl ? phoneEl.getAttribute('data-phone-editor') : null;
    const commandPalette = !!document.querySelector('.cmd-palette, [aria-label="Command palette"]');
    return {
      hash: location.hash,
      dialogs,
      phoneEditor,
      commandPalette,
    };
  });
}

/**
 * Perform a UI navigation/modal/sub-screen transition, verify the screen changed,
 * inject native browser Back (`page.goBack()`), assert it restores the exact prior
 * screen state, and then re-enter the transition so the test flow continues.
 */
export async function checkBackFidelity(
  page: Page,
  stepName: string,
  enter: () => Promise<void>,
  verifyEntered?: () => Promise<void>,
): Promise<void> {
  const before = await captureScreen(page);
  await enter();
  if (verifyEntered) await verifyEntered();
  const after = await captureScreen(page);
  expect(after, `step "${stepName}" should change screen/modal state`).not.toEqual(before);

  // Inject native browser Back and assert it returns to the exact previous screen.
  await page.goBack();
  await expect
    .poll(() => captureScreen(page), {
      message: `native Back after "${stepName}" should restore previous screen (${JSON.stringify(before)})`,
      timeout: 5_000,
    })
    .toEqual(before);

  // Re-enter so the caller can keep drilling deeper down the path.
  await enter();
  if (verifyEntered) await verifyEntered();
}

/**
 * Press native browser Back repeatedly and assert that each step lands on the
 * exact expected screen snapshot in reverse order.
 */
export async function unwindWithBack(
  page: Page,
  expectedSteps: readonly { label: string; expected: Partial<ScreenSnapshot> }[],
): Promise<void> {
  for (const step of expectedSteps) {
    await page.goBack();
    await expect
      .poll(
        async () => {
          const snap = await captureScreen(page);
          const picked: Partial<ScreenSnapshot> = {};
          for (const k of Object.keys(step.expected) as (keyof ScreenSnapshot)[]) {
            (picked as Record<string, unknown>)[k] = snap[k];
          }
          return picked;
        },
        {
          message: `native Back step "${step.label}" should match ${JSON.stringify(step.expected)}`,
          timeout: 5_000,
        },
      )
      .toEqual(step.expected);
  }
}
