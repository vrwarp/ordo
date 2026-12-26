/**
 * A font added from Google Fonts (`followFontDownload`): the hub's job is followed to its end, however long it takes,
 * and the user hears how it ended. And the desktop list's typing (`typeAheadIndex`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { typeAheadIndex } from '../src/components/fields.tsx';
import { followFontDownload } from '../src/components/FontPicker.tsx';
import { useToasts } from '../src/state/toasts.ts';

const toasts = () => useToasts.getState().list.map((t) => t.text);
/** The hub's answer to a question about the job. */
let answer: () => Response;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', async () => answer());
  useToasts.setState({ list: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const job = (state: string, error?: string) => () =>
  Response.json({ id: 'j', kind: 'font', state, progress: 0, error });

describe('the download of a font', () => {
  it('is followed past two minutes and a failed request, and says so', async () => {
    answer = job('running');
    const end = followFontDownload('j', 'Oswald');
    await vi.advanceTimersByTimeAsync(122_000);
    expect(toasts().at(-1)).toBe(
      'Oswald is taking longer to download. It will be used as soon as it finishes.',
    );
    answer = () => new Response('', { status: 503 });
    await vi.advanceTimersByTimeAsync(3000);
    answer = job('done');
    await vi.advanceTimersByTimeAsync(3000);
    await end;
    expect(toasts().at(-1)).toBe('Oswald was downloaded to the hub.');
  });

  it('that fails says why and that another font is shown', async () => {
    answer = job('failed', 'no internet');
    const end = followFontDownload('j', 'Oswald');
    await vi.advanceTimersByTimeAsync(2000);
    await end;
    expect(toasts()).toEqual([
      'Couldn’t download Oswald: no internet. Text using it will show in a fallback font.',
    ]);
  });
});

describe('typing on an open list', () => {
  const options = ['Arial', 'Georgia', 'Gill Sans', 'Inter'].map((label) => ({ label }));
  it('goes to the next option that starts with the letters, round the end', () => {
    expect(typeAheadIndex(options, 'g', 0)).toBe(1);
    expect(typeAheadIndex(options, 'g', 2)).toBe(2);
    expect(typeAheadIndex(options, 'g', 3)).toBe(1);
    expect(typeAheadIndex(options, 'gi', 0)).toBe(2);
    expect(typeAheadIndex(options, 'z', 0)).toBe(-1);
  });
});
