/**
 * What Google Slides puts on the clipboard (design/31 §4.6). Chrome passes its own formats on to other sites; Safari
 * keeps them back, and copied slides leave there only an empty text.
 */
export type GoogleCopy = { kind: 'slides' | 'boxes'; page: string; pictures: string };
type Readable = Pick<DataTransfer, 'getData'>;

const G = 'application/x-vnd.google-docs-';
const PAGE = `${G}drawings-page+wrapped`;
const BOXES = `${G}drawings-object+wrapped`;
const PICTURES = `${G}image-clip+wrapped`;
const MARK = `${G}internal-clip-id`;

/** Slides or boxes copied in Google Slides, when the browser passes them on. */
export function googleCopy(d: Readable | null | undefined): GoogleCopy | undefined {
  const slides = d?.getData(PAGE);
  const page = slides || d?.getData(BOXES);
  if (!d || !page) return undefined;
  return { kind: slides ? 'slides' : 'boxes', page, pictures: d.getData(PICTURES) };
}

/** Something was copied in a Google editor, and nothing of it is here. */
export function googleLeftNothing(d: Readable | null | undefined): boolean {
  if (!d || d.getData(PAGE) || d.getData(BOXES) || d.getData('text/plain').trim()) return false;
  const html = d.getData('text/html');
  if (!html.includes('docs-internal-guid') && !d.getData(MARK)) return false;
  const words = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>|&nbsp;/g, '');
  return !words.trim();
}

/** What to say then. `keys`: pasted with the keyboard, which is the only way to all of the clipboard. */
export function googleHint(d: Readable | null | undefined, keys: boolean): string {
  if (!keys)
    return 'To paste slides copied in Google Slides, press Ctrl+V (⌘V on Mac) instead of using the menu.';
  if (d?.getData(MARK))
    return 'Google Slides gave nothing to paste. The owner of that deck may not allow copying from it.';
  return 'This browser does not pass on slides copied in Google Slides. Copy and paste them in Chrome. Or in Google Slides choose File → Download → PowerPoint, and drop that file here.';
}
