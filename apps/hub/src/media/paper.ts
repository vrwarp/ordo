/**
 * A song's PDF, or photographs of its sheet, as pictures of its pages for iPads (prd/16 PDF-1 to PDF-3; design/44 §3). It is
 * drawn when it is attached, so that one that does not open is refused then. The headings its text has are kept for the
 * marks (`proposedMarks`), and the key it names.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseKey, parseSectionLabel, type SongPdf } from '@ordo/domain';
import { errorMessage, HttpError } from '../errors.ts';
import { ToolError } from './tools.ts';
import { probe, runTool } from './ffmpeg.ts';

/** The long side of a page, pixels: an iPad's screen, and enough to enlarge a little. */
const LONG_SIDE = 2200;
const MOST_PAGES = 60;
const PAGE_MS = 60_000;

export type Paper = { pages: string[]; ratios: number[]; found: NonNullable<SongPdf['found']>; key?: string };

const refused = (why: string) => new HttpError(422, 'unreadable_pdf', why);

export async function pdfPaper(pdf: string, dir: string, signal?: AbortSignal): Promise<Paper> {
  const o = { timeoutMs: PAGE_MS, signal };
  try {
    await runTool(
      'pdftoppm',
      [
        '-jpeg',
        '-jpegopt',
        'quality=86',
        '-scale-to',
        String(LONG_SIDE),
        '-l',
        String(MOST_PAGES + 1),
        pdf,
        join(dir, 'p'),
      ],
      o,
    );
  } catch (e) {
    if (e instanceof ToolError && e.missing)
      throw new HttpError(
        501,
        'pdf_unavailable',
        'This hub cannot read PDF files. Ask whoever set it up (poppler-utils is missing).',
      );
    if (/password/i.test(errorMessage(e)))
      throw refused('This PDF needs a password. Save it without one, and add it again.');
    throw refused('This PDF does not open: it is damaged, or it is no PDF.');
  }
  const pages = (await readdir(dir))
    .filter((f) => /^p-\d+\.jpg$/.test(f))
    .sort((a, b) => Number(a.slice(2, -4)) - Number(b.slice(2, -4)))
    .map((f) => join(dir, f));
  if (!pages.length) throw refused('This PDF has no pages.');
  if (pages.length > MOST_PAGES)
    throw refused(`This PDF has more than ${MOST_PAGES} pages. Add the song's own pages.`);
  const text = await runTool(
    'pdftotext',
    ['-bbox-layout', '-l', String(MOST_PAGES), pdf, join(dir, 'text')],
    o,
  )
    .then(() => readFile(join(dir, 'text'), 'utf8'))
    .catch(() => '');
  return { pages, ratios: await ratiosOf(pages), ...readHeadings(text) };
}

/** Photographs of a sheet, a page each. */
export async function photoPaper(
  photos: readonly string[],
  dir: string,
  signal?: AbortSignal,
): Promise<Paper> {
  const pages: string[] = [];
  for (const [i, photo] of photos.entries()) {
    const out = join(dir, `p-${i + 1}.jpg`);
    try {
      await runTool(
        'ffmpeg',
        [
          '-hide_banner',
          '-nostdin',
          '-v',
          'error',
          '-y',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          photo,
          '-frames:v',
          '1',
          '-vf',
          `scale='min(${LONG_SIDE},iw)':'min(${LONG_SIDE},ih)':force_original_aspect_ratio=decrease`,
          '-q:v',
          '3',
          out,
        ],
        { timeoutMs: PAGE_MS, signal },
      );
    } catch {
      throw refused('This picture does not open.');
    }
    pages.push(out);
  }
  return { pages, ratios: await ratiosOf(pages), found: [] };
}

async function ratiosOf(pages: readonly string[]): Promise<number[]> {
  const out: number[] = [];
  for (const p of pages) {
    const v = (await probe(p, PAGE_MS)).video;
    const r = (v?.width ?? 1) / (v?.height ?? 1);
    out.push(Math.round(Math.min(20, Math.max(0.05, r)) * 10_000) / 10_000);
  }
  return out;
}

const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** What pdftotext's `-bbox-layout` says: the lines that name a section, and the key. */
export function readHeadings(xml: string): Pick<Paper, 'found' | 'key'> {
  const found: Paper['found'] = [];
  let key: string | undefined;
  xml
    .split('<page ')
    .slice(1)
    .forEach((page, n) => {
      const height = Number(/height="([\d.]+)"/.exec(page)?.[1]) || 1;
      for (const m of page.matchAll(/<line [^>]*yMin="([\d.]+)"[^>]*>([\s\S]*?)<\/line>/g)) {
        const text = plain(m[2]!);
        // "(original key: C)" is not the key of this sheet.
        if (n === 0 && !key && !/\boriginal\s+key\b/i.test(text)) {
          const k = /\bkey\b\s*(?:of|[:=–-])?\s*([A-G][#b♯♭]?m?)(?![\w#♯])/i.exec(text)?.[1];
          if (k && parseKey(k)) key = k;
        }
        if (text.length > 40 || found.length >= 200 || !parseSectionLabel(text)) continue;
        const y = Math.min(1, Math.max(0, Number(m[1]) / height));
        found.push({ text, page: n, y: Math.round(y * 10_000) / 10_000 });
      }
    });
  return { found, ...(key ? { key } : {}) };
}
