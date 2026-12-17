/// <reference lib="webworker" />
/**
 * The font decode worker (C4, track B; ORDO_BROWSER_FONTS): one embedded font part of a deck decoded with the hub's
 * decoder (`@ordo/importers/fonts/eot.ts`, the hub's pool task `eot`), started by the import worker only for a deck
 * that lists embedded faces (`fontDecodeClient.ts`) and terminated with it. Imports nothing but the decoder: a phone
 * never loads it (`pageSets.ts`), and the first load never holds it. The part comes in transferred; the TrueType goes
 * back transferred.
 */
import { eotTask } from '@ordo/importers/fonts/eot.ts';
import type { FontDecodeIn, FontDecodeOut } from './fontDecodeClient.ts';

const post = (m: FontDecodeOut, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = (ev: MessageEvent<FontDecodeIn>) => {
  const m = ev.data;
  if (m?.t !== 'decode') return;
  try {
    const out = eotTask({ buf: m.buf, part: m.part });
    post({ t: 'done', id: m.id, out }, 'ttf' in out ? [out.ttf.buffer as ArrayBuffer] : []);
  } catch (e) {
    post({ t: 'error', id: m.id, message: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
  }
};
