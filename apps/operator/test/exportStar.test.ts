import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { __exportStar } from '../src/lib/exportStar.ts';

const webhid = createRequire(import.meta.url).resolve('@elgato-stream-deck/webhid');
const core = createRequire(webhid).resolve('@elgato-stream-deck/core');

describe('what the Stream Deck packages use of tslib', () => {
  it('is exportStar and nothing else', () => {
    const used = new Set<string>();
    for (const dir of [dirname(webhid), dirname(core)])
      for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }))
        if (f.endsWith('.js'))
          for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/tslib_\d+\.(\w+)/g)) used.add(m[1]!);
    expect([...used]).toEqual(['__exportStar']);
  });

  it('gives on what a module exports, but not its default nor over what is there', () => {
    const to: Record<string, unknown> = { b: 'mine' };
    const from: Record<string, unknown> = { a: 1, b: 2, default: 3 };
    __exportStar(from, to);
    from.a = 4;
    expect({ ...to }).toEqual({ a: 4, b: 'mine' });
  });
});
