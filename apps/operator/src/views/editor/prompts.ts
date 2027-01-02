import type { Box, Rgba, Slide, TextObject } from '@ordo/domain';
import { isTitleBox, promptColor } from './ops/deckLook.ts';

/**
 * What the empty boxes of a slide's layout ask for (design/31 W3), drawn over the canvas and never on a screen: in a
 * colour that can be read there, and in as many words as the box has room for.
 */
export type Prompt = { text: string; size: number; color: Rgba };

/** The smallest that can be read, px. */
const LEAST = 11;
const WORDS = ['Click to add words', 'Words'];
const area = (b: Box) => b.w * b.h;

/** The words for box `o`, those of its layout or the longest first. A page of many small titles or subtitles has one title and no subtitle. */
function wordsOf(o: TextObject, s: Pick<Slide, 'objects'>): readonly string[] {
  return o.prompt ? [o.prompt, ...usual(o, s)] : usual(o, s);
}

function usual(o: TextObject, s: Pick<Slide, 'objects'>): readonly string[] {
  const ph = o.origin?.ph ?? '';
  if (ph === 'title:number') return ['Click to add a number', 'Number'];
  if (/^body:when\d$/.test(ph)) return ['Date'];
  if (/^body:what\d$/.test(ph)) return ['What happens', 'Words'];
  const step = /^body:step(\d)$/.exec(ph)?.[1];
  if (step) return [['First', 'Second', 'Third'][Number(step) - 1] ?? 'Next'].map((n) => `${n} step`);
  if (isTitleBox(o)) {
    const larger = s.objects.some((x) => isTitleBox(x) && area(x.box) > area(o.box));
    return larger ? WORDS : ['Click to add a title', 'Title'];
  }
  if (/^subTitle(:|$)/.test(ph)) {
    const n = s.objects.filter((x) => /^subTitle(:|$)/.test(x.origin?.ph ?? '')).length;
    return n > 1 ? WORDS : ['Subtitle'];
  }
  if (ph === 'body:quote') return ['The words'];
  if (ph === 'body:ref') return ['Where it is from'];
  if (ph === 'body:caption')
    return s.objects.some((x) => x.origin?.ph === 'title:number') ? ['What it stands for'] : ['Caption'];
  return WORDS;
}

/** Whether `text` fits in `w` by `h` px at `size` px, by the usual width of a letter. */
function fits(text: string, w: number, h: number, size: number): boolean {
  const room = Math.floor(w / (size * 0.56));
  let lines = 0;
  for (const line of text.split('\n')) {
    lines++;
    let at = 0;
    for (const word of line.split(' ')) {
      if (word.length > room) return false;
      if (at && at + 1 + word.length > room) {
        lines++;
        at = 0;
      }
      at += (at ? 1 : 0) + word.length;
    }
  }
  return lines * size * 1.2 <= h;
}

/** The prompt of the empty box `o` of slide `s`, shown as `shown` at `scale` px a slide px; no words where none fit. */
export function promptFor(
  o: TextObject,
  s: Slide,
  shown: Slide,
  backgroundMediaId: string | undefined,
  scale: number,
  /** Under a finger one tap selects: it takes two. */
  touch = false,
): Prompt {
  const full = Math.max(LEAST, o.style.fontSizePx * 0.55 * scale);
  const [w, h] = [(o.box.w - 16) * scale - 2, o.box.h * scale - 2];
  // Smaller words before shorter ones.
  const [text, size] = wordsOf(o, s)
    .map((t) => (touch && t !== o.prompt ? t.replace(/^Click to/, 'Double-tap to') : t))
    .flatMap((t) => [1, 0.75, 0.5, 0].map((k) => [t, Math.max(LEAST, full * k)] as const))
    .find(([t, px]) => fits(t, w, h, px)) ?? ['', full];
  return {
    text,
    size,
    color: promptColor({ backgroundMediaId }, shown, o),
  };
}
