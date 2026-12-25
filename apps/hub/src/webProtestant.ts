import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WebProtestantText } from '@ordo/domain';

let text: WebProtestantText | undefined;

/** The Bible that comes with ordo (design/33 §6), read at its first use: next to the bundle, or the source tree's. */
export function webProtestant(): WebProtestantText {
  if (text) return text;
  const here = import.meta.url;
  const file = here.endsWith('.ts') ? '../assets/bible/web-protestant.json' : './bible/web-protestant.json';
  text = JSON.parse(readFileSync(fileURLToPath(new URL(file, here)), 'utf8')) as WebProtestantText;
  return text;
}
