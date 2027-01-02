import { type Presentation, slideNumber, type TextObject } from '@ordo/domain';
import { NUMBER_MARK, NUMBER_ROLE } from '@ordo/domain/dressed.ts';

/** What an imported layout holds in place of the number (domain `dressed.ts`). */
const FILE_MARK = '‹#›';

/**
 * What the panel says under the words of a box that shows the slide's number: its field holds a mark (or the number the
 * file had), the slide the number, and nothing else tells why, or what typing over it does.
 */
export function slideNumberNote(o: TextObject, draft: Presentation, slideId: string): string | undefined {
  const role = o.origin?.role === NUMBER_ROLE;
  const mark =
    (role || o.origin?.src === 'pptx') && o.text.includes(FILE_MARK)
      ? FILE_MARK
      : role && o.text.includes(NUMBER_MARK)
        ? NUMBER_MARK
        : undefined;
  if (mark)
    return `${mark} shows the slide’s number, ${slideNumber(draft, slideId)} here. Keep it, and the number is right wherever the slide goes.`;
  if (role && /^\s*\d{1,4}\s*$/.test(o.text))
    return 'This is the slide’s number, and is right wherever the slide goes. Type over it to keep a number of your own.';
  return undefined;
}
