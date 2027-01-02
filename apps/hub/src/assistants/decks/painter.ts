/**
 * Draws slides for an assistant (design/52 §5.2) in the hub's own headless Chromium, the one that draws shapes at import. One browser at
 * a time in the whole hub, at the lowest priority, and none while a service is live.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_FONT,
  dressedSlide,
  type Presentation,
  SCRIPT_FALLBACK_FONTS,
  type Slide,
  type SlideObject,
  textScripts,
  WEB_PROTESTANT,
  withoutFrames,
} from '@ordo/domain';
import { RasterBrowser } from '../../pptx/rasterPage.ts';
import type { RasterFont } from '../../pptx/raster-recipe.ts';
import type { LibraryApiCtx } from '../../routeKit.ts';
import { Ask } from '../answers.ts';
import type { Finding, SlideJob } from './preview-job.ts';

/** The browser stays for the next picture so long: an assistant looks, mends and looks again. An import waits for it no longer. */
const IDLE_MS = 20_000;
const DRAW_MS = 20_000;
export type Preview = { jpeg: Buffer; findings: Finding[]; ms: number };

/** The built page: next to the bundle, or, from source, built once. */
let built: Promise<string> | undefined;
export function slidePageFile(): Promise<string> {
  const here = import.meta.url;
  if (here.endsWith('.js')) return Promise.resolve(fileURLToPath(new URL('./slide-page.js', here)));
  built ??= (async () => {
    const { build } = await import('esbuild');
    const dir = join(process.env.TMPDIR ?? '/tmp', `ordo-slide-page-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    const entry = fileURLToPath(new URL('./slide-page.ts', here));
    await build({
      entryPoints: [entry],
      outfile: join(dir, 'slide-page.js'),
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      logLevel: 'silent',
      absWorkingDir: resolve(dirname(entry), '../../..'),
    });
    return join(dir, 'slide-page.js');
  })();
  return built;
}

/** Words of a licensed Bible as shapes of letters: a picture of a verse is the verse (design/52 §4, rule 7). */
export const veiled = (s: Slide): Slide => ({
  ...s,
  objects: s.objects.map((o): SlideObject => {
    const old = s.scripture && !s.objects.some((x) => x.type === 'text' && x.passage);
    const held =
      o.type === 'text' &&
      (o.passage ? o.passage.translation : old ? s.scripture!.ref.translation : WEB_PROTESTANT);
    return o.type === 'text' && held !== WEB_PROTESTANT
      ? { ...o, text: o.text.replace(/[\p{L}\p{N}]/gu, 'x') }
      : o;
  }),
});

const familiesIn = (v: unknown, out: Set<string>): void => {
  if (Array.isArray(v)) for (const x of v) familiesIn(x, out);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      if (k === 'fontFamily' && typeof x === 'string') out.add(x.toLowerCase());
      else if (k === 'fallbackFonts' && Array.isArray(x)) for (const f of x) out.add(String(f).toLowerCase());
      else familiesIn(x, out);
    }
};

export class Painter {
  private ctx: LibraryApiCtx;
  private browser?: { b: RasterBrowser; stop: AbortController; dir: string };
  private idle?: ReturnType<typeof setTimeout>;
  private turn: Promise<unknown> = Promise.resolve();
  constructor(ctx: LibraryApiCtx) {
    this.ctx = ctx;
  }

  /** One after the other, whoever asks. */
  draw(p: Presentation, slides: readonly Slide[]): Promise<Preview[]> {
    const mine = this.turn.then(() => this.all(p, slides));
    this.turn = mine.catch(() => undefined);
    return mine;
  }

  private async all(p: Presentation, slides: readonly Slide[]): Promise<Preview[]> {
    const out: Preview[] = [];
    for (const s of slides) out.push(await this.one(p, s));
    return out;
  }

  private async one(p: Presentation, raw: Slide, again = true): Promise<Preview> {
    if (this.ctx.live.mode() === 'live') {
      await this.close();
      throw new Ask('A service is running, and pictures wait until it ends. What you changed is saved.');
    }
    const s = veiled(withoutFrames(dressedSlide(p, raw)));
    const families = new Set([DEFAULT_FONT.toLowerCase()]);
    familiesIn(s.objects, families);
    const text = s.objects
      .map((o) =>
        o.type === 'text' ? o.text : JSON.stringify(o.type === 'shape' ? (o.table ?? o.chart) : ''),
      )
      .join('\n');
    for (const script of textScripts(text))
      for (const f of SCRIPT_FALLBACK_FONTS[script] ?? []) families.add(f.toLowerCase());
    const { lib, store } = this.ctx;
    const fonts: RasterFont[] = lib.fonts
      .drawnFonts()
      .filter((f) => families.has(f.family.toLowerCase()))
      .map((f) => ({
        family: f.family,
        weight: f.weight,
        style: f.style,
        hash: f.file.hash,
        ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
        url: pathToFileURL(store.abs(f.file.path)).href,
      }));
    const background = s.backgroundMediaId ?? (s.clearBackground ? undefined : p.backgroundMediaId);
    const pictures: SlideJob['pictures'] = {};
    for (const id of [
      background,
      s.imported?.imageMediaId,
      ...s.objects.map((o) => (o.type === 'image' ? o.mediaId : undefined)),
    ]) {
      const m = id ? lib.media.get(id) : undefined;
      const f = m && (m.kind === 'image' ? (m.delivery ?? m.original) : m.poster);
      if (id && f) pictures[id] = { url: pathToFileURL(store.abs(f.path)).href, mime: f.mime };
    }
    const job: SlideJob = {
      slide: s,
      own: raw.objects.map((o) => o.id),
      ...(background ? { background } : {}),
      pictures,
    };
    const { b, dir } = await this.open();
    const file = join(dir, 'slide.json');
    writeFileSync(file, JSON.stringify(job));
    const r = await b.draw(file, fonts, { deadlineMs: DRAW_MS, any: true });
    if (!r.ok) {
      if (r.reason === 'page')
        throw new Ask(
          `The slide could not be drawn (${r.detail ?? 'no reason'}). It is saved as it was sent.`,
        );
      await this.close();
      if (again) return this.one(p, raw, false);
      throw new Ask('The picture could not be made just now. What you changed is saved.');
    }
    const findings = (await b.info()) as Finding[];
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.close(), IDLE_MS);
    this.idle.unref();
    return { jpeg: Buffer.from(r.png), findings, ms: r.ms };
  }

  private async open(): Promise<{ b: RasterBrowser; dir: string }> {
    clearTimeout(this.idle);
    if (this.browser) return this.browser;
    const tools = this.ctx.imports.tools;
    await tools.ready;
    const exe = tools.has('chromium') ? tools.chromium().exe : undefined;
    if (!exe)
      throw new Ask('This hub has no Chromium, so it cannot draw slides here. What you changed is saved.');
    const dir = join(await this.ctx.store.tmpDir(), `assistant-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const stop = new AbortController();
    const b = await RasterBrowser.launch(exe, dir, {
      signal: stop.signal,
      pageFile: await slidePageFile(),
      sandbox: this.ctx.cfg.chromium.sandbox,
    });
    this.browser = { b, stop, dir };
    return this.browser;
  }

  async close(): Promise<void> {
    clearTimeout(this.idle);
    const had = this.browser;
    this.browser = undefined;
    if (!had) return;
    await had.b.close();
    rmSync(had.dir, { recursive: true, force: true });
  }
}
