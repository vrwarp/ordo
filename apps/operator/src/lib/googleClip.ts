/**
 * What Google Slides puts on the clipboard (design/31 §4.6). Chrome passes its own formats on to other sites; Safari
 * keeps them back, and copied slides leave there only an empty text.
 */
export type GoogleCopy = { kind: 'slides' | 'boxes'; page: string; pictures: string; html?: string };
type Readable = Pick<DataTransfer, 'getData'>;

const G = 'application/x-vnd.google-docs-';
const PAGE = `${G}drawings-page+wrapped`;
const BOXES = `${G}drawings-object+wrapped`;
const PICTURES = `${G}image-clip+wrapped`;
const MARK = `${G}internal-clip-id`;
const GUID = 'docs-internal-guid';
const EMBEDDED = 'src="data:image/';
const MAX_PICTURES = 20;
const MAX_CHARS = 70_000_000;

/** Slides or boxes copied in Google Slides, when the browser passes them on. */
export function googleCopy(d: Readable | null | undefined): GoogleCopy | undefined {
  const slides = d?.getData(PAGE);
  const page = slides || d?.getData(BOXES);
  if (!d || !page) return undefined;
  return {
    kind: slides ? 'slides' : 'boxes',
    page,
    pictures: d.getData(PICTURES),
    html: d.getData('text/html'),
  };
}

/** Something was copied in a Google editor, and nothing of it is here. */
export function googleLeftNothing(d: Readable | null | undefined): boolean {
  if (!d || d.getData(PAGE) || d.getData(BOXES) || d.getData('text/plain').trim()) return false;
  const html = d.getData('text/html');
  if (!html.includes(GUID) && !d.getData(MARK)) return false;
  if (html.includes(EMBEDDED)) return false;
  const words = html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>|&nbsp;/g, '');
  return !words.trim();
}

/**
 * The pictures inside the HTML of copied boxes: all there is of them in a browser that keeps Google's own formats back.
 * `rest` is the HTML without their data, which can be longer than what is read of a paste.
 */
export function googleEmbedded(html: string): { pictures: File[]; rest: string } {
  const pictures: File[] = [];
  if (html.length > MAX_CHARS || !html.includes(GUID)) return { pictures, rest: html };
  let rest = '';
  let pos = 0;
  for (;;) {
    const at = html.indexOf(EMBEDDED, pos);
    const from = at + 'src="'.length;
    const end = at < 0 ? -1 : html.indexOf('"', from);
    if (end < 0) return { pictures, rest: rest + html.slice(pos) };
    rest += `${html.slice(pos, from)}"`;
    pos = end + 1;
    const comma = html.indexOf(',', from);
    const kind = /^data:image\/(png|jpeg|gif|webp);base64$/.exec(
      html.slice(from, Math.min(comma, from + 40)),
    )?.[1];
    if (!kind || comma > end || pictures.length >= MAX_PICTURES) continue;
    try {
      const bytes = Uint8Array.from(atob(html.slice(comma + 1, end)), (c) => c.charCodeAt(0));
      const name = `Google Slides ${pictures.length + 1}.${kind === 'jpeg' ? 'jpg' : kind}`;
      pictures.push(new File([bytes], name, { type: `image/${kind}` }));
    } catch {
      // Not a picture after all.
    }
  }
}

/** What to say then. `keys`: pasted with the keyboard, which is the only way to all of the clipboard. */
export function googleHint(d: Readable | null | undefined, keys: boolean): string {
  if (!keys)
    return 'To paste slides copied in Google Slides, press Ctrl+V (⌘V on Mac) instead of using the menu.';
  if (d?.getData(MARK))
    return 'Google Slides gave nothing to paste. The owner of that deck may not allow copying from it.';
  return 'This browser does not pass on slides copied in Google Slides. Copy and paste them in Chrome. Or in Google Slides choose File → Download → PowerPoint, and drop that file here.';
}
