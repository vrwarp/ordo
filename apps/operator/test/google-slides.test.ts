import { describe, expect, it } from 'vitest';
import { googlePictures, googleToPptx, onlyPicture } from '../src/decks/googleSlides.ts';
import { googleCopy, googleEmbedded, googleHint, googleLeftNothing } from '../src/lib/googleClip.ts';

/** Made-up copies in the shape Google Slides writes them. */
const wrap = (data: unknown) => JSON.stringify({ dih: 1, data: JSON.stringify(data), dct: 'punch' });
const COLOURS = ['#000000', '#FFFFFF', '#111111', '#222222', '#AA0000', '#00AA00', '#0000AA', '#A0A000'];
COLOURS.push('#00A0A0', '#A000A0', '#0000FF', '#FF00FF');
const URL = 'https://docs.google.com/slides-images-rt/abc';

const master = [
  [12, 'm', 0, 2, [0, ['Theme', COLOURS]]],
  [9, [], [15, [null, 2]], 'm'],
  [3, 'mt', 108, [2, 0, 0, 0.5, 1000, 1000], [54, 15, 55, 0, 44, 2], 'm'],
  [15, 'mt', null, 0, '\n'],
  [17, 'mt', null, 0, 1, [], [6, 28, 4, [null, 3], 5, 'Lato']],
  [12, 'l', 0, 1, [1, 'm', 2, 'TITLE']],
  [3, 'art', 6, [1, 0, 0, 0.1, 0, 0], [15, [null, 5]], 'l'],
  [3, 'lt', 108, [2, 0, 0, 0.5, 1000, 1000], [54, 15, 55, 0], 'l'],
  [15, 'lt', null, 0, '\n'],
  [17, 'lt', null, 0, 1, [], [6, 40]],
];
const slide = (id: string, ...more: unknown[]) => [[12, id, 0, 0, [1, 'm', 2, 'TITLE']], ...more];
const slides = (ids: string[], commands: unknown[], urls: Record<string, unknown> = {}) => ({
  kind: 'slides' as const,
  page: wrap({
    unresolvedCommands: commands,
    masterCommands: master,
    size: [365760, 205740],
    contentIds: ids,
  }),
  pictures: wrap({ image_urls: urls }),
});
const xml = (d: ReturnType<typeof googleToPptx>, name = 'ppt/slides/slide1.xml') =>
  d!.parts.find((p) => p.name === name)!.data as string;

describe('slides copied in Google Slides', () => {
  it('give a slide its place, its layout’s art and the look its placeholder inherits', () => {
    const d = googleToPptx(
      slides(
        ['s1'],
        slide(
          's1',
          [3, 't', 108, [2, 0, 0, 0.5, 12000, 24000], [54, 15, 55, 0], 's1'],
          [15, 't', null, 0, 'Grace & peace'],
          [17, 't', null, 0, 5, [], [0, 1]],
        ),
      ),
      new Map(),
    );
    const x = xml(d);
    expect(d!.slides).toBe(1);
    expect(x).toContain('<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF">');
    expect(x.indexOf('AA0000')).toBeLessThan(x.indexOf('Grace'));
    expect(x).toContain('<a:off x="300000" y="600000"/><a:ext cx="6000000" cy="1500000"/>');
    // Size from the layout, colour and font from the master, bold its own and only on its letters.
    expect(x).toMatch(/sz="4000" b="1"><a:solidFill><a:srgbClr val="111111">.*typeface="Lato".*Grace<\/a:t>/);
    expect(x).toContain('<a:t> &amp; peace</a:t>');
    expect(x).toContain('anchor="b"');
  });

  it('turn, mirror and crop as Google does', () => {
    const x = xml(
      googleToPptx(
        slides(
          ['s1'],
          slide(
            's1',
            [3, 'a', 72, [0, 1, -1, 0, 120000, 0], [15, '#123456', 16, 0.5, 0, 30000], 's1'],
            [3, 'b', 6, [1, 0, 0, -1, 0, 120000], [], 's1'],
            [3, 'p', 3, [1, 0, 0, 1, 0, 0], [49, 'pic', 8, 4000, 9, 3000, 79, 2, 84, -0.5], 's1'],
          ),
          { pic: URL },
        ),
        new Map([['pic', { data: new Blob(['x']), ext: 'png' }]]),
      ),
    );
    expect(x).toContain(
      '<a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="3000000" cy="3000000"/></a:xfrm>',
    );
    expect(x).toContain('prst="rightArrow"><a:avLst><a:gd name="adj1" fmla="val 30000"/>');
    expect(x).toContain('<a:srgbClr val="123456"><a:alpha val="50000"/>');
    expect(x).toContain('<a:xfrm flipV="1">');
    expect(x).toContain('<a:srcRect l="25000" r="25000" t="0" b="0"/>');
  });

  it('keep lists, their levels and the space around them', () => {
    const text = 'Intro\nOne\nTwo';
    const x = xml(
      googleToPptx(
        slides(
          ['s1'],
          slide(
            's1',
            [3, 'b', 108, [1, 0, 0, 1, 0, 0], [], 's1'],
            [15, 'b', null, 0, text],
            [41, 'b', null, 'k', [0, [17, 10, 36, '%0.'], []]],
            [17, 'b', null, 5, 6, [], [16, 12]],
            [17, 'b', null, 9, 10, [], [27, 'k', 13, 36, 28, 18]],
            [17, 'b', null, 13, 14, [], [27, 'k', 13, 36, 28, 18, 18, 1]],
          ),
        ),
        new Map(),
      ),
    );
    const heads = [...x.matchAll(/<a:pPr.*?<\/a:pPr>/g)].map((m) => m[0]);
    expect(heads).toHaveLength(3);
    expect(heads[0]).toContain('<a:buNone/>');
    expect(heads[1]).toContain('<a:spcBef><a:spcPts val="1200"/>');
    expect(heads[1]).toContain('type="arabicPeriod"');
    expect(heads[1]).toContain('marL="457200"');
    expect(heads[2]).toContain('lvl="1"');
    expect(heads[2]).toContain('<a:buChar char="○"/>');
  });

  it('keep tables, groups, notes and links from slide to slide', () => {
    const d = googleToPptx(
      slides(
        ['s1', 's2'],
        [
          ...slide(
            's1',
            [22, 'tb', [10000, 10000], [20000, 30000], [1, 0, 0, 1, 5000, 6000], [], 's1'],
            [31, 'tb', [0, 0, 1, 2]],
            [15, 'tb', [0, 0], 0, 'Head'],
            [29, 'tb', [1, 1, 1, 1], [], [15, '#00FF00']],
            [3, 'x', 6, [0.1, 0, 0, 0.1, 0, 0], [72, '#slide=id.s2'], 's1'],
            [3, 'y', 8, [0.1, 0, 0, 0.1, 20000, 0], [72, 'javascript:alert(1)'], 's1'],
            [2, 'g', ['x', 'y'], [1, 0, 0, 1, 0, 0], 's1'],
            [3, 'n', 108, [1, 0, 0, 1, 0, 0], [54, 1, 55, 1], 's1:notes'],
            [15, 'n', null, 0, 'Say this Calendar'],
            [17, 'n', null, 9, 17, [], [8, 'https://a.org/c']],
          ),
          ...slide('s2'),
        ],
      ),
      new Map(),
    );
    const x = xml(d);
    expect(x).toContain('<a:gridCol w="500000"/><a:gridCol w="750000"/>');
    expect(x).toContain('<a:tc gridSpan="2">');
    expect(x).toContain('<a:tc hMerge="1">');
    expect(x).toContain('00FF00');
    expect(x).toMatch(/<p:grpSp>.*<\/p:grpSp>/);
    expect(xml(d, 'ppt/slides/_rels/slide1.xml.rels')).toContain('Target="slide2.xml"');
    expect(JSON.stringify(d!.parts)).not.toContain('javascript');
    expect(xml(d, 'ppt/notesSlides/notesSlide1.xml')).toMatch(
      /Say this <\/a:t>.*<a:hlinkClick r:id="rIdL1"\/><\/a:rPr><a:t>Calendar</,
    );
    expect(xml(d, 'ppt/notesSlides/_rels/notesSlide1.xml.rels')).toContain('Target="https://a.org/c"');
  });

  it('ask for each picture once, and count those that did not come', () => {
    const pic = (id: string) => [3, id, 3, [1, 0, 0, 1, 0, 0], [49, 'pic', 8, 9, 9, 9], 's1'];
    const copy = slides(['s1'], slide('s1', pic('a'), pic('b')), { pic: URL, other: URL });
    expect(googlePictures(copy)).toEqual([{ id: 'pic', url: URL }]);
    expect(googleToPptx(copy, new Map())!.lostPictures).toBe(2);
  });

  it('know the one picture of copied boxes, and do not crop it twice', () => {
    const pic = (id: string, type = 3) => [3, id, type, [1, 0, 0, 1, 0, 0], [49, id, 8, 9, 9, 9, 79, 2], 'p'];
    const boxes = (...resolved: unknown[]) => ({
      kind: 'boxes' as const,
      page: wrap({ resolved }),
      pictures: '',
    });
    const one = boxes(pic('a'), [3, 't', 108, [1, 0, 0, 1, 0, 0], [], 'p']);
    expect(onlyPicture(one)).toBe('a');
    expect(onlyPicture(boxes(pic('a'), pic('b')))).toBeUndefined();
    // Cut to an oval: a shape with a picture in it. The picture of a video is not one that was copied.
    const oval = boxes(pic('a', 8));
    expect(onlyPicture(oval)).toBe('a');
    expect(onlyPicture(boxes(pic('a', 157)))).toBeUndefined();
    expect(onlyPicture({ ...one, kind: 'slides' })).toBeUndefined();
    const got = { data: new Blob(['x']), ext: 'png' as const };
    expect(xml(googleToPptx(one, new Map([['a', got]])))).toContain('<a:srcRect');
    expect(xml(googleToPptx(one, new Map([['a', { ...got, cropped: true }]])))).not.toContain('<a:srcRect');
    expect(xml(googleToPptx(oval, new Map([['a', got]])))).toContain('prst="ellipse"');
  });

  it('take copied boxes as one slide', () => {
    const d = googleToPptx(
      {
        kind: 'boxes',
        page: wrap({
          resolved: [
            [3, 'a', 108, [1, 0, 0, 1, 0, 0], [15, '#FF0000'], 'p'],
            [15, 'a', null, 0, 'Hi'],
          ],
        }),
        pictures: '',
      },
      new Map(),
    );
    expect(d!.slides).toBe(1);
    expect(xml(d)).toContain('Hi');
  });

  it('make nothing of what is not Google’s, and do not trip over odd values', () => {
    const none = (page: string) => googleToPptx({ kind: 'slides', page, pictures: '' }, new Map());
    for (const page of ['', 'x', '{}', '[]', 'null', wrap(null), wrap({ contentIds: ['nope'] })])
      expect(none(page), page).toBeUndefined();
    const odd = slide(
      's1',
      null,
      [3],
      [3, 'a', 'b', 'c', 'd', 's1'],
      [3, 'q', 6, [null, {}, [], 'x', -0.5, -1], [0, {}, 6, 'big', 'k', 1], 's1'],
      [15, 'q', null, -5, { a: 1 }],
      [17, 'q', null, 'x', null, 3, 'z'],
      [2, 'g', ['a', 'a', 'g'], null, 's1'],
      [2, 'g', ['g'], null, 's1'],
      [41, 'q', null, null, 7],
      [22, 't', null, [1], null, null, 's1'],
    );
    expect(googleToPptx(slides(['s1'], odd), new Map())!.slides).toBe(1);
  });
});

describe('what a browser passes on', () => {
  const clip = (d: Record<string, string>) => ({ getData: (t: string) => d[t] ?? '' });
  const G = 'application/x-vnd.google-docs-';
  const EMPTY = '<meta charset="utf-8"><b id="docs-internal-guid-1"><span> </span></b>';

  it('tells copied slides from copied boxes', () => {
    expect(googleCopy(clip({ [`${G}drawings-page+wrapped`]: 'P' }))).toMatchObject({ kind: 'slides' });
    expect(googleCopy(clip({ [`${G}drawings-object+wrapped`]: 'B' }))).toMatchObject({ kind: 'boxes' });
    expect(googleCopy(clip({ 'text/plain': 'hello' }))).toBeUndefined();
    expect(googleCopy(null)).toBeUndefined();
  });

  it('knows when slides were copied and nothing came', () => {
    expect(googleLeftNothing(clip({ 'text/html': EMPTY, 'text/plain': ' ' }))).toBe(true);
    expect(googleLeftNothing(clip({ 'text/html': EMPTY, [`${G}drawings-page+wrapped`]: 'P' }))).toBe(false);
    expect(googleLeftNothing(clip({ 'text/html': `${EMPTY}Hi`, 'text/plain': 'Hi' }))).toBe(false);
    expect(googleLeftNothing(clip({ 'text/html': '<p> </p>', 'text/plain': ' ' }))).toBe(false);
    expect(googleHint(clip({}), false)).toContain('Ctrl+V');
    expect(googleHint(clip({}), true)).toContain('Chrome');
    expect(googleHint(clip({ [`${G}internal-clip-id`]: 'x' }), true)).toContain('may not allow');
  });

  it('finds the pictures inside the HTML, and leaves their data out of the words', async () => {
    const img = (src: string) => `<img width="9px;" src="${src}" alt="A" />`;
    const PNG = 'data:image/png;base64,AQID';
    const html = `<b id="docs-internal-guid-1">${img(PNG)}<span>Hi</span>${img('data:image/svg+xml;base64,AQID')}${img('data:image/jpeg;base64,!')}${img('https://a.org/x.png')}</b>`;
    const { pictures, rest } = googleEmbedded(html);
    expect(pictures.map((p) => [p.name, p.type])).toEqual([['Google Slides 1.png', 'image/png']]);
    expect([...new Uint8Array(await pictures[0]!.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(rest).toContain('<span>Hi</span>');
    expect(rest).toContain('https://a.org/x.png');
    expect(rest).not.toContain('AQID');
    expect(googleEmbedded(img(PNG))).toEqual({ pictures: [], rest: img(PNG) });
    // A picture alone is not nothing.
    const alone = `<b id="docs-internal-guid-1">${img(PNG)}</b>`;
    expect(googleLeftNothing(clip({ 'text/html': alone }))).toBe(false);
  });
});
