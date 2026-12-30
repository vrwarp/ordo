import { initialState } from '@ordo/live-state';
import { bandAnswer } from './band.ts';
import { answersAway, AWAY_CAPABILITIES } from './away.ts';
import type { HubCapabilities } from '@ordo/protocol';
import { ZodError } from 'zod';
import { answerDecks } from './answerDecks.ts';
import { answerFolders, answerPlaylistFolders } from './answerFolders.ts';
import { answerFonts } from './answerFonts.ts';
import { answerImports } from './answerImports.ts';
import { answerFiles, answerMedia } from './answerMedia.ts';
import { answerPlaylists } from './answerPlaylists.ts';
import { answerOutput, answerSettings } from './answerSettings.ts';
import { answerThemes } from './answerThemes.ts';
import {
  NeedsHub,
  env,
  fail,
  getDoc,
  json,
  library,
  notInDemo,
  putDoc,
  save,
  startRequest,
  type Ask,
  type LibraryAsk,
  type Res,
} from './env.ts';

export { type LocalHubEnv, setLocalHub } from './env.ts';
export { demoParse, demoUsesScene } from './importDocument.ts';

const VERSION = '0.1.0-demo';

/** A `.parse` failure as the hub's `validate()` reports it: one line, the first few issues. */
function invalid(e: ZodError, what = 'body'): string {
  const msg = e.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || what}: ${i.message}`)
    .join('; ');
  return `Invalid ${what}: ${msg}`;
}

/** Route one API request (path after `/api/v1`). */
export async function handle(req: Request): Promise<Res> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/api\/v1/, '');
  const m = req.method;
  const seg = path.split('/').filter(Boolean);
  const ask: Ask = { m, path, seg, req, url };
  startRequest();
  if (env.away && !answersAway(m, path)) return notInDemo('This');
  try {
    // ---- session: one visitor, always the operator
    if (path === '/auth/me')
      return json({ role: 'operate', setupRequired: false, version: VERSION, domain: '' });
    if (path === '/auth/pins') return notInDemo('Changing the PINs');
    if (seg[0] === 'auth') return json({ ok: true });
    if (path === '/health') return json({ ok: true, demo: true, version: VERSION });
    // design/27 M9: what the server tools allow. The pages demo has no LibreOffice and no poppler-utils, but
    // it imports PowerPoint (parsed in the browser, without LibreOffice: `art` false, so what ordo cannot draw
    // is listed on its slide) and PDF files, and shows its placeholder pictures where a hub's tools would draw
    // a whole page (a picture import, 'Show original', a picture-class slide, a PDF page), so the operator
    // offers those (`importDocumentUpload`, the pptx-reference route).
    if (path === '/capabilities')
      return json(
        env.away
          ? AWAY_CAPABILITIES
          : ({
              libreoffice: { state: 'absent' },
              pdf: true,
              documents: ['pptx', 'ppsx', 'potx', 'pptm', 'pdf'],
              pptx: { pictures: true, reference: true, referencePdf: false, art: false },
              // No picture routes in the demo: pictures of heavy slides are never made here.
              prerender: { state: 'off' },
            } satisfies HubCapabilities),
      );

    // ---- the band's page (design/44)
    const band = env.away ? undefined : await bandAnswer({ library, save, getDoc, putDoc }, m, seg, req);
    if (band) return band;
    if (seg[0] === 'band') return notInDemo('This');

    // ---- the reset button

    if (path === '/demo/reset' && m === 'POST') {
      await env.clear?.();
      return json({ ok: true });
    }
    const file = await answerFiles(ask);
    if (file) return file;

    const l = await library();
    const withLibrary: LibraryAsk = { ...ask, l };

    // ---- live: the browser is the authority; the "hub" is always idle
    if (path === '/live') return json({ seq: 0, state: initialState() });
    if (path === '/live/summary') return json({ seq: 0, mode: 'idle', lockedPresentationIds: [] });
    if (path === '/live/events' || path === '/actions')
      return fail(503, 'no_hub', 'The demo runs the service in the browser');
    if (path === '/cache/manifest') return json({ manifestId: '', files: [] });
    const output = await answerOutput(withLibrary);
    if (output) return output;

    // ---- library
    if (path === '/library/snapshot') return json(l);
    const answer =
      (await answerSettings(withLibrary)) ??
      (await answerDecks(withLibrary)) ??
      (await answerPlaylists(withLibrary)) ??
      (await answerThemes(withLibrary)) ??
      (await answerPlaylistFolders(withLibrary)) ??
      (await answerFolders(withLibrary)) ??
      (await answerMedia(withLibrary)) ??
      (await answerFonts(withLibrary)) ??
      (await answerImports(withLibrary));
    if (answer) return answer;

    if (seg[0] === 'backup') return notInDemo('Backups');
    if (seg[0] === 'diagnostics') return notInDemo('The diagnostics export');
    return fail(404, 'not_found', `${m} ${path} is not part of the demo`);
  } catch (e) {
    if (e instanceof NeedsHub) return notInDemo(e.message);
    if (e instanceof ZodError) return fail(400, 'bad_request', invalid(e));
    // `req.json()` on a body that is not JSON.
    if (e instanceof SyntaxError) return fail(400, 'bad_request', `Invalid body: ${e.message}`);
    if ((e as Error)?.name === 'QuotaExceededError')
      return fail(
        507,
        'no_room',
        'This computer’s disk is full, so nothing of it was kept. Delete something large, then try again.',
      );
    return fail(500, 'internal', (e as Error).message);
  }
}
