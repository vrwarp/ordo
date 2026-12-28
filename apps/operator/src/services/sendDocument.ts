import { demoWithoutHub, upload, whileUploading } from '@ordo/client';
import type { Font } from '@ordo/domain';
import type { HubCapabilities, Job } from '@ordo/protocol';
import { decodesFontsHere, hubHasLibreOffice, keepsSlidesWhole, liftsAnchors } from '../lib/pptxImport.ts';
import { clientScene } from './pptxParse.ts';

/** Among the fields: the team whose deck it becomes, `booth` too (`homeStore.newIn`). */
export const PLACE_FIELD = 'place';

/** Send a PowerPoint or PDF file to the hub's import, read here first when the hub takes that; the job to follow. */
export async function sendDocument(
  f: File,
  o: {
    /** The import's form fields (`documentFields`, and where its deck goes). */
    fields: readonly [string, string][];
    extendBackgrounds: boolean;
    caps: HubCapabilities | undefined;
    fonts: Font[];
    live: boolean;
    onProgress: (phase: 'Reading' | 'Uploading', frac: number) => void;
  },
): Promise<Job> {
  const fd = new FormData();
  for (const [k, v] of o.fields) fd.append(k, v);
  // Parsed in the import worker whenever the hub imports it natively (a remembered 'Pictures' choice on a
  // hub without LibreOffice too), for the LibreOffice the hub has or lacks (design/27 M9); never while a
  // playlist is live, and on any failure or timeout the hub parses it (`services/pptxParse.ts`).
  const here = o.fields.some(([k, v]) => k === 'renderer' && v === 'native');
  o.onProgress(here ? 'Reading' : 'Uploading', 0);
  const alone = demoWithoutHub();
  if (here) {
    const read = {
      file: f,
      name: f.name,
      extendBackgrounds: o.extendBackgrounds,
      libreoffice: hubHasLibreOffice(o.caps),
      // Q24.b: heavy slides kept whole when the hub does (its last answer; unknown is no).
      wholeSlides: keepsSlidesWhole(o.caps),
      // B2: moving heavy slides kept whole too when the hub says so (its last answer; unknown is no).
      moving: liftsAnchors(o.caps),
      // C4: the deck's embedded faces decoded here too when the hub says so (its last answer; unknown is no).
      embeddedFonts: decodesFontsHere(o.caps),
      fonts: o.fonts,
      live: o.live && !alone,
      // Nobody else makes the clips ready there.
      ...(alone ? { clips: { convert: !o.live } } : {}),
      onProgress: (pct: number) => o.onProgress('Reading', pct * 0.5),
    };
    // Part of the upload: a booth computer that locked itself meanwhile would refuse the file.
    const parsed = await whileUploading(() => clientScene(read));
    if (parsed) fd.append('clientScene', parsed.scene, 'scene.json');
    if (parsed?.clips) {
      fd.append('clips', JSON.stringify(parsed.clips.map((c) => ({ key: c.key, try: c.try }))));
      for (const c of parsed.clips) if (c.file) fd.append(`clip:${c.key}`, c.file);
    }
    o.onProgress('Uploading', 0.5);
  }
  fd.append('file', f, f.name);
  // Not a field of the form: the hub has to know whose the job is before it reads the file.
  const team = fd.get(PLACE_FIELD);
  fd.delete(PLACE_FIELD);
  const query = typeof team === 'string' ? `?place=${encodeURIComponent(team)}` : '';
  return upload<Job>(`/import/document${query}`, fd, (pct) =>
    o.onProgress('Uploading', here ? 0.5 + pct * 0.5 : pct),
  );
}
