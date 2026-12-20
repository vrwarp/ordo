import { describe, expect, it } from 'vitest';
import { BENCH_PAGE_URL, benchPageServed } from './benchPage.ts';

/*
 * d/svc deepen 2 (BENCH_PAGE_ON): the Diagnostics page links to the hub's bench page ("Measure this computer") only
 * when the hub serves it. With the switch off the path is no route of its own (the static apps answer it), so the
 * page asks for the page's stylesheet, which only the bench page serves as CSS.
 */
const res = (status: number, type: string) =>
  ({ ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': type }) }) as Response;

describe('benchPageServed', () => {
  it('is true only for the bench page stylesheet served as CSS', async () => {
    const asked: string[] = [];
    const served = (r: Response) => (url: string) => {
      asked.push(url);
      return Promise.resolve(r);
    };
    expect(await benchPageServed(served(res(200, 'text/css; charset=utf-8')))).toBe(true);
    expect(asked).toEqual(['/bench/venue.css']);
    expect(await benchPageServed(served(res(200, 'text/html; charset=utf-8')))).toBe(false);
    expect(await benchPageServed(served(res(404, 'application/json')))).toBe(false);
    expect(await benchPageServed(served(res(401, 'text/css')))).toBe(false);
    expect(await benchPageServed(() => Promise.reject(new Error('offline')))).toBe(false);
    expect(BENCH_PAGE_URL).toBe('/bench/venue');
  });
});
