import { afterEach, describe, expect, it, vi } from 'vitest';
import { endServiceText } from '../src/lib/whoseService.ts';
import { handOverOldFixes } from '../src/services/serviceFixes.ts';

/*
 * End service says whose service it ends; and what an older version kept in the page's storage goes to the core, once
 * (what the core does with it: waiting.test.ts).
 */

afterEach(() => vi.unstubAllGlobals());

it('hands over what an older version kept, once', () => {
  const store = new Map([['ordo.op.serviceFixes', '[{"decks":[]}]']]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    removeItem: (k: string) => store.delete(k),
  });
  const given: unknown[] = [];
  handOverOldFixes((x) => given.push(x));
  handOverOldFixes((x) => given.push(x));
  expect(given).toEqual([[{ decks: [] }]]);
});

describe('what End service asks', () => {
  const clock = { timeZone: 'UTC', clock24h: true };
  const at = Date.UTC(2026, 11, 27, 8, 47);
  it('names the service, and who started it when that was somebody else', () => {
    expect(endServiceText('Sunday', undefined, clock)).toEqual({
      title: 'End service',
      text: 'Clear every screen and end “Sunday”?',
    });
    expect(endServiceText('Sunday', { at, here: true, by: 'Booth' }, clock).title).toBe('End service');
    const other = endServiceText('Sunday', { at, here: false, by: 'Sanctuary booth' }, clock);
    expect(other.title).toBe('End someone else’s service?');
    expect(other.text).toMatch(/^“Sunday” was started at 0?8:47 by Sanctuary booth\./);
    expect(endServiceText('Sunday', { here: false }, clock).text).toMatch(
      /^“Sunday” was started on another computer\./,
    );
  });
});
