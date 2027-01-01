/** A document's kind, and the form that sends one (`POST /import/document`). */
import { z } from 'zod';
import { badRequest, HttpError } from './errors.ts';
import type { ImportInto, PptxImportOptions } from './pptx/shared.ts';
import { extOf, sniff } from './store.ts';
import type { HubTools } from './tools.ts';

/**
 * What `POST /import/document` does with a PowerPoint (design/27 §2, §3.2): 'native' (the default) imports
 * editable slides (`pptx-native`); 'libreoffice' imports one picture per slide (`document`). 'pptx-preview',
 * a renderer since removed, is still accepted from old clients and imports natively. 'native' exists only in this form field and the job payload:
 * the stored `PptxRenderer` is not widened, and native imports record `source.native` instead.
 */
export const DocumentImportRenderer = z.enum(['native', 'libreoffice', 'pptx-preview']);
export type DocumentImportForm = {
  renderer: 'native' | 'libreoffice';
  /** The native import's options; only the fields that were sent. */
  options: PptxImportOptions;
  /** `folderId`, and `aside=1`: archived from the start, for a deck only its slides are wanted of. */
  into?: ImportInto;
};

/**
 * The PowerPoint family the import reads (design/27 M9): decks, shows (.ppsx), templates (.potx) and
 * macro-enabled decks (.pptm), whose macro part is never read (`deckParts.ts` `SKIPPED_PART`).
 */
export const PPTX_EXTS: ReadonlySet<string> = new Set(['pptx', 'ppsx', 'potx', 'pptm']);
/** The compound-file signature of PowerPoint 97-2003 (.ppt, .pps, .pot). */
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ODP_MIME = 'application/vnd.oasis.opendocument.presentation';
/** What a volunteer does with a presentation the import cannot read. */
export const SAVE_AS_PPTX =
  'Open it in PowerPoint, Keynote or LibreOffice Impress and save it as .pptx, then import that file.';
/** An uploaded PDF of reference pictures (PowerPoint's own export of the deck, design/27 M9). */
export const MAX_REFERENCE_PDF_BYTES = 256 * 1024 * 1024;

/**
 * The `mimetype` an OpenDocument zip stores first and uncompressed (ODF 1.2 §3.3), from the upload's first
 * bytes; undefined for any other zip.
 */
function zipMimetype(b: Uint8Array): string | undefined {
  const u16 = (o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
  if (b[0] !== 0x50 || b[1] !== 0x4b || b[2] !== 3 || b[3] !== 4 || u16(8) !== 0) return undefined;
  const nameLen = u16(26);
  const extra = u16(28);
  const size = u16(18) + u16(20) * 65_536;
  if (nameLen !== 8 || size > 100) return undefined;
  const at = 30 + nameLen + extra;
  if (String.fromCharCode(...b.subarray(30, 38)) !== 'mimetype' || at + size > b.length) return undefined;
  return String.fromCharCode(...b.subarray(at, at + size));
}

/**
 * What `POST /import/document` does with an upload, from its first bytes and its name (design/27 M9): a PDF,
 * a PowerPoint of the OOXML family (a zip named .pptx, .ppsx, .potx or .pptm), or a refusal. PowerPoint
 * 97-2003 (compound file), OpenDocument (.odp) and Keynote (.key) files are refused with how to save them as
 * .pptx: converting them would hand an upload nothing can sanitise to an office suite (design/21).
 */
export function documentKind(
  head: Uint8Array,
  filename: string,
): { kind: 'pdf' | 'pptx' } | { refused: string } {
  const s = sniff(head);
  if (s?.kind === 'pdf') return { kind: 'pdf' };
  const ext = extOf(filename);
  if (CFB_MAGIC.every((x, i) => head[i] === x) || ext === 'ppt' || ext === 'pps' || ext === 'pot')
    return { refused: `PowerPoint 97-2003 files (.ppt, .pps) cannot be imported. ${SAVE_AS_PPTX}` };
  if (ext === 'odp' || (s?.kind === 'zip' && zipMimetype(head) === ODP_MIME))
    return { refused: `OpenDocument presentations (.odp) cannot be imported. ${SAVE_AS_PPTX}` };
  if (ext === 'key') return { refused: `Keynote presentations (.key) cannot be imported. ${SAVE_AS_PPTX}` };
  if (s?.kind === 'zip' && PPTX_EXTS.has(ext)) return { kind: 'pptx' };
  return { refused: 'Upload a PowerPoint file (.pptx, .ppsx, .potx, or .pptm) or a .pdf file.' };
}

/** `POST /import/document`'s form fields; an unknown value is refused (400), absent fields are defaults. */
export function documentImportForm(fields: Readonly<Record<string, string>>): DocumentImportForm {
  const own = (k: string) => (Object.hasOwn(fields, k) ? fields[k] : undefined);
  const asked = DocumentImportRenderer.safeParse(own('renderer') || 'native');
  if (!asked.success) throw badRequest('renderer must be native or libreoffice');
  // An old client's 'pptx-preview' request (the renderer is gone) imports natively.
  const renderer = asked.data === 'libreoffice' ? 'libreoffice' : 'native';
  const options: PptxImportOptions = {};
  for (const key of ['extendBackgrounds', 'transitionSounds'] as const) {
    const v = own(key);
    if (v === undefined || v === '') continue;
    if (v === '1' || v === 'true' || v === 'on') options[key] = true;
    else if (v === '0' || v === 'false' || v === 'off') options[key] = false;
    else throw badRequest(`${key} must be 1 or 0`);
  }
  const into: ImportInto = {
    ...(own('folderId') ? { folderId: own('folderId')!.slice(0, 200) } : {}),
    ...(own('aside') === '1' ? { archived: true } : {}),
  };
  return { renderer, options, ...(Object.keys(into).length ? { into } : {}) };
}

/** The wait a 503 asks for while LibreOffice is still being checked (`Retry-After`, s). */
const LIBREOFFICE_CHECKING_RETRY_S = 30;
/** The wait a 503 asks for while LibreOffice does not answer (`HubTools.recheck` probes it once a minute). */
const LIBREOFFICE_BROKEN_RETRY_S = 120;

/**
 * Refuse a request that needs LibreOffice when this hub cannot run it now (design/27 M9), once the caller
 * waited for the probes (`tools.settled()`): 501 `libreoffice_unavailable` with `absent` when it has none
 * ('absent', 'off'); 503 with a retry hint while it is still being checked after that wait (a slow cold
 * start) or does not answer ('broken': probed again in the background, `recheck`), since it may be there in a
 * minute.
 */
export function needLibreOffice(tools: HubTools, absent: string): void {
  if (tools.has('libreoffice')) return;
  const state = tools.libreoffice().state;
  if (state === 'checking')
    throw new HttpError(
      503,
      'libreoffice_checking',
      'LibreOffice is still starting on this hub. Try again in a minute.',
      { retryAfterS: LIBREOFFICE_CHECKING_RETRY_S },
    );
  if (state === 'broken') {
    void tools.recheck();
    throw new HttpError(
      503,
      'libreoffice_not_answering',
      'LibreOffice does not answer on this hub. Try again in a few minutes.',
      { retryAfterS: LIBREOFFICE_BROKEN_RETRY_S },
    );
  }
  throw new HttpError(501, 'libreoffice_unavailable', absent);
}
