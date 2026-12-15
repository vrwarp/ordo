import { deflateSync } from 'node:zlib';

/**
 * Seeding pictures of pre-rendered slides for the pictures specs (B1 Track D step 3), through the hub's own picture
 * route (`PUT /presentations/:id/prerenders/:key?size=`, design/29 §1.3) and nothing else: no product hook, no DB write.
 * The key is the hub's (its listing, `GET /presentations/:id/prerenders`), never computed here; the picture is a
 * synthetic one-colour PNG of EXACTLY the size the route asks (3840x2160 or 1920x1080), so the hub's header check passes.
 * A spec seeds before Go live (the ordinary case) or during a service: the route accepts a key of the live service
 * and refuses any other presentation's key with 503 `paused_during_service` until End service, and `seedPicture`
 * returns that refusal instead of throwing, so a spec can assert it.
 *
 * The API is the subset of Playwright's `APIRequestContext` the helper uses (`get`, `put`), so a vitest test can drive
 * a hub started in-process with `fetch` (prerender-seed.test.ts).
 */

/** What the helper reads of a response: Playwright's `APIResponse` has these. */
export type SeedResponse = { status(): number; json(): Promise<unknown>; text(): Promise<string> };
/** The calls the helper makes, relative to the hub's `/api/v1/` (as the specs' `api` context). */
export type SeedApi = {
  get(url: string): Promise<SeedResponse>;
  put(url: string, opts: { data: Buffer; headers?: Record<string, string> }): Promise<SeedResponse>;
};

export type PictureSize = 1920 | 3840;
/** The height of a picture of a width: 16:9 (design/29 §1.1 `PRERENDER_FRAME`). */
export const heightOf = (size: PictureSize): number => (size * 9) / 16;

/** One row of the hub's listing of a presentation's picture keys. */
export type ListedKey = { slideId: string; key: string; sizes: number[] };

/** The keys the hub lists for a presentation (newest revision first). */
export async function listedKeys(api: SeedApi, presentationId: string): Promise<ListedKey[]> {
  const r = await api.get(`presentations/${presentationId}/prerenders`);
  if (r.status() !== 200) throw new Error(`listing ${presentationId}: ${r.status()} ${await r.text()}`);
  return ((await r.json()) as { keys: ListedKey[] }).keys;
}

/**
 * The hub's key of a slide (the first listed for it: the listing is newest first), polling a little: a save writes its
 * rows before it returns, a font or picture change's job a moment later.
 */
export async function keyOf(
  api: SeedApi,
  presentationId: string,
  slideId?: string,
  opts: { timeoutMs?: number; not?: string } = {},
): Promise<string> {
  const until = Date.now() + (opts.timeoutMs ?? 10_000);
  for (;;) {
    const k = (await listedKeys(api, presentationId)).find(
      (x) => (slideId === undefined || x.slideId === slideId) && x.key !== opts.not,
    );
    if (k) return k.key;
    if (Date.now() > until)
      throw new Error(`no picture key for ${presentationId}${slideId ? ` slide ${slideId}` : ''}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const made = new Map<string, Buffer>();

/**
 * A `w` x `h` opaque PNG of one colour (colour type 2, 8 bits): a picture whose pixels a spec can check on the screen.
 * Kept per size, colour and noise (a 3840 one deflates in about a tenth of a second). `noise` (0 to 1) makes that share of
 * the rows random bytes, for a file of a real picture's size (about 0.35 gives 9 MB at 3840, as a detailed slide's).
 */
export function picturePng(
  w: number,
  h: number,
  rgb: readonly [number, number, number] = [32, 96, 160],
  noise = 0,
): Buffer {
  const id = `${w}x${h}:${rgb.join(',')}:${noise}`;
  const hit = made.get(id);
  if (hit) return hit;
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.alloc(row.length * h);
  let seed = (rgb[0] * 65_536 + rgb[1] * 256 + rgb[2] + 1) >>> 0;
  const noisy = Math.round(h * Math.min(1, Math.max(0, noise)));
  for (let y = 0; y < h; y++) {
    row.copy(raw, y * row.length);
    if (y >= noisy) continue;
    for (let x = y * row.length + 1; x < (y + 1) * row.length; x++) {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      raw[x] = seed >>> 24;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  made.set(id, png);
  return png;
}

export type Seeded =
  | { ok: true; status: number; key: string; size: PictureSize; file: string }
  | { ok: false; status: number; key: string; size: PictureSize; code?: string; message: string };

/**
 * PUT one picture of a pre-rendered slide at `size` (the hub's key unless `key` is given; `rgb` its colour). Returns the
 * stored file's hash, or the refusal (status and code, e.g. 503 `paused_during_service` for another presentation's key
 * during a service, 409 `unknown_key`).
 */
export async function seedPicture(
  api: SeedApi,
  presentationId: string,
  opts: {
    size: PictureSize;
    slideId?: string;
    key?: string;
    rgb?: readonly [number, number, number];
    /** `picturePng`'s noise: 0 (one colour) unless given. */
    noise?: number;
    madeBy?: string;
  },
): Promise<Seeded> {
  const key = opts.key ?? (await keyOf(api, presentationId, opts.slideId));
  const r = await api.put(
    `presentations/${presentationId}/prerenders/${key}?size=${opts.size}&madeBy=${encodeURIComponent(opts.madeBy ?? 'e2e-seed')}`,
    {
      data: picturePng(opts.size, heightOf(opts.size), opts.rgb, opts.noise),
      headers: { 'content-type': 'image/png' },
    },
  );
  const status = r.status();
  if (status === 200 || status === 201)
    return { ok: true, status, key, size: opts.size, file: ((await r.json()) as { hash: string }).hash };
  const text = await r.text();
  let code: string | undefined;
  try {
    code = (JSON.parse(text) as { error?: { code?: string } }).error?.code;
  } catch {
    // not JSON: the message says it
  }
  return { ok: false, status, key, size: opts.size, ...(code ? { code } : {}), message: text.slice(0, 300) };
}

/** Both sizes of a slide's picture, the 1920 copy first as the bake uploads them. Throws on a refusal. */
export async function seedBothSizes(
  api: SeedApi,
  presentationId: string,
  opts: { slideId?: string; key?: string; rgb?: readonly [number, number, number]; noise?: number } = {},
): Promise<{ key: string; files: Record<PictureSize, string> }> {
  const key = opts.key ?? (await keyOf(api, presentationId, opts.slideId));
  const files = {} as Record<PictureSize, string>;
  for (const size of [1920, 3840] as const) {
    const s = await seedPicture(api, presentationId, { ...opts, key, size });
    if (!s.ok) throw new Error(`picture ${size} of ${presentationId}: ${s.status} ${s.message}`);
    files[size] = s.file;
  }
  return { key, files };
}
