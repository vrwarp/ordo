import { CAST_GLIMPSE, CAST_PLAIN_MS } from '@ordo/protocol/cast.ts';

/** Without another word from the laptop for this long after something failed, what was there is shown again. */
const GIVE_UP_MS = 4000;

/**
 * What is seen from the moment a countdown is left until the next slide is drawn (design/46 §5): that slide in 32 x 18
 * dots, so its colours alone. Its fades are the compositor's, which goes on with them while this page draws.
 */
export class Veil {
  private canvas: HTMLCanvasElement;
  private covered?: Promise<void>;
  private wait?: ReturnType<typeof setTimeout>;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.style.transition = `opacity ${CAST_PLAIN_MS}ms linear`;
  }

  get up(): boolean {
    return !!this.covered;
  }

  /** Begins to cover the screen. Resolves once that is on its way: what follows may take all of this page's time. */
  async cover(glimpse: string): Promise<void> {
    const { w, h } = CAST_GLIMPSE;
    const rgb = atob(glimpse);
    if (rgb.length !== w * h * 3) return;
    clearTimeout(this.wait);
    const { canvas } = this;
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext('2d')!;
    const px = c.createImageData(w, h);
    for (let i = 0, j = 0; i < px.data.length; i += 4) {
      for (let k = 0; k < 3; k++) px.data[i + k] = rgb.charCodeAt(j++);
      px.data[i + 3] = 255;
    }
    c.putImageData(px, 0, 0);
    if (this.covered) return;
    canvas.style.display = 'block';
    void canvas.offsetWidth;
    canvas.style.opacity = '1';
    await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    this.covered = new Promise((r) => setTimeout(r, CAST_PLAIN_MS));
  }

  /** When nothing under it is seen any more. */
  whole(): Promise<void> {
    return this.covered ?? Promise.resolve();
  }

  lift(): void {
    if (!this.covered) return;
    this.covered = undefined;
    clearTimeout(this.wait);
    this.canvas.style.opacity = '0';
    this.wait = setTimeout(() => {
      this.canvas.style.display = 'none';
      this.canvas.width = this.canvas.height = 0;
    }, CAST_PLAIN_MS + 50);
  }

  /** The slide did not come. The laptop mostly has another word at once; else `then`. */
  failed(then: () => void): void {
    if (!this.covered) return;
    clearTimeout(this.wait);
    this.wait = setTimeout(then, GIVE_UP_MS);
  }
}
