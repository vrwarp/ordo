/**
 * The emoji of a slide as a font of their own, for a TV that has none (design/46 §8): a cut of Twemoji
 * (assets/emoji, NOTICE.md there), a kilobyte or two for each. HarfBuzz cuts it. Its 0.4.8 is the last build tried that
 * keeps the colour tables: later ones leave shapes that draw as nothing (fonts-emoji.test.ts).
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** What HarfBuzz is called with: numbers are addresses in its memory. */
type Cutter = Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory };
const WRITABLE = 2;
const LAYOUT_FEATURES = 6;

const dev = import.meta.url.endsWith('.ts');
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

let ready: Promise<{ hb: Cutter; face: number }> | undefined;
async function open(): Promise<{ hb: Cutter; face: number }> {
  const wasm = dev
    ? createRequire(import.meta.url).resolve('harfbuzzjs/hb-subset.wasm')
    : at('./emoji/hb-subset.wasm');
  const [code, font] = await Promise.all([
    readFile(wasm),
    readFile(at(dev ? '../../assets/emoji/Twemoji.ttf' : './emoji/Twemoji.ttf')),
  ]);
  const { instance } = await WebAssembly.instantiate(code);
  const hb = instance.exports as unknown as Cutter;
  hb._initialize?.();
  const p = hb.malloc!(font.length);
  new Uint8Array(hb.memory.buffer).set(font, p);
  const blob = hb.hb_blob_create!(p, font.length, WRITABLE, 0, 0);
  const face = hb.hb_face_create!(blob, 0);
  hb.hb_blob_destroy!(blob);
  return { hb, face };
}

/** A font with the characters of `text`, and what they make together (flags, families, skin tones). */
export async function emojiFont(text: string): Promise<Buffer> {
  ready ??= open();
  ready.catch(() => {
    ready = undefined;
  });
  const { hb, face } = await ready;
  const input = hb.hb_subset_input_create_or_fail!();
  if (!input) throw new Error('No room to cut a font.');
  let cut = 0;
  try {
    // What joins characters is among the features: all of them.
    const features = hb.hb_subset_input_set!(input, LAYOUT_FEATURES);
    hb.hb_set_clear!(features);
    hb.hb_set_invert!(features);
    const chars = hb.hb_subset_input_unicode_set!(input);
    for (const c of text) hb.hb_set_add!(chars, c.codePointAt(0)!);
    cut = hb.hb_subset_or_fail!(face, input);
    if (!cut) throw new Error('The emoji font could not be cut.');
    const blob = hb.hb_face_reference_blob!(cut);
    try {
      const from = hb.hb_blob_get_data!(blob, 0);
      return Buffer.from(new Uint8Array(hb.memory.buffer, from, hb.hb_blob_get_length!(blob)));
    } finally {
      hb.hb_blob_destroy!(blob);
    }
  } finally {
    if (cut) hb.hb_face_destroy!(cut);
    hb.hb_subset_input_destroy!(input);
  }
}
