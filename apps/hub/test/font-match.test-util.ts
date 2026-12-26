/** A fake Google Fonts for the font-match tests, and small WOFF2-shaped files: a valid header and table directory. */
import type { FetchLike } from '../src/config.ts';

/** A WOFF2 with the given tables in its directory, and `text` where its compressed data would be. */
export function woff2(text: string, tables: string[] = ['name']): Buffer {
  const dir = Buffer.concat(
    tables.map((t) => Buffer.concat([Buffer.from([63]), Buffer.from(t, 'latin1'), Buffer.from([4])])),
  );
  const data = Buffer.from(text);
  const head = Buffer.alloc(48);
  head.write('wOF2', 0, 'latin1');
  head.writeUInt32BE(0x00010000, 4);
  head.writeUInt32BE(48 + dir.length + data.length, 8);
  head.writeUInt16BE(tables.length, 12);
  head.writeUInt32BE(data.length, 20);
  return Buffer.concat([head, dir, data]);
}

export type FakeAnswer = { status?: number; body?: string | Uint8Array; error?: string };

/** Two slices (latin-ext, latin) of `family` at `weight`, as css2 answers for one named weight. */
export function css(
  family: string,
  weight: number | string,
  label = String(weight),
  style: 'normal' | 'italic' = 'normal',
): string {
  return [
    ['latin-ext', 'U+0100-02BA'],
    ['latin', 'U+0000-00FF, U+0131'],
  ]
    .map(
      ([subset, range]) => `/* ${subset} */
@font-face {
  font-family: '${family}';
  font-style: ${style};
  font-weight: ${weight};
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/${family.toLowerCase().replaceAll(' ', '')}/v1/${label}-${subset}.woff2) format('woff2');
  unicode-range: ${range};
}`,
    )
    .join('\n');
}

export class FakeGoogle {
  /** Every request in order. */
  readonly asked: string[] = [];
  /** Answers a URL instead of the default when it returns something. */
  override: (url: string, nth: number) => FakeAnswer | undefined = () => undefined;
  /** Held here before it answers (a download under way). */
  gate: Promise<void> = Promise.resolve();

  readonly fetch: FetchLike = async (url) => {
    this.asked.push(url);
    const nth = this.asked.filter((u) => u === url).length;
    await this.gate;
    const a = this.override(url, nth) ?? this.standard(url);
    if (a.error) throw new TypeError(a.error);
    const status = a.status ?? 200;
    const body = Buffer.from(a.body ?? '');
    return {
      ok: status < 300,
      status,
      text: async () => body.toString(),
      arrayBuffer: async () =>
        body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    };
  };

  private standard(url: string): FakeAnswer {
    if (url.startsWith('https://fonts.gstatic.com/')) return { body: woff2(url) };
    const m =
      /^https:\/\/fonts\.googleapis\.com\/css2\?family=([^:&]+):(?:(ital,wght@1,)|wght@)(\d+)&display=swap$/.exec(
        url,
      );
    if (!m) return { status: 400 };
    const [, family, italic, weight] = m;
    const face = italic ? ([`${weight}i`, 'italic'] as const) : ([weight!, 'normal'] as const);
    return { body: css(family!.replaceAll('+', ' '), Number(weight), ...face) };
  }
}
