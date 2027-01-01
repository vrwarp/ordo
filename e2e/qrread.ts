import { createRequire } from 'node:module';
import { decodePng } from './png.ts';

type Read = (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
const jsQR = createRequire(new URL('../packages/client/src/scan.ts', import.meta.url))('jsqr') as Read;

/** What a phone would read in a picture of the screen: the text of its QR code. */
export function readQr(png: Buffer): string | undefined {
  const { width, height, data } = decodePng(png);
  return jsQR(new Uint8ClampedArray(data), width, height)?.data;
}
