/**
 * The files of a font match (`@ordo/domain` standins.ts): the faces the table names, each at exactly its weight, from
 * Google Fonts or, for an included face, from the hub's own folder (`included.ts`) without any network.
 * Everything is kept in memory until all of it is here; the caller stores and commits it (`FontService.matchJob`).
 */
import type { FontMatch, FontMatchFace, FontStandIn } from '@ordo/domain';
import type { FetchLike } from '../config.ts';
import { sniff } from '../store.ts';
import { readIncluded } from './included.ts';
import { cssUrl, DESKTOP_CHROME_UA, parseFontCss } from './google.ts';
import { isVariableFont } from './sfnt.ts';

export const MATCH_LIMITS = {
  /** Files asked for at once (a Korean weight comes in 93). */
  parallel: 6,
  /** One request, its body included. */
  timeoutMs: 20_000,
  /** The waits before the second and the third try of a request the network, a 429 or a 5xx failed. */
  retryMs: [500, 1500],
  /** Bytes of one file, and of a whole match (the largest of the table is under 2 MB). */
  fileBytes: 8 * 1024 * 1024,
  totalBytes: 48 * 1024 * 1024,
} as const;

/** A match's face, or one unicode-range slice of it from Google. Those on one file share `buf`. */
export type MatchFile = {
  /** The weight it is registered under. */
  weight: number;
  style: 'normal' | 'italic';
  standIn: FontStandIn;
  source: 'google' | 'bundled';
  unicodeRange?: string;
  buf: Uint8Array;
  ext: string;
};

/** What a face of the table says of its files' rows. */
const rowOf = (face: FontMatchFace): Pick<MatchFile, 'weight' | 'style' | 'standIn'> => ({
  weight: face.weight,
  style: face.style ?? 'normal',
  standIn: { family: face.family, weight: face.faceWeight, ...(face.scale ? { scale: face.scale } : {}) },
});

type Deps = {
  fetch: FetchLike;
  /** The folder of the included faces. */
  includedDir: string;
  signal: AbortSignal;
  log(m: string): void;
  progress(f: number): void;
};

export async function matchFiles(match: FontMatch, d: Deps): Promise<MatchFile[]> {
  const included: MatchFile[] = [];
  const own = new Map<string, { buf: Uint8Array; ext: string }>();
  for (const face of match.faces) {
    if (!face.included) continue;
    const name = `${face.family} ${face.faceWeight}`;
    let file = own.get(name);
    if (!file) {
      const buf = await readIncluded(face, d.includedDir);
      own.set(name, (file = { buf, ext: fixedFont(buf, name, OWN) }));
    }
    included.push({ ...rowOf(face), source: 'bundled', ...file });
  }
  if (own.size) d.log(`${own.size} file(s) that come with ordo`);
  const faces = match.faces.filter((f) => !f.included);
  return faces.length ? [...included, ...(await downloadFaces(faces, d))] : included;
}

async function downloadFaces(faces: readonly FontMatchFace[], d: Deps): Promise<MatchFile[]> {
  const slices: (Omit<MatchFile, 'buf' | 'ext'> & { url: string; name: string })[] = [];
  for (const face of faces) {
    const style = face.style ?? 'normal';
    const name = `${face.family} ${face.faceWeight}${face.style ? ' italic' : ''}`;
    // One weight per request: asked for several, Google answers with one variable file for all of them.
    const css = await request(cssUrl(face.family, face.faceWeight, face.style), name, d, (r) => r.text());
    const parsed = parseFontCss(css);
    if (!parsed.length) throw new Error(`Google Fonts sent no font files for ${name}`);
    for (const p of parsed) {
      const same = p.family.toLowerCase() === face.family.toLowerCase();
      if (!same || p.style !== style || p.weights[0] !== face.faceWeight)
        throw new Error(`Google Fonts sent ${p.family} ${p.weights[0]} ${p.style} instead of ${name}`);
      const u = new URL(p.url);
      if (u.protocol !== 'https:' || u.hostname !== 'fonts.gstatic.com')
        throw new Error(`Refusing font URL ${u.hostname}`);
      slices.push({
        ...rowOf(face),
        source: 'google',
        ...(p.unicodeRange ? { unicodeRange: p.unicodeRange } : {}),
        url: p.url,
        name,
      });
    }
    d.log(`${name}: ${parsed.length} face(s)`);
  }

  const wanted = [...new Map(slices.map((s) => [s.url, s.name] as const))];
  const files = new Map<string, { buf: Uint8Array; ext: string }>();
  let next = 0;
  let bytes = 0;
  // The first failure stops the other downloads.
  const stop = new AbortController();
  const signal = AbortSignal.any([d.signal, stop.signal]);
  let failure: unknown;
  const worker = async () => {
    while (next < wanted.length && !signal.aborted) {
      const [url, name] = wanted[next++]!;
      try {
        const buf = new Uint8Array(await request(url, name, { ...d, signal }, (r) => r.arrayBuffer()));
        bytes += buf.length;
        if (buf.length > MATCH_LIMITS.fileBytes || bytes > MATCH_LIMITS.totalBytes)
          throw new Error(`The files of ${name} are too large`);
        files.set(url, { buf, ext: fixedFont(buf, name, 'Google Fonts sent') });
        d.progress(files.size / wanted.length);
      } catch (e) {
        if (!stop.signal.aborted) failure = e;
        stop.abort();
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: MATCH_LIMITS.parallel }, worker));
  if (d.signal.aborted) throw new Error('cancelled');
  if (failure) throw failure;
  d.log(`${files.size} file(s), ${Math.round(bytes / 1024)} KB`);
  return slices.map(({ url, name: _n, ...s }) => ({ ...s, ...files.get(url)! }));
}

/** How `fixedFont`'s errors begin for an included face. */
const OWN = 'This installation of ordo has';

/**
 * The extension of a font file with one fixed weight; `from` begins the error that says what is wrong with it. A
 * variable file is refused: registered under another weight's label (Geom 300 as Avenir 400) it would draw at the
 * label's weight, not at the one that was chosen.
 */
function fixedFont(buf: Uint8Array, name: string, from: string): string {
  const s = sniff(buf);
  if (s?.kind !== 'font') throw new Error(`${from} a file for ${name} that is not a font`);
  let variable: boolean;
  try {
    variable = isVariableFont(buf);
  } catch (e) {
    throw new Error(`${from} a damaged file for ${name} (${(e as Error).message})`);
  }
  if (variable) throw new Error(`${from} a variable font for ${name}, not a fixed weight`);
  return s.ext;
}

type Answer = Awaited<ReturnType<FetchLike>>;

/** GET `url` and read its body, at most three tries (`MATCH_LIMITS`); the error says in plain words what failed. */
async function request<T>(
  url: string,
  name: string,
  d: Pick<Deps, 'fetch' | 'signal' | 'log'>,
  read: (r: Answer) => Promise<T>,
): Promise<T> {
  for (let i = 0; ; i++) {
    if (d.signal.aborted) throw new Error('cancelled');
    // 0: no answer, or its body broke off.
    let status = 0;
    try {
      const res = await d.fetch(url, {
        headers: { 'User-Agent': DESKTOP_CHROME_UA },
        signal: AbortSignal.any([d.signal, AbortSignal.timeout(MATCH_LIMITS.timeoutMs)]),
      });
      if (res.ok) return await read(res);
      status = res.status;
    } catch (e) {
      if (d.signal.aborted) throw new Error('cancelled');
      d.log(`${name}: ${(e as Error).message}`);
    }
    if (status && status !== 429 && status < 500)
      throw new Error(`Google Fonts does not have ${name} (HTTP ${status})`);
    const wait = MATCH_LIMITS.retryMs[i];
    if (wait === undefined)
      throw new Error(
        status
          ? `Google Fonts could not answer (HTTP ${status}). Try again later.`
          : 'The hub could not reach Google Fonts. Check its internet connection.',
      );
    await pause(wait, d.signal);
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}
