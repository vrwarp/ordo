/**
 * Diagnostics overlay (Ctrl+Shift+D): a DOM text layer over the canvas showing the output's counters,
 * arm state and recent log lines. The only text a screen ever draws over its picture, and only when asked for.
 */
export class Diagnostics {
  private el: HTMLDivElement;
  private pre: HTMLPreElement;
  private timer?: ReturnType<typeof setInterval>;
  private lines: string[] = [];
  visible = false;

  private snapshot: () => Record<string, unknown>;
  /** Log lines kept elsewhere (the link worker's ring), shown after this thread's own. */
  private external: () => string[];
  constructor(snapshot: () => Record<string, unknown>, external: () => string[] = () => []) {
    this.snapshot = snapshot;
    this.external = external;
    this.el = document.createElement('div');
    this.el.className = 'diag';
    this.el.hidden = true;
    this.pre = document.createElement('pre');
    this.el.appendChild(this.pre);
    document.body.appendChild(this.el);
  }

  log(line: string): void {
    const t = new Date().toISOString().slice(11, 23);
    this.lines.push(`${t} ${line}`);
    if (this.lines.length > 50) this.lines.shift();
  }

  get recent(): string[] {
    return [...this.lines];
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.hidden = !this.visible;
    clearInterval(this.timer);
    if (this.visible) {
      this.render();
      this.timer = setInterval(() => this.render(), 500);
    }
  }

  private render(): void {
    const s = this.snapshot();
    const rows = Object.entries(s).map(
      ([k, v]) => `${k.padEnd(18)} ${typeof v === 'string' ? v : JSON.stringify(v)}`,
    );
    this.pre.textContent = `ordo screen: Ctrl+Shift+D to hide, Ctrl+Shift+Q to close\n\n${rows.join('\n')}\n\nlog:\n${this.merged().slice(-15).join('\n')}`;
  }

  /** The link worker's ring (it includes this thread's lines, forwarded); this thread's own before that. */
  private merged(): string[] {
    const ext = this.external();
    return ext.length ? ext : this.lines;
  }
}
