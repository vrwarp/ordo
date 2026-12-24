import { type ContextMenuEntry, fmtShortcut } from '../../components/ContextMenu.tsx';
import {
  clearWords,
  paragraphOf,
  setList,
  setParagraphStyle,
  sizeWords,
  toggleWords,
  wordsAre,
} from './textCommands.ts';

/** Decks' Format menu for words: the selected ones, or all of the selected boxes. */

type Toggle = Parameters<typeof toggleWords>[0];
const toggle = (label: string, t: Toggle, key?: string): ContextMenuEntry => ({
  label,
  checked: wordsAre(t),
  ...(key ? { shortcut: fmtShortcut(key) } : {}),
  onSelect: () => toggleWords(t),
});

const LINES = [1, 1.15, 1.5, 2] as const;

export const FORMATS: readonly { name: string; items: () => ContextMenuEntry[] }[] = [
  {
    name: 'Text',
    items: () => [
      toggle('Bold', 'bold', 'B'),
      toggle('Italic', 'italic', 'I'),
      toggle('Underline', 'underline', 'U'),
      toggle('Strikethrough', 'strike'),
      toggle('Superscript', 'superscript'),
      toggle('Subscript', 'subscript'),
      { kind: 'separator' },
      { label: 'Larger', onSelect: () => sizeWords(1.1) },
      { label: 'Smaller', onSelect: () => sizeWords(1 / 1.1) },
      { kind: 'separator' },
      { label: 'Clear formatting', onSelect: clearWords },
    ],
  },
  {
    name: 'Align',
    items: () => {
      const now = paragraphOf()?.align;
      return (
        [
          ['left', 'Left'],
          ['center', 'Center'],
          ['right', 'Right'],
          ['justify', 'Justified'],
        ] as const
      ).map(([align, label]) => ({
        label,
        checked: now === align,
        onSelect: () => setParagraphStyle({ align }),
      }));
    },
  },
  {
    name: 'Line and paragraph spacing',
    items: () => {
      const now = paragraphOf();
      return [
        ...LINES.map(
          (n): ContextMenuEntry => ({
            label: n === 1 ? 'Single' : n === 2 ? 'Double' : String(n),
            checked: now?.lineSpacing === n,
            onSelect: () => setParagraphStyle({ lineSpacing: n, lineSpacingPx: undefined }),
          }),
        ),
        { kind: 'separator' },
        {
          label: now?.spaceBeforePx ? 'Remove space before paragraph' : 'Add space before paragraph',
          onSelect: () => setParagraphStyle({ spaceBeforePx: now?.spaceBeforePx ? undefined : 20 }),
        },
        {
          label: now?.spaceAfterPx ? 'Remove space after paragraph' : 'Add space after paragraph',
          onSelect: () => setParagraphStyle({ spaceAfterPx: now?.spaceAfterPx ? undefined : 20 }),
        },
      ];
    },
  },
  {
    name: 'Bullets and numbering',
    items: () => {
      const b = paragraphOf()?.bullet;
      return [
        {
          label: 'Bulleted list',
          shortcut: fmtShortcut('8', { shift: true }),
          checked: !!b?.char,
          onSelect: () => setList(b?.char ? 'none' : 'char:•'),
        },
        {
          label: 'Numbered list',
          shortcut: fmtShortcut('7', { shift: true }),
          checked: b?.auto === 'arabicPeriod',
          onSelect: () => setList(b?.auto === 'arabicPeriod' ? 'none' : 'auto:arabicPeriod'),
        },
        {
          label: 'Lettered list',
          checked: b?.auto === 'alphaLcPeriod',
          onSelect: () => setList(b?.auto === 'alphaLcPeriod' ? 'none' : 'auto:alphaLcPeriod'),
        },
        { label: 'No list', disabled: !b, onSelect: () => setList('none') },
      ];
    },
  },
];
