import { api } from '@ordo/client';
import type { Presentation, Slide } from '@ordo/domain';
import type { FileSlides } from '../../components/appMode.ts';
import { dismissToast, errorText, toast } from '../../state/toasts.ts';
import { pasteCopiedObjects } from './actions.ts';
import { change, selectSlide, useEditor } from './editorStore.ts';
import { pasteSlides } from './ops/clipboard.ts';
import { asItStands } from './ops/layouts.ts';
import { useSlidePicks } from './slidePicks.ts';

/** Put slides of other decks after slide `after` (else the open one) and pick them; false when they do not fit. */
export function joinSlides(from: readonly { slide: Slide; deck: Presentation }[], after?: string): boolean {
  let ids: string[] = [];
  let full = false;
  change((d) => {
    const here = after && d.sections.some((s) => s.slides.some((x) => x.id === after));
    const r = pasteSlides(
      d,
      here ? after : useEditor.getState().slideId,
      from.map((x) => asItStands(x.slide, x.deck)),
    );
    ids = r.ids;
    full = !!r.full;
    return r.p;
  });
  if (full) toast('This section is full. Add the slides to another one.', 'warn');
  if (!ids[0]) return false;
  selectSlide(ids[0]);
  // All of them picked, so they can be moved or deleted together.
  if (ids.length > 1) useSlidePicks.setState({ ids });
  return true;
}

/** Let the faces decks `from` brought along in their files draw in deck `to` as well. */
export async function bringFonts(to: string, from: Iterable<string>): Promise<void> {
  for (const id of new Set(from))
    await api(`/presentations/${encodeURIComponent(to)}/fonts-from`, {
      method: 'POST',
      json: { from: id },
    }).catch(() => undefined);
}

export type ReadSlides = (file: File, tell: (frac: number) => void) => Promise<FileSlides>;
/** Slides to be read: what they are called, and the reading. */
export type SlideSource = {
  name: string;
  read: (tell: (frac: number) => void) => Promise<FileSlides>;
  /** Their objects go on the open slide, and not they themselves into the deck. */
  boxes?: boolean;
};
const count = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);

/** Every slide of the sources into the open deck, after slide `after`; of boxes, onto it. */
export async function insertSlides(
  sources: readonly SlideSource[],
  after: string | undefined,
  canEdit: () => boolean,
): Promise<void> {
  const deckId = useEditor.getState().draft?.id;
  let at = after;
  for (const f of sources) {
    let id = toast(`Reading ${f.name}…`, 'info', 0);
    let last = 0;
    let got: FileSlides | undefined;
    try {
      got = await f.read((frac) => {
        const pct = Math.floor(frac * 10) * 10;
        if (pct <= last) return;
        last = pct;
        dismissToast(id);
        id = toast(`Reading ${f.name}… ${pct}%`, 'info', 0);
      });
      const { deck, lost, offline } = got;
      if (useEditor.getState().draft?.id !== deckId || !deckId || !canEdit()) {
        toast(`${f.name} was not added: its deck is closed or locked now.`, 'warn', 8000);
        continue;
      }
      const slides = deck.sections.flatMap((s) => s.slides);
      let added = '';
      if (f.boxes) {
        // Not the white of the slide they were read on: it would cover what is here.
        const objects = (slides[0]?.objects ?? []).filter((o) => o.origin?.role !== 'bg');
        const n = pasteCopiedObjects(objects, undefined, 0, at).length;
        if (n) added = count(n, 'object');
      } else if (
        joinSlides(
          slides.map((slide) => ({ slide, deck })),
          at,
        )
      ) {
        at = useSlidePicks.getState().ids.at(-1) ?? useEditor.getState().slideId;
        added = count(slides.length, 'slide');
      }
      if (!added) continue;
      await bringFonts(deckId, [deck.id]);
      toast(`${added} added from ${f.name}.`, 'ok');
      if (offline)
        toast(
          `${lost ? `${count(lost, 'picture')} did not come` : 'The picture is only as sharp as it was on the slide'}: Google Slides keeps this deck offline on this computer, and other sites cannot open its pictures there. In Google Slides choose File → Download → PowerPoint and drop that file here. Or turn off Offline in the settings of Google Slides, reload the deck, and copy again.`,
          'warn',
          20_000,
        );
      else if (lost)
        toast(
          `${count(lost, 'picture')} did not come from Google. If you copied a while ago, copy again and paste right away.`,
          'warn',
          10_000,
        );
    } catch (e) {
      toast(`${f.name}: ${errorText(e)}`, 'error', 10_000);
    } finally {
      dismissToast(id);
      await got?.close();
    }
  }
}
