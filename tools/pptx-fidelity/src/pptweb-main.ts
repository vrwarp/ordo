/**
 * `--reference pptweb`: score native, pptx-preview and LibreOffice against PowerPoint for the web's own pictures of a
 * corpus (`reference/3p-pptx-goldens-corpus`; `pptweb.ts` says what the goldens are and how far each is trusted).
 *
 *   npx tsx src/main.ts --reference pptweb --corpus <corpus> --out <dir> [--engine native,ppv,lo|all]
 *        [--category church]... [--deck church#7]... [--chromium PATH] [--fresh-lo] [--resume] [--worst 40]
 *   npx tsx src/main.ts --reference pptweb --out <summary dir> --merge <run dir>...
 *
 * Per deck `<out>/<category>-<id>/` holds `result.json`, `native/`, `pptx-preview/` and `libreoffice/` (LibreOffice's
 * pages are reused by the next run into the same folder unless `--fresh-lo`); the run writes `<out>/results.json` (every
 * deck) and `<out>/summary.json` (`summarize`). Decks are named by category and manifest id only, never by file name.
 * The LibreOffice mode (`main.ts` without `--reference`) is unchanged.
 */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { extractZip } from '@ordo/importers/zip-stream.ts';
import { renderWithPptxPreview } from '@ordo/pptx-render';
import { findChromium } from '../../find-chromium.ts';
import { type Features, featureSource, partFeatures } from './features/index.ts';
import { fcFamily, fcMatch, hostFamilies, isStandIn } from './fonts.ts';
import { deckFaces, type FaceTable, HubFaces } from './hub-faces.ts';
import { pasteLibreOffice, pasteRegions } from './beforehub.ts';
import { drawWithLibreOffice } from './libreoffice.ts';
import { convertDeckIsolated, NativeRenderer } from './native.ts';
import { png } from './png.ts';
import {
  type CorpusDeck,
  corpusDecks,
  deckFolder,
  deckLabel,
  deckPicked,
  embeddedFonts,
  exportSize,
  fontUses,
  type GoldenScore,
  type HostStatus,
  goldenFolder,
  jpegInfo,
  type PptwebArgs,
  type PptwebDeck,
  type PptwebEngine,
  type PptwebSlide,
  pairGoldens,
  pairSlides,
  parsePptwebArgs,
  pptwebFeatures,
  reliability,
  slideFonts,
  slideOrder,
  slideParts,
  slideSizeEmu,
  slideStructure,
  summarize,
  themeFonts,
} from './pptweb.ts';
import { scoreGolden } from './pptweb-score.ts';

/** The deck's XML parts (`.xml`, `.rels`), read through the hub's zip reader; media is never read. */
async function xmlParts(deck: string): Promise<(name: string) => string> {
  const dir = await mkdtemp(join(tmpdir(), 'pptweb-'));
  try {
    const zip = await extractZip(deck, {
      dir,
      spill: () => false,
      skip: (p) => !/\.(xml|rels)$/i.test(p),
      maxEntryBytes: 64 * 1024 * 1024,
      maxInMemoryBytes: 256 * 1024 * 1024,
      distinct: true,
    });
    const dec = new TextDecoder();
    const cache = new Map<string, string>();
    return (name) => {
      let v = cache.get(name);
      if (v === undefined) {
        const b = zip.files.get(name);
        v = b ? dec.decode(b) : '';
        cache.set(name, v);
      }
      return v;
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function pngsIn(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir))
    .filter((f) => /^slide-\d+\.png$/.test(f))
    .sort()
    .map((f) => join(dir, f));
}

/** pptx-preview's pages (presentation order) into `outDir`. */
async function drawWithPptxPreview(
  deck: string,
  outDir: string,
  chromium: string,
  notes: string[],
): Promise<string[]> {
  const work = join(outDir, '.work');
  await rm(work, { recursive: true, force: true });
  try {
    const r = await renderWithPptxPreview(deck, work, { chromium, timeoutMs: 300_000, fixes: true });
    const out: string[] = [];
    for (let i = 0; i < r.pages.length; i++) {
      const f = join(outDir, `slide-${String(i + 1).padStart(4, '0')}.png`);
      await copyFile(r.pages[i]!, f);
      out.push(f);
    }
    notes.push(...r.notes.map((n) => `pptx-preview: ${n}`));
    return out;
  } catch (e) {
    notes.push(`pptx-preview failed: ${(e as Error).message.slice(0, 300)}`);
    return [];
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Set by the run: resolves and remembers a family's `HostStatus` (`host` then reads it synchronously). */
let hostStatus: (name: string) => Promise<HostStatus> = async () => 'substitute';

const ZERO: GoldenScore = { ssim: 0, jpeg: 0, blur: 0 };

async function runDeck(
  d: CorpusDeck,
  a: PptwebArgs,
  out: string,
  chromium: string,
  renderer: () => Promise<NativeRenderer>,
  host: (name: string) => HostStatus,
  hub: HubFaces,
): Promise<PptwebDeck> {
  const folder = deckFolder(d);
  const dir = join(out, folder);
  const file = join(a.corpus, 'files', d.category, d.filename);
  const result: PptwebDeck = {
    label: deckLabel(d),
    folder,
    category: d.category,
    ...(d.status ? { status: d.status } : {}),
    features: d.features,
    slides: [],
    embedded: [],
    notes: [],
    ms: {},
  };
  const gdir = join(a.corpus, goldenFolder(d));
  const goldens = pairGoldens(existsSync(gdir) ? await readdir(gdir) : []);
  if (d.status === 'zero_slides' || !goldens.size) {
    result.notes.push(
      d.status === 'zero_slides' ? 'excluded: zero_slides (no golden)' : 'excluded: no golden',
    );
    return result;
  }
  await mkdir(dir, { recursive: true });
  const xml = await xmlParts(file);
  const pres = xml('ppt/presentation.xml');
  const order = slideOrder(pres, xml('ppt/_rels/presentation.xml.rels'));
  const size = slideSizeEmu(pres);
  const expected = size ? exportSize(size.cx, size.cy) : undefined;
  result.embedded = embeddedFonts(pres);
  // Shown slides (LibreOffice and the native column draw these only), by presentation index.
  const shown = order.flatMap((p, i) =>
    /<p:sld\s[^>]*\bshow="(0|false)"/.test(xml(p).slice(0, 4096)) ? [] : [i],
  );
  if (goldens.size !== order.length)
    result.notes.push(`${goldens.size} golden(s) for ${order.length} slide(s)`);

  // Native: converted and drawn as ordo draws it (its own policies, PowerPoint's: no --lo-compat).
  const pics: Partial<Record<PptwebEngine, Map<number, string>>> = {};
  const conv = new Map<number, { class: string; reasons: string[]; features: Features }>();
  if (a.engines.includes('native')) {
    const t0 = performance.now();
    const nd = join(dir, 'native');
    await rm(nd, { recursive: true, force: true });
    await mkdir(nd, { recursive: true });
    const m = new Map<number, string>();
    try {
      const c = await convertDeckIsolated(file, nd, {});
      if (c.error) result.notes.push(`native: ${c.error}`);
      for (const s of c.slides)
        conv.set(s.index, {
          class: s.class,
          reasons: s.reasons,
          features: { textFeatures: s.textFeatures, xmlFeatures: s.xmlFeatures ?? [] },
        });
      const nshown = c.slides.filter((s) => s.shown !== undefined).sort((x, y) => x.shown! - y.shown!);
      if (nshown.length !== shown.length)
        result.notes.push(`native: ${nshown.length} shown slide(s) where the deck shows ${shown.length}`);
      const faces =
        a.faces === 'host'
          ? undefined
          : await hub.fonts(
              nshown.map((s) => s.slide),
              a.faces,
              await deckFaces(file, nd),
            );
      result.notes.push(...(faces?.notes ?? []).slice(0, 20));
      const r = await (await renderer()).renderDeck(c, nd, {
        repeats: 0,
        ...(faces ? { fonts: faces.fonts } : {}),
      });
      result.notes.push(...r.notes.slice(0, 20).map((n) => `native: ${n}`));
      for (const s of r.slides) {
        const index = nshown[s.shown]?.index;
        if (s.png && index !== undefined) m.set(index, join(nd, s.png));
      }
      if (a.engines.includes('hub'))
        pics.hub = await hubPages(c, new Map([...m]), new Map(nshown.map((s, k) => [s.index, k])), {
          file,
          dir,
          fresh: a.freshLo,
          notes: result.notes,
        });
    } catch (e) {
      result.notes.push(`native failed: ${(e as Error).message.slice(0, 300)}`);
    }
    pics.native = m;
    result.ms.native = Math.round(performance.now() - t0);
  }
  if (a.engines.includes('ppv')) {
    const t0 = performance.now();
    const pd = join(dir, 'pptx-preview');
    await rm(pd, { recursive: true, force: true });
    await mkdir(pd, { recursive: true });
    const pages = await drawWithPptxPreview(file, pd, chromium, result.notes);
    if (pages.length && pages.length !== order.length)
      result.notes.push(`pptx-preview: ${pages.length} page(s) for ${order.length} slide(s)`);
    pics.ppv = new Map(pages.map((p, i) => [i, p]));
    result.ms.ppv = Math.round(performance.now() - t0);
  }
  if (a.engines.includes('lo')) {
    const t0 = performance.now();
    const ld = join(dir, 'libreoffice');
    let pages = a.freshLo ? [] : await pngsIn(ld);
    if (!pages.length) {
      await rm(ld, { recursive: true, force: true });
      await mkdir(ld, { recursive: true });
      try {
        pages = await drawWithLibreOffice(file, ld);
      } catch (e) {
        result.notes.push(`libreoffice failed: ${(e as Error).message.slice(0, 300)}`);
      }
    }
    if (pages.length && pages.length !== shown.length)
      result.notes.push(`libreoffice: ${pages.length} page(s) for ${shown.length} shown slide(s)`);
    // By shown position: `pairSlides` gives each golden its shown slide.
    pics.lo = new Map(pages.map((p, k) => [k, p]));
    result.ms.lo = Math.round(performance.now() - t0);
  }

  const scratch = join(dir, '.score');
  for (const { n, golden: name, shownIndex } of pairSlides(goldens, shown)) {
    const golden = join(gdir, name);
    const info = jpegInfo(new Uint8Array(await readFile(golden)));
    if (!info) {
      result.notes.push(`slide ${n}: golden unreadable`);
      continue;
    }
    const index = n - 1;
    const part = order[index];
    const parts = part ? slideParts(part, xml) : { slide: '', rels: '', theme: '' };
    const harness = part
      ? (conv.get(index)?.features ?? partFeatures(featureSource(part, xml)))
      : { textFeatures: [], xmlFeatures: [] };
    const web = pptwebFeatures(parts.slide, parts.rels);
    const used = slideFonts(parts.slide, themeFonts(parts.theme));
    for (const f of used) await hostStatus(f.name);
    const fonts = fontUses(used, result.embedded, host);
    const features = [
      ...new Set([...harness.textFeatures, ...harness.xmlFeatures, ...web, ...slideStructure(parts.slide)]),
    ];
    const rel = reliability({ ...(d.status ? { status: d.status } : {}), features: web, fonts });
    const c = conv.get(index);
    const slide: PptwebSlide = {
      n,
      golden: name,
      size: { w: info.w, h: info.h },
      ...(expected
        ? { expected, sizeOk: Math.abs(expected.w - info.w) <= 1 && Math.abs(expected.h - info.h) <= 1 }
        : {}),
      scores: {},
      tier: rel.tier,
      reasons: rel.reasons,
      features,
      ...(c ? { class: c.class, convReasons: c.reasons } : {}),
      fonts,
      pictures: {},
    };
    if (shownIndex === undefined) slide.reasons.push('hidden slide');
    for (const e of a.engines) {
      const pic =
        e === 'lo' ? (shownIndex !== undefined ? pics.lo?.get(shownIndex) : undefined) : pics[e]?.get(index);
      if (pic) slide.pictures![e] = relative(out, pic);
      slide.scores[e] = pic ? await scoreGolden(golden, pic, info.w, info.h, scratch) : ZERO;
    }
    const blackFile = join(scratch, `black-${info.w}x${info.h}.png`);
    if (!existsSync(blackFile)) {
      await mkdir(scratch, { recursive: true });
      await writeFile(
        blackFile,
        png(info.w, info.h, () => [0, 0, 0, 255]),
      );
    }
    slide.black = await scoreGolden(golden, blackFile, info.w, info.h, scratch);
    result.slides.push(slide);
  }
  await rm(scratch, { recursive: true, force: true });
  await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 1));
  return result;
}

/**
 * The pages a hub shows (engine `hub`): the native page, with LibreOffice's pixels where an import has LibreOffice draw
 * (the art of a hybrid slide, EMF and WMF pictures), and LibreOffice's page for a picture slide. The `native` column
 * leaves those pieces out. LibreOffice draws the deck only when a slide needs it.
 */
async function hubPages(
  c: Awaited<ReturnType<typeof convertDeckIsolated>>,
  native: ReadonlyMap<number, string>,
  shownAt: ReadonlyMap<number, number>,
  o: { file: string; dir: string; fresh: boolean; notes: string[] },
): Promise<Map<number, string>> {
  const out = new Map(native);
  const waits = c.slides.filter((s) => shownAt.has(s.index) && (s.class !== 'native' || s.metafiles?.length));
  if (!waits.length) return out;
  const ld = join(o.dir, 'libreoffice');
  let pages = o.fresh ? [] : await pngsIn(ld);
  if (!pages.length) {
    await rm(ld, { recursive: true, force: true });
    await mkdir(ld, { recursive: true });
    try {
      pages = await drawWithLibreOffice(o.file, ld);
    } catch (e) {
      o.notes.push(`hub: libreoffice failed: ${(e as Error).message.slice(0, 300)}`);
      return out;
    }
  }
  const hd = join(o.dir, 'hub');
  await rm(hd, { recursive: true, force: true });
  await mkdir(hd, { recursive: true });
  for (const s of waits) {
    const lo = pages[shownAt.get(s.index)!];
    const page = native.get(s.index);
    if (!lo) continue;
    if (s.class === 'picture' || !page) {
      out.set(s.index, lo);
      continue;
    }
    const dest = join(hd, basename(page));
    const at = {
      hub: s.class,
      ...(s.art ? { art: s.art } : {}),
      ...(s.metafiles ? { metafiles: s.metafiles } : {}),
    };
    if (await pasteLibreOffice(page, lo, pasteRegions(at), c.slideRect, dest)) out.set(s.index, dest);
  }
  return out;
}

const fmt = (x: number | undefined) => (x === undefined ? '-' : x.toFixed(3));

async function merge(a: PptwebArgs): Promise<void> {
  const decks: PptwebDeck[] = [];
  for (const d of a.merge)
    decks.push(...(JSON.parse(await readFile(join(d, 'results.json'), 'utf8')) as PptwebDeck[]));
  const out = resolve(a.out);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'results.json'), JSON.stringify(decks));
  await writeFile(
    join(out, 'summary.json'),
    JSON.stringify({ runs: a.merge, ...summarize(decks, a.worst) }, null, 1),
  );
  console.log(`merged ${decks.length} deck(s) into ${join(out, 'summary.json')}`);
}

export async function runPptweb(argv: readonly string[]): Promise<void> {
  const a = parsePptwebArgs(argv);
  if (a.merge.length) return merge(a);
  const out = resolve(a.out);
  a.corpus = resolve(a.corpus);
  await mkdir(out, { recursive: true });
  const decks = corpusDecks(
    JSON.parse(await readFile(join(a.corpus, 'manifest.json'), 'utf8')),
    await readFile(join(a.corpus, 'renderings-manifest.csv'), 'utf8'),
  ).filter((d) => deckPicked(d, a));
  if (!decks.length) throw new Error('no decks picked');
  const chromium = a.chromium ?? (await findChromium({ system: true })) ?? 'chromium';
  const installed = await hostFamilies();
  // Each family as this machine draws it: installed, a metric-compatible face, or another family's face.
  const known = new Map<string, HostStatus>();
  hostStatus = async (name: string) => {
    const k = name.trim().toLowerCase();
    let v = known.get(k);
    if (!v) {
      const face = installed.has(k) ? undefined : await fcMatch(fcFamily(name)).catch(() => undefined);
      v = installed.has(k) ? 'installed' : face && !isStandIn(name, face) ? 'metric' : 'substitute';
      known.set(k, v);
    }
    return v;
  };
  const host = (name: string) => known.get(name.trim().toLowerCase()) ?? 'substitute';
  const hub = new HubFaces(
    resolve(a.fontCache ?? join(tmpdir(), 'ordo-fidelity-fonts')),
    a.tryFaces ? (JSON.parse(await readFile(a.tryFaces, 'utf8')) as FaceTable) : {},
  );
  let started: Promise<NativeRenderer> | undefined;
  const renderer = () => (started ??= NativeRenderer.start(chromium));
  const results: PptwebDeck[] = [];
  try {
    for (const d of decks) {
      const done = join(out, deckFolder(d), 'result.json');
      let r: PptwebDeck;
      if (a.resume && existsSync(done)) r = JSON.parse(await readFile(done, 'utf8')) as PptwebDeck;
      else {
        try {
          r = await runDeck(d, a, out, chromium, renderer, host, hub);
        } catch (e) {
          r = {
            label: deckLabel(d),
            folder: deckFolder(d),
            category: d.category,
            features: d.features,
            slides: [],
            embedded: [],
            notes: [`failed: ${(e as Error).message.slice(0, 300)}`],
            ms: {},
          };
        }
      }
      results.push(r);
      await writeFile(join(out, 'results.json'), JSON.stringify(results));
      const m = (e: PptwebEngine) => {
        const xs = r.slides.flatMap((s) => (s.scores[e] ? [s.scores[e]!.blur] : []));
        return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : undefined;
      };
      console.log(
        `${r.label.padEnd(16)} ${String(r.slides.length).padStart(3)} slides  ${a.engines.map((e) => `${e} ${fmt(m(e))}`).join('  ')}${r.notes.length ? `  (${r.notes.length} note(s))` : ''}`,
      );
    }
  } finally {
    if (started) await (await started.catch(() => undefined))?.close();
  }
  const s = summarize(results, a.worst);
  await writeFile(join(out, 'summary.json'), JSON.stringify(s, null, 1));
  const line = (row: typeof s.overall) =>
    s.engines
      .map((e) => `${e} ${fmt(row.means[e]?.ssim)}/${fmt(row.means[e]?.jpeg)}/${fmt(row.means[e]?.blur)}`)
      .join('  ');
  console.log(
    `\n${s.slides} slides (${s.tiers.use} use, ${s.tiers['down-weight']} down-weight, ${s.tiers.exclude} exclude)`,
  );
  console.log(`kept ${s.overall.slides} (ssim/jpeg/blur): ${line(s.overall)}`);
  for (const r of s.byCategory)
    console.log(`  ${r.key.padEnd(12)} ${String(r.slides).padStart(4)}  ${line(r)}`);
  console.log(`summary: ${join(out, 'summary.json')}`);
}
