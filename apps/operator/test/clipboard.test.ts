import {
  DEFAULT_THEME,
  type ImageObject,
  type Presentation,
  type ShapeObject,
  type TextObject,
} from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useToasts } from '../src/state/toasts.ts';
import * as actions from '../src/views/editor/actions.ts';
import {
  currentObjects,
  openPresentation,
  selectCell,
  selectCellRange,
  selectObjects,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { duplicateSlide, getSlide } from '../src/views/editor/ops.ts';
import {
  duplicateObjects,
  htmlToRichText,
  newTable,
  parseObjectsFromHtml,
  parseSlidesFromHtml,
  pasteObjects,
  pasteRichText,
  pasteSlides,
  richTextToHtml,
  serializeObjectsToHtml,
  serializeSlidesToHtml,
  sliceRichText,
} from '../src/views/editor/ops/index.ts';

const box = { x: 120, y: 140, w: 1200, h: 400, rotation: 0 };

function makeRichTextObject(): TextObject {
  return {
    id: 't1',
    type: 'text',
    box,
    text: '16 For God so loved the world\nThat he gave his only Son',
    style: { ...DEFAULT_THEME.text },
    opacity: 1,
    runs: [
      { start: 0, end: 2, baseline: 0.3, sizeScale: 0.75, fontWeight: 700 },
      {
        start: 14,
        end: 19,
        fontStyle: 'italic',
        underline: true,
        color: { r: 250, g: 204, b: 21, a: 1 },
        outline: { width: 2, color: { r: 0, g: 0, b: 0, a: 1 } },
      },
      { start: 30, end: 55, fontWeight: 700, caps: 'small', letterSpacing: 2 },
    ],
    paras: [
      { align: 'center', spaceAfterPx: 12 },
      { align: 'left', bullet: { char: '•' } },
    ],
  };
}

function makeDeck(): Presentation {
  const shape: ShapeObject = {
    id: 'sh1',
    type: 'shape',
    box: { x: 100, y: 100, w: 400, h: 200, rotation: 0 },
    shape: 'rect',
    fill: { r: 30, g: 60, b: 120, a: 1 },
    opacity: 1,
    radius: 8,
    origin: { src: 'pptx', group: 1 },
  };
  const label: TextObject = {
    ...makeRichTextObject(),
    origin: { src: 'pptx', group: 1 },
  };
  const pic: ImageObject = {
    id: 'img1',
    type: 'image',
    box: { x: 600, y: 100, w: 500, h: 300, rotation: 0 },
    mediaId: 'm1',
    fit: 'cover',
    opacity: 1,
    radius: 0,
  };
  return {
    id: 'p-clip',
    rev: 1,
    title: 'Clipboard Deck',
    kind: 'song',
    themeId: DEFAULT_THEME.id,
    meta: { tags: [] },
    sections: [
      {
        id: 'sec1',
        label: 'Verse 1',
        short: 'V1',
        slides: [
          { id: 's1', lyricObjectId: 't1', objects: [shape, label, pic] },
          { id: 's2', objects: [] },
        ],
      },
    ],
    arrangements: [{ id: 'arr1', name: 'Default', sectionIds: ['sec1'] }],
    archived: false,
  };
}

function mockClipboardData(): {
  data: DataTransfer;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  const data = {
    setData: (type: string, val: string) => {
      store.set(type, val);
    },
    getData: (type: string) => store.get(type) ?? '',
    items: [],
    files: [],
  } as unknown as DataTransfer;
  return { data, store };
}

describe('Layer 1: Intra-Ordo lossless rich text copy, cut & paste', () => {
  it('slices rich text with 0-indexed runs and paragraph styles and round-trips through HTML losslessly', () => {
    const o = makeRichTextObject();
    // Slice across the newline: "loved the world\nThat he gave" (offsets 14..42)
    const slice = sliceRichText(o, 14, 42);
    expect(slice.text).toBe('loved the world\nThat he gave');
    expect(slice.runs).toEqual([
      {
        start: 0,
        end: 5,
        fontStyle: 'italic',
        underline: true,
        color: { r: 250, g: 204, b: 21, a: 1 },
        outline: { width: 2, color: { r: 0, g: 0, b: 0, a: 1 } },
      },
      {
        start: 16,
        end: 28,
        fontWeight: 700,
        caps: 'small',
        letterSpacing: 2,
      },
    ]);
    expect(slice.paras).toEqual([
      { align: 'center', spaceAfterPx: 12 },
      { align: 'left', bullet: { char: '•' } },
    ]);

    const html = richTextToHtml(slice, o.style);
    expect(html).toContain('data-ordo-rich=');
    expect(html).toContain('<i><u><span');

    const decoded = htmlToRichText(html, o.style);
    expect(decoded).toEqual(slice);
  });

  it('splices rich text into a target TextObject and preserves both target and pasted formatting', () => {
    const o = makeRichTextObject();
    const badgeSlice = sliceRichText(o, 0, 3); // "16 " with superscript + sizeScale + bold
    const target: TextObject = {
      id: 't2',
      type: 'text',
      box,
      text: 'Hello world',
      style: { ...DEFAULT_THEME.text },
      opacity: 1,
      runs: [{ start: 6, end: 11, fontStyle: 'italic' }],
    };

    const res = pasteRichText(target, 6, 6, badgeSlice);
    expect(res.object.text).toBe('Hello 16 world');
    expect(res.caret).toBe(9);
    expect(res.overrides).toContain('runs.sizeScale');
    expect(res.object.runs).toEqual([
      { start: 6, end: 8, baseline: 0.3, sizeScale: 0.75, fontWeight: 700 },
      { start: 9, end: 14, fontStyle: 'italic' },
    ]);
  });

  it('supports copyTextSelection, cutTextSelection, and handleTextPaste through editor actions with undo', () => {
    openPresentation(makeDeck());
    selectSlide('s1');
    const clip = mockClipboardData();
    const s1 = () => getSlide(useEditor.getState().draft!, 's1')!;
    const t1 = () => s1().objects.find((x) => x.id === 't1') as TextObject;

    // Copy "loved" (14..19) which has italic, underline, gold color, and black outline.
    const copied = actions.copyTextSelection(t1(), 14, 19, clip.data);
    expect(copied?.text).toBe('loved');
    expect(clip.store.get('text/plain')).toBe('loved');
    expect(clip.store.get('text/html')).toContain('data-ordo-rich=');

    // Paste at the end of line 2 (offset 55)
    const caret = actions.handleTextPaste(t1(), 55, 55, clip.data);
    expect(caret).toBe(60);
    expect(t1().text.endsWith('Sonloved')).toBe(true);
    const lastRun = t1().runs![t1().runs!.length - 1]!;
    expect(lastRun).toMatchObject({
      start: 55,
      end: 60,
      fontStyle: 'italic',
      underline: true,
      color: { r: 250, g: 204, b: 21, a: 1 },
    });
    // Marks theme overrides on the lyric slide!
    expect(s1().overrides).toEqual(expect.arrayContaining(['runs.color', 'runs.outline']));

    // Undo restores the exact previous state in one step.
    undo();
    expect(t1().text).toBe('16 For God so loved the world\nThat he gave his only Son');
  });
});

describe('Layer 2: Cross-application HTML <-> Ordo rich text conversion', () => {
  it('converts Bible Gateway / Logos scripture HTML with superscript verse numbers and red-letter words', () => {
    const bibleHtml = `
      <div class="passage-text">
        <p>
          <sup class="versenum">16&nbsp;</sup>For God so loved the world,
          <span class="woj">that he gave his <i>only</i> Son</span>
        </p>
      </div>
    `;
    const parsed = htmlToRichText(bibleHtml, DEFAULT_THEME.text);
    expect(parsed).not.toBeNull();
    expect(parsed!.text).toBe('16 For God so loved the world, that he gave his only Son');
    expect(parsed!.runs).toEqual([
      { start: 0, end: 3, baseline: 0.3 },
      { start: 31, end: 48, color: { r: 220, g: 38, b: 38, a: 1 } },
      { start: 48, end: 52, color: { r: 220, g: 38, b: 38, a: 1 }, fontStyle: 'italic' },
      { start: 52, end: 56, color: { r: 220, g: 38, b: 38, a: 1 } },
    ]);
  });

  it('filters out default dark body text colors from Google Docs/Word when pasting into a light-text slide box', () => {
    const gdocsHtml = `
      <p style="text-align: center">
        <span style="color: #000000; background-color: #ffffff; font-weight: 700">Sunday Service</span>
        <span style="color: rgb(34, 34, 34)"> at </span>
        <span style="color: #eab308; background-color: #1e293b; text-decoration: underline">10:00 AM</span>
      </p>
    `;
    // Target box has white text (DEFAULT_THEME.text.color is white)
    const parsedForDarkSlide = htmlToRichText(gdocsHtml, DEFAULT_THEME.text)!;
    expect(parsedForDarkSlide.text).toBe('Sunday Service at 10:00 AM');
    expect(parsedForDarkSlide.runs).toEqual([
      // #000000 and #ffffff were stripped so text uses the slide's white color, while bold is kept!
      { start: 0, end: 14, fontWeight: 700 },
      // Intentional gold color (#eab308) and dark highlight (#1e293b) are preserved!
      {
        start: 18,
        end: 26,
        color: { r: 234, g: 179, b: 8, a: 1 },
        highlight: { r: 30, g: 41, b: 59, a: 1 },
        underline: true,
      },
    ]);
    expect(parsedForDarkSlide.paras).toEqual([{ align: 'center' }]);

    // When pasting into a light-background slide box (where text is dark), dark inline color is kept.
    const darkTextStyle = { ...DEFAULT_THEME.text, color: { r: 20, g: 20, b: 20, a: 1 } };
    const parsedForLightSlide = htmlToRichText(gdocsHtml, darkTextStyle)!;
    expect(parsedForLightSlide.runs?.[0]?.color).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  it('converts HTML bulleted and numbered lists into Ordo paragraphs with bullet metadata', () => {
    const listHtml = `
      <ul>
        <li>Welcome &amp; Announcements</li>
        <li>Opening Prayer</li>
      </ul>
      <ol start="3">
        <li>Scripture Reading</li>
      </ol>
    `;
    const parsed = htmlToRichText(listHtml, DEFAULT_THEME.text)!;
    expect(parsed.text).toBe('Welcome & Announcements\nOpening Prayer\nScripture Reading');
    expect(parsed.paras).toEqual([
      { bullet: { char: '•' } },
      { bullet: { char: '•' } },
      { bullet: { auto: 'arabicPeriod', startAt: 3 } },
    ]);
  });

  it('plain text paste (Paste and Match Style) inherits the surrounding run formatting', () => {
    const o = makeRichTextObject();
    // Paste plain text inside "loved" (14..19, italic + underline + gold)
    const res = pasteRichText(o, 16, 16, { text: 'GREATLY' });
    const runAtInsert = res.object.runs?.find((r) => r.start <= 16 && r.end >= 23);
    expect(runAtInsert).toMatchObject({
      fontStyle: 'italic',
      underline: true,
      color: { r: 250, g: 204, b: 21, a: 1 },
    });
  });

  describe('a bullet written in the pasted words', () => {
    const point = { bullet: { char: '•' } };
    const list = (words: string, bullet: object = point): TextObject => ({
      ...makeRichTextObject(),
      text: words,
      runs: undefined,
      paras: words.split('\n').map(() => bullet),
    });
    const all = (o: TextObject, text: string) => pasteRichText(o, 0, o.text.length, { text });

    it('goes where the paragraph has a bullet or a number of its own', () => {
      const r = all(list('Placeholder'), '• One\n\t◦ Two\n·\u00a0\u00a0Three\n•Four');
      expect(r.object.text).toBe('One\nTwo\nThree\nFour');
      expect(r.object.paras).toEqual([point, point, point, point]);
      expect(r.caret).toBe('One\nTwo\nThree\nFour'.length);
      expect(all(list('x', { bullet: { auto: 'arabicPeriod' } }), '• One').object.text).toBe('One');
    });

    it('stays in a paragraph without one', () => {
      const plain = { ...list('Placeholder'), paras: undefined };
      expect(all(plain, '• One\n• Two').object.text).toBe('• One\n• Two');
      // Only the first of these two paragraphs is a point.
      const r = pasteRichText({ ...list('a\nb'), paras: [point, null] }, 2, 3, { text: '• One' });
      expect(r.object.text).toBe('a\n• One');
    });

    it('stays in the middle of a line, where only the lines after it are whole', () => {
      const r = pasteRichText(list('Bring '), 6, 6, { text: '• bread\n• wine' });
      expect(r.object.text).toBe('Bring • bread\nwine');
    });

    it('is not a hyphen, a number, an arrow, an empty box or a letter', () => {
      const words = '- One\n-5 degrees\n* Two\n1. Three\n→ Four\n□ Five\no Six\n✓ Seven\n•••\n●Eight';
      expect(all(list('x'), words).object.text).toBe(words);
    });

    it('goes from formatted words too, whose formatting stays on the same letters', () => {
      const slice = htmlToRichText('<p>• <b>One</b></p><p>• Two <i>three</i></p>')!;
      const o = list('Placeholder');
      const { object } = pasteRichText(o, 0, o.text.length, slice);
      expect(object.text).toBe('One\nTwo three');
      expect(object.runs?.map((r) => object.text.slice(r.start, r.end))).toEqual(['One', 'three']);
      // A list whose points have a written bullet as well.
      const both = htmlToRichText('<ul><li>• One</li><li>Two</li></ul>')!;
      const empty = { ...list(''), paras: undefined };
      expect(pasteRichText(empty, 0, 0, both).object).toMatchObject({
        text: 'One\nTwo',
        paras: [point, point],
      });
    });
  });
});

describe('Layer 3: Slide canvas object copy, cut & paste', () => {
  beforeEach(() => {
    openPresentation(makeDeck());
    selectSlide('s1');
  });

  it('serializes and parses slide objects via data-ordo-objects HTML and clones them with fresh IDs and groups', () => {
    const p = useEditor.getState().draft!;
    const s1 = getSlide(p, 's1')!;
    const { html, text } = serializeObjectsToHtml(s1.objects.slice(0, 2), 's1');
    expect(html).toContain('data-ordo-objects=');
    expect(text).toContain('16 For God so loved the world');

    const parsed = parseObjectsFromHtml(html);
    expect(parsed?.sourceSlideId).toBe('s1');
    expect(parsed?.objects).toHaveLength(2);

    const res = pasteObjects(p, 's1', parsed!.objects, { dx: 20, dy: 20 });
    const nextS1 = getSlide(res.p, 's1')!;
    expect(nextS1.objects).toHaveLength(5);
    expect(res.ids).toHaveLength(2);

    const [copyShape, copyText] = nextS1.objects.slice(3);
    expect(copyShape!.id).not.toBe('sh1');
    expect(copyText!.id).not.toBe('t1');
    expect(copyShape!.box.x).toBe(120);
    expect(copyShape!.box.y).toBe(120);
    // Both copies share a fresh group ID distinct from the original group 1!
    expect(copyShape!.origin?.group).toBeDefined();
    expect(copyShape!.origin?.group).not.toBe(1);
    expect(copyShape!.origin?.group).toBe(copyText!.origin?.group);
  });

  it('copies objects on slide 1 (offsetting on same slide) and pastes at original coordinates on slide 2', async () => {
    const clip = mockClipboardData();
    selectObjects(['sh1', 't1'], 't1');
    expect(actions.copySelection(clip.data)).toBe(true);

    // Paste onto the same slide (s1): offsets by (+20, +20)
    const idsSame = await actions.tryPasteObjectsFromClipboard(clip.data);
    expect(idsSame).toHaveLength(2);
    const pastedOnS1 = currentObjects();
    expect(pastedOnS1[0]!.box.x).toBe(120);
    expect(pastedOnS1[0]!.box.y).toBe(120);

    // Switch to slide 2 and paste: lands at exact original coordinates (100, 100)!
    selectSlide('s2');
    const freshClip = mockClipboardData();
    freshClip.data.setData('text/html', clip.store.get('text/html')!);
    freshClip.data.setData('text/plain', clip.store.get('text/plain')!);
    const idsOther = await actions.tryPasteObjectsFromClipboard(freshClip.data);
    expect(idsOther).toHaveLength(2);
    const pastedOnS2 = currentObjects();
    expect(pastedOnS2[0]!.box.x).toBe(100);
    expect(pastedOnS2[0]!.box.y).toBe(100);
  });

  it('cuts objects from a slide and pastes them back at their original position', async () => {
    const clip = mockClipboardData();
    selectObjects(['img1']);
    expect(actions.cutSelection(clip.data)).toBe(true);
    expect(getSlide(useEditor.getState().draft!, 's1')!.objects.some((o) => o.id === 'img1')).toBe(false);

    const ids = await actions.tryPasteObjectsFromClipboard(clip.data);
    expect(ids).toHaveLength(1);
    const restored = currentObjects()[0]!;
    expect(restored.type).toBe('image');
    expect(restored.box.x).toBe(600);
    expect(restored.box.y).toBe(100);
  });

  it('falls back to the in-memory object buffer when OS clipboard was not updated, and invalidates on blur', async () => {
    selectObjects(['sh1']);
    // Simulate a keyboard copy without a synchronous DataTransfer (e.g., Safari collapsed selection).
    expect(actions.copySelection()).toBe(true);

    // Pasting when the OS clipboard still holds stale text from earlier pastes the copied object.
    const staleClip = mockClipboardData();
    staleClip.data.setData('text/plain', 'stale text from another app');
    const pasted = await actions.tryPasteObjectsFromClipboard(staleClip.data);
    expect(pasted).toHaveLength(1);
    expect(currentObjects()[0]!.type).toBe('shape');

    // Once the user switches away (window blur), an external clipboard copy could have happened:
    // plain text in the OS clipboard must now win over the stale in-memory buffer.
    actions.markExternalClipboard();
    const externalClip = mockClipboardData();
    externalClip.data.setData('text/plain', 'fresh external text');
    expect(actions.tryPasteObjectsFromClipboard(externalClip.data)).toBeNull();
  });

  it('supports plainOnly paste (Ctrl/Cmd+Shift+V) that strips rich HTML formatting', () => {
    const clip = mockClipboardData();
    const s1 = () => getSlide(useEditor.getState().draft!, 's1')!;
    const t1 = () => s1().objects.find((x) => x.id === 't1') as TextObject;

    actions.copyTextSelection(t1(), 14, 19, clip.data); // "loved" (italic + underline + gold)
    const caret = actions.handleTextPaste(t1(), 55, 55, clip.data, undefined, true);
    expect(caret).toBe(60);
    expect(t1().text.endsWith('Sonloved')).toBe(true);
    // Plain-text paste must not carry over the italic/underline/gold run from "loved".
    const runAtEnd = t1().runs?.find((r) => r.start <= 55 && r.end >= 60);
    expect(runAtEnd?.fontStyle).toBeUndefined();
    expect(runAtEnd?.underline).toBeUndefined();
  });
});

describe('Layer 4: Whole-slide copy, cut & paste', () => {
  beforeEach(() => {
    useToasts.setState({ list: [] });
    openPresentation(makeDeck());
    selectSlide('s1');
  });

  it('serializes, parses, and pastes whole slides with fresh slide/object IDs and preserved groups', () => {
    const p = useEditor.getState().draft!;
    const s1 = getSlide(p, 's1')!;
    const { html, text } = serializeSlidesToHtml([s1]);
    expect(html).toContain('data-ordo-slides=');
    expect(text).toContain('16 For God so loved the world');
    // htmlToRichText must not treat slide payloads as plain rich text.
    expect(htmlToRichText(html)).toBeNull();

    const parsed = parseSlidesFromHtml(html);
    expect(parsed?.slides).toHaveLength(1);

    const res = pasteSlides(p, 's1', parsed!.slides);
    expect(res.ids).toHaveLength(1);
    const pastedId = res.ids[0]!;
    expect(pastedId).not.toBe('s1');
    const sec = res.p.sections[0]!;
    expect(sec.slides.map((s) => s.id)).toEqual(['s1', pastedId, 's2']);
    const pastedSlide = getSlide(res.p, pastedId)!;
    expect(pastedSlide.objects).toHaveLength(3);
    expect(pastedSlide.objects[0]!.id).not.toBe('sh1');
    expect(pastedSlide.lyricObjectId).toBe(pastedSlide.objects[1]!.id);
    // Group relationship is preserved on the newly cloned slide.
    expect(pastedSlide.objects[0]!.origin?.group).toBeDefined();
    expect(pastedSlide.objects[0]!.origin?.group).toBe(pastedSlide.objects[1]!.origin?.group);
  });

  it('copies and pastes a slide through actions, and cuts a slide while refusing to cut the only slide', async () => {
    const clip = mockClipboardData();
    expect(actions.copySlideSelection(clip.data, 's1')).toBe(true);

    selectSlide('s2');
    const pastedIds = await actions.tryPasteSlidesFromClipboard(clip.data);
    expect(pastedIds).toHaveLength(1);
    expect(useEditor.getState().draft!.sections[0]!.slides).toHaveLength(3);
    expect(useEditor.getState().slideId).toBe(pastedIds![0]);

    // Cut the newly pasted slide and paste it back.
    const cutClip = mockClipboardData();
    expect(actions.cutSlideSelection(cutClip.data, pastedIds![0])).toBe(true);
    expect(useEditor.getState().draft!.sections[0]!.slides).toHaveLength(2);

    // Cut down to 1 slide, then refuse cutting the last remaining slide.
    expect(actions.cutSlideSelection(null, 's2')).toBe(true);
    expect(useEditor.getState().draft!.sections[0]!.slides).toHaveLength(1);
    expect(actions.cutSlideSelection(null, 's1')).toBe(false);
    expect(useToasts.getState().list.at(-1)?.text).toBe('A presentation keeps at least one slide.');
  });
});

/**
 * Follow-up 0.17.0 item 1 (`BG_FIXED_ON`): a copied slide's background is still a background (fixed, locked and
 * changed by the Background controls), so `pastedSlide` keeps `origin.role 'bg'` and only that part of the identity
 * (`shapeId` and `ph` are still dropped). Off: the role is dropped, as in 0.16.1.
 */
describe('Whole-slide paste keeps an imported background (BG_FIXED_ON)', () => {
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const bgRect: ShapeObject = {
    id: 'bg',
    type: 'shape',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    shape: 'rect',
    fill: white,
    opacity: 1,
    radius: 0,
    origin: { src: 'pptx', shapeId: 2, ph: 'bg', role: 'bg', group: 3 },
  };
  const bgPic: ImageObject = {
    id: 'bgpic',
    type: 'image',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    mediaId: 'm1',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    origin: { src: 'pptx', shapeId: 4, role: 'bg' },
  };
  const title: TextObject = {
    ...makeRichTextObject(),
    id: 'title',
    origin: { src: 'pptx', shapeId: 5, ph: 'title', role: 'title' },
  };
  const html = () => serializeSlidesToHtml([{ id: 's9', objects: [bgRect, bgPic, title] } as never]).html;
  it('on: keeps role bg (and the group), drops shapeId and ph; other roles are dropped as before', () => {
    const objects = parseSlidesFromHtml(html(), undefined, { bgFixed: true })!.slides[0]!.objects;
    expect(objects.map((o) => o.origin)).toEqual([
      { src: 'pptx', role: 'bg', group: 3 },
      { src: 'pptx', role: 'bg' },
      undefined,
    ]);
  });
  it('off (0.16.1): the role is dropped, only a group is kept', () => {
    const objects = parseSlidesFromHtml(html(), undefined, { bgFixed: false })!.slides[0]!.objects;
    expect(objects.map((o) => o.origin)).toEqual([{ src: 'pptx', group: 3 }, undefined, undefined]);
  });
  it('an object paste (not a slide) drops the role either way', () => {
    const { html: h } = serializeObjectsToHtml([bgRect, bgPic]);
    expect(parseObjectsFromHtml(h)!.objects.map((o) => o.origin)).toEqual([
      { src: 'pptx', group: 3 },
      undefined,
    ]);
  });
});

/**
 * Follow-up 0.17.0 item 2, "Copies" (owner Q1): a slide copy keeps its locks (Duplicate slide, the in-app slide paste
 * and `pastedSlide`); an object Copy, Paste or Duplicate drops the lock on the copy, so the copy can be moved off the
 * original (an imported background's copy is stored as `'none'`, else its role would lock it again). With
 * OBJECT_LOCK_ON off every copy is 0.16.1's: the copy is the original's, `lock` and all.
 */
describe('Copies and the user lock (OBJECT_LOCK_ON, Q1)', () => {
  const ON = { objectLock: true } as const;
  const OFF = { objectLock: false } as const;
  const bgNone: ShapeObject = {
    id: 'bgn',
    type: 'shape',
    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    shape: 'rect',
    fill: { r: 255, g: 255, b: 255, a: 1 },
    opacity: 1,
    radius: 0,
    lock: 'none',
    origin: { src: 'pptx', shapeId: 2, role: 'bg' },
  };
  function lockedDeck(): Presentation {
    const p = makeDeck();
    const s1 = p.sections[0]!.slides[0]!;
    s1.objects = [
      bgNone,
      { ...s1.objects[0]!, lock: 'all' },
      { ...s1.objects[1]!, lock: 'position' },
      s1.objects[2]!,
    ];
    return p;
  }
  const locksOf = (p: Presentation, slideId: string) => getSlide(p, slideId)!.objects.map((o) => o.lock);
  const copiesOf = (p: Presentation, slideId: string, ids: readonly string[]) =>
    ids.map((id) => getSlide(p, slideId)!.objects.find((o) => o.id === id)!);

  beforeEach(() => {
    useToasts.setState({ list: [] });
    openPresentation(lockedDeck());
    selectSlide('s1');
  });

  it('pasteObjects drops the lock on the copies (a background copy is stored unlocked), the originals keep theirs', () => {
    const p = lockedDeck();
    const src = getSlide(p, 's1')!.objects;
    const r = pasteObjects(p, 's1', src, { dx: 20, dy: 20 }, ON);
    expect(copiesOf(r.p, 's1', r.ids).map((o) => o.lock)).toEqual(['none', undefined, undefined, undefined]);
    // Dropped, not written: only the background's copy carries the field.
    expect(copiesOf(r.p, 's1', r.ids).map((o) => 'lock' in o)).toEqual([true, false, false, false]);
    expect(locksOf(r.p, 's1').slice(0, 4)).toEqual(['none', 'all', 'position', undefined]);
  });

  it('pasteObjects off (0.16.1): the copies keep `lock` as the originals hold it', () => {
    const p = lockedDeck();
    const r = pasteObjects(p, 's1', getSlide(p, 's1')!.objects, { dx: 20, dy: 20 }, OFF);
    expect(copiesOf(r.p, 's1', r.ids).map((o) => o.lock)).toEqual(['none', 'all', 'position', undefined]);
  });

  // Main's #80 removed the unused one-object `duplicateObject`; one object is `duplicateObjects` of one id.
  it('duplicateObjects drops the lock on the copy, of several objects and of one; off it keeps it', () => {
    const p = lockedDeck();
    const on = duplicateObjects(p, 's1', ['bgn', 'sh1', 't1'], ON);
    expect(copiesOf(on.p, 's1', on.ids).map((o) => o.lock)).toEqual(['none', undefined, undefined]);
    expect(getSlide(on.p, 's1')!.objects.find((o) => o.id === 'sh1')!.lock).toBe('all');
    const off = duplicateObjects(p, 's1', ['bgn', 'sh1', 't1'], OFF);
    expect(copiesOf(off.p, 's1', off.ids).map((o) => o.lock)).toEqual(['none', 'all', 'position']);

    const one = duplicateObjects(p, 's1', ['sh1'], ON);
    expect(one.ids).toHaveLength(1);
    expect(copiesOf(one.p, 's1', one.ids)[0]!.lock).toBeUndefined();
    const oneOff = duplicateObjects(p, 's1', ['sh1'], OFF);
    expect(oneOff.ids).toHaveLength(1);
    expect(copiesOf(oneOff.p, 's1', oneOff.ids)[0]!.lock).toBe('all');
  });

  it('Copy then Paste (system clipboard and the in-memory buffer) and Duplicate in the editor: the copy is unlocked', async () => {
    const clip = mockClipboardData();
    selectObjects(['sh1', 't1'], 't1');
    expect(actions.copySelection(clip.data)).toBe(true);
    const viaSystem = await actions.tryPasteObjectsFromClipboard(clip.data);
    expect(viaSystem).toHaveLength(2);
    const draft = () => useEditor.getState().draft!;
    expect(copiesOf(draft(), 's1', viaSystem!).map((o) => o.lock)).toEqual([undefined, undefined]);

    selectObjects(['sh1'], 'sh1');
    expect(actions.copySelection()).toBe(true);
    const stale = mockClipboardData();
    stale.data.setData('text/plain', 'stale');
    const viaMemory = await actions.tryPasteObjectsFromClipboard(stale.data);
    expect(viaMemory).toHaveLength(1);
    expect(copiesOf(draft(), 's1', viaMemory!)[0]!.lock).toBeUndefined();

    selectObjects(['sh1', 't1'], 't1');
    actions.duplicateSelection();
    const dup = useEditor.getState().objectIds;
    expect(dup).toHaveLength(2);
    expect(dup).not.toContain('sh1');
    expect(copiesOf(draft(), 's1', dup).map((o) => o.lock)).toEqual([undefined, undefined]);
    // The originals are untouched.
    expect(copiesOf(draft(), 's1', ['sh1', 't1']).map((o) => o.lock)).toEqual(['all', 'position']);
  });

  it('a slide copy keeps every lock: Duplicate slide, the in-app slide paste and pastedSlide', async () => {
    const p = lockedDeck();
    const dup = duplicateSlide(p, 's1');
    const dupSlide = dup.sections[0]!.slides[1]!;
    expect(dupSlide.objects.map((o) => o.lock)).toEqual(['none', 'all', 'position', undefined]);

    const { html } = serializeSlidesToHtml([getSlide(p, 's1')!]);
    const parsed = parseSlidesFromHtml(html)!;
    expect(parsed.slides[0]!.objects.map((o) => o.lock)).toEqual(['none', 'all', 'position', undefined]);
    const pasted = pasteSlides(p, 's1', parsed.slides);
    expect(locksOf(pasted.p, pasted.ids[0]!)).toEqual(['none', 'all', 'position', undefined]);

    const clip = mockClipboardData();
    expect(actions.copySlideSelection(clip.data, 's1')).toBe(true);
    selectSlide('s2');
    const ids = await actions.tryPasteSlidesFromClipboard(clip.data);
    expect(ids).toHaveLength(1);
    expect(locksOf(useEditor.getState().draft!, ids![0]!)).toEqual(['none', 'all', 'position', undefined]);
  });
});

describe('Table cell & cell-range copy, cut & paste', () => {
  beforeEach(() => {
    const deck = makeDeck();
    const tbl = newTable(DEFAULT_THEME, {
      cells: [
        ['A1', 'B1', ''],
        ['A2', 'B2', ''],
        ['', '', ''],
      ],
    });
    tbl.id = 'tbl1';
    deck.sections[0]!.slides[0]!.objects.push(tbl);
    openPresentation(deck);
    selectSlide('s1');
    selectObjects(['tbl1']);
  });

  const cellsOf = () =>
    (getSlide(useEditor.getState().draft!, 's1')!.objects.find((o) => o.id === 'tbl1') as ShapeObject).table!
      .cells;

  it('copies a 2x2 cell range as TSV + HTML table and pastes it at a new anchor cell', () => {
    const clip = mockClipboardData();
    selectCellRange('tbl1', 0, { r0: 0, c0: 0, r1: 1, c1: 1 });
    expect(actions.copyTableCellSelection(clip.data)).toBe(true);
    expect(clip.store.get('text/plain')).toBe('A1\tB1\nA2\tB2');
    expect(clip.store.get('text/html')).toContain('<table>');

    // Cell index 4 in a 3x3 table is (row 1, col 1).
    selectCell('tbl1', 4);
    expect(actions.pasteIntoSelectedTableCell('tbl1', 4, undefined, clip.data)).toBe(true);
    expect(cellsOf()[4]!.text).toBe('A1');
    expect(cellsOf()[5]!.text).toBe('B1');
    expect(cellsOf()[7]!.text).toBe('A2');
    expect(cellsOf()[8]!.text).toBe('B2');
  });

  it('cuts a cell range (clearing source cells) and pastes plain text directly into a selected cell', () => {
    const clip = mockClipboardData();
    selectCellRange('tbl1', 0, { r0: 0, c0: 0, r1: 0, c1: 1 });
    expect(actions.cutTableCellSelection(clip.data)).toBe(true);
    expect(cellsOf()[0]!.text ?? '').toBe('');
    expect(cellsOf()[1]!.text ?? '').toBe('');

    // Paste single plain-text value into cell 6 (row 2, col 0) without creating a stray TextObject.
    const textClip = mockClipboardData();
    textClip.data.setData('text/plain', 'Solo value');
    selectCell('tbl1', 6);
    const beforeCount = getSlide(useEditor.getState().draft!, 's1')!.objects.length;
    expect(actions.pasteIntoSelectedTableCell('tbl1', 6, undefined, textClip.data)).toBe(true);
    expect(cellsOf()[6]!.text).toBe('Solo value');
    expect(getSlide(useEditor.getState().draft!, 's1')!.objects).toHaveLength(beforeCount);
  });
});
