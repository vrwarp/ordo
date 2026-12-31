/**
 * What was chosen in Google's picker, as files like those of this computer (design/48 §4): Google Slides as PowerPoint,
 * which Google makes, everything else as it is. The page fetches them from Google itself; only a Google Slides deck over
 * Google's limit for that comes by way of the hub.
 */
import { appHeaders } from '@ordo/client';
import { API_PREFIX, type DriveSlidesReq } from '@ordo/protocol';
import type { Picked, PickedFile } from '../lib/googlePicker.ts';

const SLIDES = 'application/vnd.google-apps.presentation';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const FILES = 'https://www.googleapis.com/drive/v3/files/';
/** How long one file may take, a large one over a church's connection too. */
const FILE_MS = 15 * 60_000;

/** The kinds that become slides, with the ending the import knows each by: a name in Drive may have none. */
const KINDS: Readonly<Record<string, { ext: string }>> = {
  [SLIDES]: { ext: 'pptx' },
  [PPTX]: { ext: 'pptx' },
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow': { ext: 'ppsx' },
  'application/vnd.openxmlformats-officedocument.presentationml.template': { ext: 'potx' },
  'application/vnd.ms-powerpoint.presentation.macroenabled.12': { ext: 'pptm' },
  'application/pdf': { ext: 'pdf' },
};
/** What the picker offers. `pdf`: whether PDF pages can be imported now. */
export const driveTypes = (pdf: boolean): string[] =>
  Object.keys(KINDS)
    .filter((t) => pdf || t !== 'application/pdf')
    // Google's own spelling of the one that has capitals.
    .map((t) => t.replace('macroenabled', 'macroEnabled'));

/** Why a file did not come. `download`: Google's page that downloads it as PowerPoint, which has no limit. */
export type DriveMiss = { name: string; why: string; download?: string };

const TOO_LARGE = 'Google converts only up to 10 MB of slides for other apps, and this deck is larger.';
const GONE = 'Google did not hand over this file. Check that you can open it in Google Drive.';
const NO_COPY = 'The owner of this file does not let others download it.';
const NO_NET = 'The connection to Google was lost. Try again.';

class Miss extends Error {
  readonly large: boolean;
  constructor(why: string, large = false) {
    super(why);
    this.large = large;
  }
}

/** Google's word for what is wrong, from an answer that is no file. */
async function reasonOf(res: Response): Promise<string | undefined> {
  const said = (await res.json().catch(() => undefined)) as
    | { error?: { errors?: { reason?: string }[] } }
    | undefined;
  return said?.error?.errors?.[0]?.reason;
}

function named(f: PickedFile): string {
  const ext = KINDS[f.mimeType.toLowerCase()]?.ext;
  // "Sunday.pptx" converted to Google Slides keeps that name; the file is a .pptx again.
  return !ext || f.name.toLowerCase().endsWith(`.${ext}`) ? f.name : `${f.name}.${ext}`;
}

async function fetchOne(f: PickedFile, token: string): Promise<File> {
  const signal = AbortSignal.timeout(FILE_MS);
  const own = f.mimeType === SLIDES;
  const at = `${FILES}${encodeURIComponent(f.id)}`;
  const res = await fetch(
    own ? `${at}/export?mimeType=${encodeURIComponent(PPTX)}` : `${at}?alt=media&supportsAllDrives=true`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        ...(f.resourceKey ? { 'x-goog-drive-resource-keys': `${f.id}/${f.resourceKey}` } : {}),
      },
      signal,
    },
  );
  if (res.ok) return new File([await res.blob()], named(f), { type: own ? PPTX : f.mimeType });
  const reason = await reasonOf(res);
  if (own && reason === 'exportSizeLimitExceeded') return viaHub(f, token, signal);
  throw new Miss(/^cannot(Download|Export)/.test(reason ?? '') ? NO_COPY : GONE);
}

/** The hub may fetch the address without the limit, which this page may not (apps/hub/src/drive.ts). */
async function viaHub(f: PickedFile, token: string, signal: AbortSignal): Promise<File> {
  const ask: DriveSlidesReq = { id: f.id, token, ...(f.resourceKey ? { resourceKey: f.resourceKey } : {}) };
  try {
    const res = await fetch(`${API_PREFIX}/drive/slides`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...appHeaders() },
      body: JSON.stringify(ask),
      signal,
    });
    if (res.ok) return new File([await res.blob()], named(f), { type: PPTX });
  } catch {
    // The hub is away, or the file broke off on its way: Google's own download is left.
  }
  throw new Miss(TOO_LARGE, true);
}

/** Every chosen file, one after another, and what did not come. */
export async function driveFiles(
  { files, token }: Picked,
  tell: (name: string, n: number) => void = () => undefined,
): Promise<{ files: File[]; missed: DriveMiss[] }> {
  const out: File[] = [];
  const missed: DriveMiss[] = [];
  for (const [i, f] of files.entries()) {
    tell(f.name, i + 1);
    try {
      out.push(await fetchOne(f, token));
    } catch (e) {
      missed.push({
        name: f.name,
        why: e instanceof Miss ? e.message : NO_NET,
        ...(e instanceof Miss && e.large
          ? { download: `https://docs.google.com/presentation/d/${encodeURIComponent(f.id)}/export/pptx` }
          : {}),
      });
    }
  }
  return { files: out, missed };
}
