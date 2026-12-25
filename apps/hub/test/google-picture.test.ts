import { describe, expect, it } from 'vitest';
import { atGoogle, googlePicture } from '../src/googlePicture.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const AT = 'https://docs.google.com/slides-images-rt/abc?key=1';
const to = (location: string) => new Response(null, { status: 302, headers: { location } });

describe('a picture of copied Google slides', () => {
  it('is asked for only at Google’s own places', () => {
    for (const ok of [AT, 'https://lh7-rt.googleusercontent.com/x', 'https://i.ytimg.com/vi/a/hq.jpg'])
      expect(atGoogle(ok), ok).toBeDefined();
    for (const no of [
      'http://docs.google.com/slides-images-rt/abc',
      'https://docs.google.com/document/d/1',
      'https://docs.google.com:8443/slides-images-rt/abc',
      'https://docs.google.com/slides-images-rt/../document/d/1',
      'https://docs.google.com.evil.test/slides-images-rt/abc',
      'https://googleusercontent.com.evil.test/x',
      'https://a@docs.google.com/slides-images-rt/abc',
      'https://127.0.0.1/slides-images-rt/abc',
      'file:///etc/passwd',
      'nonsense',
    ])
      expect(atGoogle(no), no).toBeUndefined();
  });

  it('comes back with its kind, over a redirect inside Google', async () => {
    const asked: string[] = [];
    const p = await googlePicture(AT, async (u) => {
      asked.push(u);
      return asked.length === 1 ? to('https://lh3.googleusercontent.com/y') : new Response(PNG);
    });
    expect(p.mime).toBe('image/png');
    expect(p.bytes.equals(PNG)).toBe(true);
    expect(asked).toEqual([AT, 'https://lh3.googleusercontent.com/y']);
  });

  it('is refused when it points elsewhere, never ends, fails or is no picture', async () => {
    const asked: string[] = [];
    await expect(
      googlePicture(AT, async (u) => {
        asked.push(u);
        return to('http://192.168.1.1/admin');
      }),
    ).rejects.toMatchObject({ status: 502 });
    expect(asked).toEqual([AT]);
    await expect(googlePicture(AT, async () => to(AT))).rejects.toMatchObject({ status: 502 });
    await expect(googlePicture(AT, async () => new Response('no', { status: 403 }))).rejects.toMatchObject({
      status: 502,
    });
    await expect(googlePicture(AT, async () => new Response('<svg/>'))).rejects.toMatchObject({
      status: 502,
    });
    await expect(googlePicture(AT, () => Promise.reject(new Error('down')))).rejects.toMatchObject({
      status: 502,
    });
    await expect(googlePicture('https://example.com/x', async () => new Response(PNG))).rejects.toMatchObject(
      { status: 400 },
    );
  });
});
