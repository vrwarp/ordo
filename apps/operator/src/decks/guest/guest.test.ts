import { namesMedia } from './DropoffPage.tsx';
import { acceptWords, slideRemarks } from './SubmissionReview.tsx';
import { DEFAULT_THEME, type Presentation, SLIDE_LINK, type Slide } from '@ordo/domain';
import { describe, expect, it, vi } from 'vitest';
import { readZip } from '../../lib/zip.ts';
import { readDeckJson, saveDeckFile } from '../deckFile.ts';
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

  it('a drop-off says so when a deck has pictures, which it does not send', () => {
    const slide = { id: 's', objects: [] };
    const deck = (o: object) =>
      ({
        sections: [{ id: 'x', label: '', short: '', slides: [{ ...slide, ...o }] }],
      }) as unknown as Presentation;
    expect(namesMedia(deck({}))).toBe(false);
    expect(namesMedia(deck({ backgroundMediaId: 'm' }))).toBe(true);
    expect(namesMedia(deck({ objects: [{ id: 'o', type: 'image', mediaId: 'm' }] }))).toBe(true);
    expect(namesMedia({ ...deck({}), backgroundMediaId: 'm' })).toBe(true);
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
  });

  it('says what accepting does', () => {
    expect(acceptWords({ targetBooth: false })).not.toContain('Booth');
    expect(acceptWords({ targetBooth: true })).toContain('shares it with Booth');
    expect(acceptWords({ targetBooth: true, acceptedPresentationId: 'p' })).toContain('replaces all slides');
  });
});
