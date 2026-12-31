/** What was chosen in Google's picker, as files for the import (services/driveFiles.ts, design/48 §4). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sortFiles } from '../src/lib/fileDrop.ts';
import { driveFiles, driveTypes } from '../src/services/driveFiles.ts';

const SLIDES = 'application/vnd.google-apps.presentation';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const FILES = 'https://www.googleapis.com/drive/v3/files/';

type Asked = { url: string; headers: Headers; body?: string };
function net(answer: (a: Asked) => Response): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const a = { url, headers: new Headers(init.headers), body: init.body as string | undefined };
    asked.push(a);
    return answer(a);
  });
  return asked;
}
afterEach(() => vi.unstubAllGlobals());
const no = (reason: string, status = 403) => Response.json({ error: { errors: [{ reason }] } }, { status });

describe('files from Google Drive', () => {
  it('Google Slides come as PowerPoint, everything else as it is, each with the name the import knows it by', async () => {
    const asked = net(() => new Response('x'));
    const told: string[] = [];
    const got = await driveFiles(
      {
        token: 'tok',
        files: [
          { id: 'a/b', name: 'Sunday 3.1', mimeType: SLIDES },
          { id: 'c', name: 'Camp.PPTX', mimeType: PPTX, resourceKey: 'rk' },
          { id: 'd', name: 'Hand-out', mimeType: 'application/pdf' },
        ],
      },
      (name, n) => told.push(`${n} ${name}`),
    );
    expect(got.missed).toEqual([]);
    expect(got.files.map((f) => f.name)).toEqual(['Sunday 3.1.pptx', 'Camp.PPTX', 'Hand-out.pdf']);
    expect(sortFiles(got.files).documents).toHaveLength(3);
    expect(told).toEqual(['1 Sunday 3.1', '2 Camp.PPTX', '3 Hand-out']);
    expect(asked.map((a) => a.url)).toEqual([
      `${FILES}a%2Fb/export?mimeType=${encodeURIComponent(PPTX)}`,
      `${FILES}c?alt=media&supportsAllDrives=true`,
      `${FILES}d?alt=media&supportsAllDrives=true`,
    ]);
    expect(asked.map((a) => a.headers.get('authorization'))).toEqual(Array(3).fill('Bearer tok'));
    expect(asked[1]!.headers.get('x-goog-drive-resource-keys')).toBe('c/rk');
  });

  it('a Google Slides deck over Google’s limit comes by way of the hub', async () => {
    const asked = net((a) => (a.url.startsWith(FILES) ? no('exportSizeLimitExceeded') : new Response('big')));
    const got = await driveFiles({ token: 'tok', files: [{ id: 'a', name: 'Photos', mimeType: SLIDES }] });
    expect(await got.files[0]!.text()).toBe('big');
    expect(got.files[0]!.name).toBe('Photos.pptx');
    expect([asked[1]!.url, JSON.parse(asked[1]!.body!)]).toEqual([
      '/api/v1/drive/slides',
      { id: 'a', token: 'tok' },
    ]);
    // The hub knows its own pages by it; the token is for Google and in no header there.
    expect(asked[1]!.headers.get('x-ordo')).toBe('1');
    expect(asked[1]!.headers.get('authorization')).toBeNull();
  });

  it('and when the hub cannot have it either, says so and names Google’s own download', async () => {
    for (const hub of [
      () => no('drive_refused', 502),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      net((a) => (a.url.startsWith(FILES) ? no('exportSizeLimitExceeded') : (hub() as Response)));
      const { files, missed } = await driveFiles({
        token: 't',
        files: [{ id: 'a', name: 'Photos', mimeType: SLIDES }],
      });
      expect(files).toEqual([]);
      expect(missed).toEqual([
        {
          name: 'Photos',
          why: expect.stringMatching(/up to 10 MB/),
          download: 'https://docs.google.com/presentation/d/a/export/pptx',
        },
      ]);
    }
  });

  it('one file that does not come leaves the others', async () => {
    net((a) => {
      if (a.url.includes('/gone')) return no('notFound', 404);
      if (a.url.includes('/shut')) return no('cannotDownloadFile');
      if (a.url.includes('/lost')) throw new TypeError('Failed to fetch');
      return new Response('x');
    });
    const f = (id: string) => ({ id, name: id, mimeType: PPTX });
    const got = await driveFiles({ token: 't', files: ['gone', 'shut', 'lost', 'fine'].map(f) });
    expect(got.files.map((x) => x.name)).toEqual(['fine.pptx']);
    expect(got.missed.map((m) => [m.name, m.why.split(' ').slice(0, 4).join(' '), m.download])).toEqual([
      ['gone', 'Google did not hand', undefined],
      ['shut', 'The owner of this', undefined],
      ['lost', 'The connection to Google', undefined],
    ]);
  });

  it('offers PDFs only where they can be imported', () => {
    expect(driveTypes(true)).toContain('application/pdf');
    expect(driveTypes(false)).not.toContain('application/pdf');
    expect(driveTypes(false)).toContain(SLIDES);
  });
});
