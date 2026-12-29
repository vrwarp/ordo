import { DEFAULT_THEME, type Media, type Presentation, SLIDE_LINK, type Slide } from '@ordo/domain';
import { describe, expect, it, vi } from 'vitest';
import { readZip } from '../../lib/zip.ts';
import { readDeckJson, saveDeckFile } from '../deckFile.ts';
import { picturesWords } from './DropoffPage.tsx';
import { deckToSend, PICTURE_BYTES, PIECE_BYTES, sendPictures } from './pictures.ts';
import { acceptWords, picturesAsMedia, slideRemarks } from './SubmissionReview.tsx';
import { isSafeGuestMime } from './store.ts';

describe('Guest Decks security & sanitized .ordo export', () => {
  it('blocks SVG and active web MIMEs from blob: URLs while allowing safe image/media/font types', () => {
    expect(isSafeGuestMime('image/svg+xml')).toBe(false);
    expect(isSafeGuestMime('image/svg+xml; charset=utf-8')).toBe(false);
    expect(isSafeGuestMime('text/html')).toBe(false);
    expect(isSafeGuestMime('application/javascript')).toBe(false);
    expect(isSafeGuestMime('application/xhtml+xml')).toBe(false);

    expect(isSafeGuestMime('image/png')).toBe(true);
    expect(isSafeGuestMime('image/jpeg')).toBe(true);
    expect(isSafeGuestMime('image/webp')).toBe(true);
    expect(isSafeGuestMime('video/mp4')).toBe(true);
    expect(isSafeGuestMime('audio/mpeg')).toBe(true);
    expect(isSafeGuestMime('font/woff2')).toBe(true);
  });

  it('saveDeckFile with sanitizeForGuest strips hidden slides, secondOf, origin, hidden paras, dangling links, and notes', async () => {
    const p: Presentation = {
      id: 'deck-1',
      rev: 3,
      title: 'Sermon',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: 'sec-1',
          label: 'Main',
          short: 'M',
          midi: { kind: 'preset', presetId: 'house-lights' },
          slides: [
            {
              id: 'sl-visible',
              notes: 'Confidential pastor note',
              midi: { kind: 'preset', presetId: 'house-lights' },
              objects: [
                {
                  id: 't1',
                  type: 'text',
                  text: 'Visible line\nSecret line',
                  paras: [{}, { hidden: true }],
                  origin: { kind: 'pptx', shapeId: '42' },
                  box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
                  style: {
                    fontFamily: 'Inter',
                    fontSizePx: 48,
                    fontWeight: 400,
                    italic: false,
                    color: { r: 255, g: 255, b: 255, a: 1 },
                    align: 'left',
                    vAlign: 'top',
                    lineHeight: 1.2,
                  },
                  link: `${SLIDE_LINK}sl-hidden`,
                } as unknown as Presentation['sections'][number]['slides'][number]['objects'][number],
              ],
            },
            { id: 'sl-hidden', hidden: true, objects: [] },
            { id: 'sl-conflict', secondOf: { by: 'Alice', of: 'sl-visible' }, objects: [] },
          ],
        },
        {
          id: 'sec-empty-after-strip',
          label: 'Hidden only',
          short: 'H',
          slides: [{ id: 'sl-h2', hidden: true, objects: [] }],
        },
      ],
      arrangements: [],
      themeId: DEFAULT_THEME.id,
      archived: false,
      source: { kind: 'manual' },
    };

    const res = await saveDeckFile(p, () => undefined, [], vi.fn(), {
      sanitizeForGuest: { stripNotes: true },
    });
    const entries = await readZip(res.file);
    const jsonBlob = entries.get('deck.json');
    expect(jsonBlob).toBeDefined();
    const parsed = readDeckJson(await jsonBlob!.text());

    // Empty section pruned, hidden & secondOf slides removed
    expect(parsed.sections.length).toBe(1);
    expect(parsed.sections[0]!.slides.length).toBe(1);
    const sl = parsed.sections[0]!.slides[0]!;
    expect(sl.id).toBe('sl-visible');
    expect(sl.notes).toBeUndefined();
    // What a slide plays on the church's equipment stays at home.
    expect(JSON.stringify(parsed)).not.toContain('house-lights');
    const obj = sl.objects[0] as Record<string, unknown>;
    expect(obj.origin).toBeUndefined();
    expect(obj.link).toBeUndefined();
    expect(obj.text).toBe('Visible line\nxxxxxx xxxx');
  });
});

describe('the pictures of a deck that is dropped off', () => {
  const file = (hash: string, mime = 'image/png', bytes = 10) => ({ hash, mime, bytes, path: '' });
  const item = (id: string, o: object = {}) =>
    ({
      id,
      name: `${id}.png`,
      kind: 'image',
      state: 'ready',
      original: file(`h-${id}`),
      ...o,
    }) as unknown as Media;
  const deck = (slides: object[], o: object = {}) =>
    ({
      sections: [
        { id: 'x', label: '', short: '', slides: slides.map((s, i) => ({ id: `s${i}`, objects: [], ...s })) },
      ],
      ...o,
    }) as unknown as Presentation;
  const image = (mediaId: string, o: object = {}) => ({ id: 'o', type: 'image', mediaId, ...o });

  it('are those its slides show, each once, and the background of the whole deck with each slide', () => {
    const t = deckToSend(
      deck([{ objects: [image('a')] }, { backgroundMediaId: 'b' }, { clearBackground: true }], {
        backgroundMediaId: 'all',
      }),
      [item('a'), item('b'), item('all'), item('unused')],
    );
    expect(t.pictures.map((p) => p.id).sort()).toEqual(['a', 'all', 'b']);
    expect(t.pictures.find((p) => p.id === 'a')).toEqual({ id: 'a', hash: 'h-a', name: 'a.png', bytes: 10 });
    expect(t.left).toBe(0);
    expect(t.sections[0]!.slides.map((s) => s.backgroundMediaId)).toEqual(['all', 'b', undefined]);
  });

  it('leave out clips, what is too large, and what is not here', () => {
    const t = deckToSend(
      deck([
        { objects: [image('poster', { play: { mediaId: 'clip' } })] },
        { objects: [image('big'), image('gone')] },
        { objects: [image('drawing')] },
      ]),
      [
        item('poster'),
        item('clip', { kind: 'video', original: file('v', 'video/mp4') }),
        item('big', { original: file('h', 'image/png', PICTURE_BYTES + 1) }),
        item('drawing', { original: file('h', 'image/svg+xml') }),
      ],
    );
    expect(t.pictures.map((p) => p.id)).toEqual(['poster']);
    expect(t.left).toBe(4);
  });

  it('are told of before they are sent', () => {
    const p = { id: 'a', hash: 'h', name: '', bytes: 1 };
    expect(picturesWords({ pictures: [p], left: 0 }, 'Grace')).toBe('The picture of this deck is sent too.');
    expect(picturesWords({ pictures: [p, p], left: 1 }, 'Grace')).toMatch(
      /^The 2 pictures of this deck are sent too\. One clip or large picture stays here\. Send it to Grace/,
    );
    expect(picturesWords({ pictures: [], left: 2 }, 'Grace')).toMatch(
      /^2 clips or large pictures stay here\./,
    );
  });

  it('go in pieces, from where the hub has them, and once for the same picture', async () => {
    const size = PIECE_BYTES * 2 + 5;
    const pieces: string[] = [];
    let have = PIECE_BYTES; // from a time before
    let broke = false;
    vi.stubGlobal('fetch', async (url: string, init: { body: Blob }) => {
      const q = new URL(url, 'http://x').searchParams;
      const offset = Number(q.get('offset'));
      if (url.includes('/not-a-picture'))
        return Response.json({ error: { code: 'bad_picture', message: 'no' } }, { status: 400 });
      pieces.push(`${offset}+${init.body.size}`);
      if (offset === have) have += init.body.size;
      if (!broke && offset) {
        broke = true;
        throw new TypeError('Failed to fetch');
      }
      return Response.json({ have, done: have === size });
    });
    try {
      const p = (id: string, hash: string) => ({ id, hash, name: '', bytes: size });
      const steps: number[] = [];
      const got = await sendPictures(
        '/dropoff/l',
        [p('a', 'one'), p('b', 'one'), p('c', 'not-a-picture'), p('d', 'lost')],
        async (h) => {
          if (h === 'lost') throw new Error('gone');
          return new Blob([new Uint8Array(size)]);
        },
        (n) => steps.push(n),
      );
      expect(got.map((x) => x.id)).toEqual(['a', 'b']);
      expect(steps).toEqual([1, 2, 3, 4]);
      const [full, rest] = [PIECE_BYTES, 5];
      expect(pieces).toEqual([`0+${full}`, `${full}+${full}`, `${full}+${full}`, `${2 * full}+${rest}`]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('looking at what a guest sent', () => {
  it('says which slides are hidden, and which lack a picture', () => {
    const here = (id: string) => (id === 'here' ? {} : undefined);
    const about = (s: Partial<Slide>, bg?: string) =>
      slideRemarks({ backgroundMediaId: bg }, { id: 's', objects: [], ...s } as Slide, here).join(' ');
    expect(about({})).toBe('');
    expect(about({ backgroundMediaId: 'here' })).toBe('');
    expect(about({ hidden: true })).toMatch(/^Hidden/);
    expect(about({ backgroundMediaId: 'gone' })).toMatch(/not sent/);
    expect(about({}, 'gone')).toMatch(/not sent/);
    expect(about({ clearBackground: true }, 'gone')).toBe('');
    const image = { id: 'i', type: 'image', mediaId: 'gone' } as unknown as Slide['objects'][number];
    expect(about({ objects: [image] })).toMatch(/not sent/);
    const clip = { ...image, mediaId: 'here', play: { mediaId: 'gone' } } as unknown as typeof image;
    expect(about({ objects: [clip] })).toMatch(/not sent/);
  });

  it('draws with the pictures that came with it', () => {
    const p = { id: 'a', hash: 'h', name: 'Hall', mime: 'image/png', bytes: 3, width: 4, height: 2 };
    expect(picturesAsMedia([p]).get('a')).toMatchObject({ kind: 'image', original: { hash: 'h' }, width: 4 });
  });

  it('says what accepting does', () => {
    expect(acceptWords({ targetBooth: false })).not.toContain('Booth');
    expect(acceptWords({ targetBooth: true })).toContain('shares it with Booth');
    expect(acceptWords({ targetBooth: true, acceptedPresentationId: 'p' })).toContain('replaces all slides');
  });
});
