/** What the hub hands the preview page, and what it gets back. Shared by both, so it imports only types. */
import type { Slide } from '@ordo/domain';

/**
 * The size of every preview, and there is no other (owner, 2027-01-02): what cannot be read in it is too small for the room as well.
 * `smallest`: letters under this, in px of the 1920 wide slide, are pointed out; 36 px are 12 in the preview.
 */
export const PREVIEW = { width: 640, height: 360, smallest: 36 } as const;

export type SlideJob = {
  /** As a screen shows it: with what its layout draws, and without the words of a licensed Bible. */
  slide: Slide;
  /** Its own objects, by id: what a layout draws is not for the assistant to mend. */
  own: string[];
  background?: string;
  pictures: Record<string, { url: string; mime: string }>;
};

export type Finding =
  | { id: string; what: 'overflow'; words: string; px: number }
  | { id: string; what: 'broken'; words: string; word: string }
  | { id: string; what: 'off_slide'; words: string }
  | { id: string; what: 'overlap'; words: string; other: string }
  | { id: string; what: 'contrast'; words: string; ratio: number }
  | { id: string; what: 'small'; words: string; px: number };

export const findingWords = (f: Finding): string => {
  const at = `${f.id} "${f.words}"`;
  switch (f.what) {
    case 'overflow':
      return `${at} runs ${f.px} px past its box: fewer words, a smaller size or a larger box`;
    case 'broken':
      return `${at} is too narrow for "${f.word}", which breaks in the middle: a smaller size or a wider box`;
    case 'off_slide':
      return `${at} reaches the edge of the slide or leaves it`;
    case 'overlap':
      return `${at} lies over the words of ${f.other}`;
    case 'contrast':
      return `${at} is hard to see on what is behind it (contrast ${f.ratio}, at least 3, better 4.5)`;
    case 'small':
      return `${at} is ${f.px} px: too small to read from the back of a room (at least ${PREVIEW.smallest})`;
  }
};
