/**
 * Whether a screen's window was opened small on purpose (Setup, "Open the screens in small windows"): well under
 * the display it is on. A browser window at full size, with its bars, is not.
 */
export function isSmallWindow(
  w: { outerWidth: number; outerHeight: number } = window,
  display: { availWidth: number; availHeight: number } = screen,
): boolean {
  return w.outerWidth * w.outerHeight < 0.6 * display.availWidth * display.availHeight;
}

/** How long the button stays on the picture. */
const PROMPT_MS = 8000;

/**
 * The "Enter full screen" button of a screen's window (`.fs-prompt`), and `not-fullscreen` on the body, while the
 * window is not full screen. The button leaves the picture after a few seconds and comes back when the pointer
 * moves; a window opened small has none.
 */
export function fullScreenPrompt(enter: () => void, label = 'Enter full screen'): void {
  const button = document.createElement('button');
  button.className = 'fs-prompt';
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    enter();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sync = (): void => {
    const full = !!document.fullscreenElement;
    document.body.classList.toggle('not-fullscreen', !full);
    clearTimeout(timer);
    if (full || isSmallWindow()) {
      button.remove();
      return;
    }
    if (!button.isConnected) document.body.appendChild(button);
    timer = setTimeout(() => button.remove(), PROMPT_MS);
  };
  document.addEventListener('fullscreenchange', sync);
  window.addEventListener('resize', sync);
  window.addEventListener('pointermove', sync);
  sync();
}
