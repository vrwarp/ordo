import type { TextObject } from '@ordo/domain';
import type { ContextMenuEntry } from '../../components/ContextMenu.tsx';
import {
  checkAll,
  keepWord,
  mistakesOf,
  setSpelling,
  suggestionsFor,
  type Word,
} from '../../spelling/spelling.ts';
import { toast } from '../../state/toasts.ts';
import { selectSlide, useEditor } from './editorStore.ts';
import { replaceWord, showWords } from './textCommands.ts';

/** The menu on a misspelled word. */
export async function spellingEntries(objectId: string, w: Word): Promise<ContextMenuEntry[]> {
  const found = await suggestionsFor(w.word);
  return [
    ...(found.length
      ? found.map(
          (s): ContextMenuEntry => ({
            label: s,
            onSelect: () => {
              const o = useEditor
                .getState()
                .draft?.sections.flatMap((x) => x.slides.flatMap((y) => y.objects))
                .find((x) => x.id === objectId);
              // Someone may have typed while the menu was open.
              if (o?.type === 'text' && o.text.slice(w.start, w.end).replaceAll('’', "'") === w.word)
                replaceWord(objectId, w.start, w.end, s.replaceAll("'", '’'));
            },
          }),
        )
      : [{ label: 'No suggestions', disabled: true, onSelect: () => {} } satisfies ContextMenuEntry]),
    { kind: 'separator' },
    { label: `Add “${w.word}” to the dictionary`, onSelect: () => keepWord(w.word) },
    { label: 'Hide spelling marks', onSelect: () => setSpelling(false) },
  ];
}

/** Goes to the next misspelled word after the caret, through the whole deck and around. */
export async function nextMistake(): Promise<void> {
  const { draft, slideId, objectId, textRange } = useEditor.getState();
  if (!draft) return;
  setSpelling(true);
  const all = draft.sections
    .flatMap((s) => s.slides)
    .flatMap((s) =>
      s.objects
        .filter((o): o is TextObject => o.type === 'text' && !o.locked && !o.warp)
        .map((o) => ({ s, o })),
    );
  if (!(await checkAll(all.map((x) => x.o)))) {
    toast('The dictionary could not be read. Try again when you are connected.', 'warn');
    return;
  }
  const wrong = all.flatMap(({ s, o }) => mistakesOf(o).map((w) => ({ s, o, w })));
  if (!wrong.length) {
    toast('No spelling mistakes in this deck.', 'ok');
    return;
  }
  const slides = draft.sections.flatMap((x) => x.slides.map((s) => s.id));
  const here = slides.indexOf(slideId ?? '');
  const order = (x: (typeof wrong)[number]) => slides.indexOf(x.s.id);
  const z = (x: (typeof wrong)[number]) => x.s.objects.indexOf(x.o);
  const at = wrong.find((x) => x.s.id === slideId && x.o.id === objectId);
  const now = at ? z(at) : -1;
  const next =
    wrong.find(
      (x) =>
        order(x) > here ||
        (order(x) === here && (z(x) > now || (x.o.id === objectId && x.w.start >= textRange.end))),
    ) ?? wrong[0]!;
  if (next.s.id !== slideId) selectSlide(next.s.id);
  showWords(next.o.id, next.w.start, next.w.end);
}
