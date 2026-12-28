import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WebProtestantText } from '@ordo/domain';

let text: WebProtestantText | undefined;

/** The Bible that comes with ordo (design/33 §6), read at its first use: next to the bundle, or the source tree's. */
export function webProtestant(): WebProtestantText {
  text ??= JSON.parse(readFileSync(webProtestantFile(), 'utf8')) as WebProtestantText;
  return text;
}

/** Its file: a computer that runs services without the hub keeps a copy (design/42 step 8). */
export function webProtestantFile(): string {
  const here = import.meta.url;
  const file = here.endsWith('.ts') ? '../assets/bible/web-protestant.json' : './bible/web-protestant.json';
  return fileURLToPath(new URL(file, here));
}
