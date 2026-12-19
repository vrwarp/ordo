/**
 * The embedded-font variants the decoder is pinned on (C4, track B): built from the CI image's DejaVu faces with
 * `eotFixture.ts` (no font file committed). Shared by the decoder characterisation (`eot-parity.test.ts`) and the
 * hub/browser match test (`embedded-fonts-browser-match.test.ts`).
 */
import { readFileSync } from 'node:fs';
import { withFsType, writeEot, writeOdttf } from './eotFixture.ts';

export const DEJAVU = '/usr/share/fonts/truetype/dejavu';
export const MONO = `${DEJAVU}/DejaVuSansMono.ttf`;
export const ODTTF_GUID = '{8F2A1C34-5B6D-4E7F-9A0B-1C2D3E4F5A6B}';

export type EotVariant = { name: string; part: string; buf: Uint8Array };

/** Every variant, in a fixed order: each decodes to a face or is refused with one code. */
export function eotVariants(): EotVariant[] {
  const mono = new Uint8Array(readFileSync(MONO));
  const sans = new Uint8Array(readFileSync(`${DEJAVU}/DejaVuSans.ttf`));
  const serifBold = new Uint8Array(readFileSync(`${DEJAVU}/DejaVuSerif-Bold.ttf`));
  const u8 = (b: Uint8Array) => new Uint8Array(b);
  const corrupt = u8(writeEot(mono));
  corrupt.fill(0xee, 4000, 4400);
  // A face whose name table is renamed (dropped by the whitelist): it does not read back (no family).
  const nameless = u8(mono);
  const dv = new DataView(nameless.buffer);
  for (let i = 0; i < dv.getUint16(4); i++)
    if (dv.getUint32(12 + i * 16) === 0x6e616d65) dv.setUint32(12 + i * 16, 0x6e616d5f);
  return [
    { name: 'plain sfnt', part: 'ppt/fonts/font1.fntdata', buf: u8(mono) },
    { name: 'eot v1', part: 'ppt/fonts/font1.fntdata', buf: u8(writeEot(mono, { version: 0x00010000 })) },
    { name: 'eot v2.1', part: 'ppt/fonts/font1.fntdata', buf: u8(writeEot(mono)) },
    { name: 'eot v2.2', part: 'ppt/fonts/font1.fntdata', buf: u8(writeEot(sans, { version: 0x00020002 })) },
    { name: 'eot xor', part: 'ppt/fonts/font2.fntdata', buf: u8(writeEot(serifBold, { flags: 0x10000000 })) },
    { name: 'eot subset', part: 'ppt/fonts/font3.fntdata', buf: u8(writeEot(sans, { flags: 0x1 })) },
    {
      name: 'odttf guid',
      part: `word/fonts/${ODTTF_GUID}.odttf`,
      buf: u8(writeOdttf(sans, ODTTF_GUID)),
    },
    {
      name: 'restricted 0x0002',
      part: 'ppt/fonts/font4.fntdata',
      buf: u8(writeEot(withFsType(mono, 0x0002))),
    },
    { name: 'editable 0x0006', part: 'ppt/fonts/font5.fntdata', buf: u8(writeEot(withFsType(mono, 0x0006))) },
    { name: 'corrupt', part: 'ppt/fonts/font6.fntdata', buf: corrupt },
    { name: 'no name table', part: 'ppt/fonts/font9.fntdata', buf: u8(writeEot(nameless)) },
    { name: 'not a font', part: 'ppt/fonts/font7.fntdata', buf: new Uint8Array(64).fill(7) },
    { name: 'truncated eot', part: 'ppt/fonts/font8.fntdata', buf: u8(writeEot(mono)).subarray(0, 50) },
  ];
}
