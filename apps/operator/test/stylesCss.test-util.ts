/** styles.css as the page gets it: its files (`src/styles/`) in its order. */
import { readFileSync } from 'node:fs';

const STYLES = new URL('../src/styles.css', import.meta.url);

export const stylesCss = (): string =>
  readFileSync(STYLES, 'utf8').replace(/@import ['"]([^'"]+)['"];/g, (_, file: string) =>
    readFileSync(new URL(file, STYLES), 'utf8'),
  );
