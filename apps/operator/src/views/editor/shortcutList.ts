import { fmtShortcut } from '../../components/ContextMenu.tsx';

/** The keys of Decks' editor and of a show, as its "Keyboard shortcuts" lists them. */
export const shortcutList = (): { name: string; keys: readonly (readonly [string, string])[] }[] => {
  const k = fmtShortcut;
  return [
    {
      name: 'Most used',
      keys: [
        [k('Z'), 'Undo'],
        [k('Y'), 'Redo'],
        [k('C'), 'Copy'],
        [k('X'), 'Cut'],
        [k('V'), 'Paste'],
        [k('V', { shift: true }), 'Paste without formatting'],
        [k('D'), 'Duplicate'],
        ['Del', 'Delete'],
        [k('F'), 'Find and replace'],
        [k('/'), 'This list'],
      ],
    },
    {
      name: 'Words',
      keys: [
        [k('B'), 'Bold'],
        [k('I'), 'Italic'],
        [k('U'), 'Underline'],
        [k('K'), 'Link'],
        [k('8', { shift: true }), 'Bulleted list'],
        [k('7', { shift: true }), 'Numbered list'],
        ['Tab, Shift+Tab', 'Move a point in or out'],
        [k('C', { alt: true }), 'Copy formatting'],
        [k('V', { alt: true }), 'Paste formatting'],
        ['F7', 'Next spelling mistake'],
      ],
    },
    {
      name: 'Slides',
      keys: [
        [k('M'), 'New slide'],
        ['↑ ↓', 'The slide before or after'],
        [`${k('')}click`, 'Pick another slide too'],
        ['Shift+click', 'Pick all slides up to one'],
        ['Alt+N', 'Speaker notes'],
      ],
    },
    {
      name: 'Things on a slide',
      keys: [
        ['Arrows', 'Move a little'],
        ['Shift+arrows', 'Move ten times as far'],
        ['Shift+click', 'Pick another one too'],
        ['Enter', 'Type in a text box'],
        ['Esc', 'Stop typing, then let go'],
        [k('Y', { alt: true }), 'Describe a picture'],
      ],
    },
    {
      name: 'Presenting',
      keys: [
        ['F5', 'Present from the start'],
        ['Shift+F5', 'Present from this slide'],
        ['→ Space, or a click', 'Next'],
        ['← Backspace', 'Back'],
        ['Home, End', 'First or last slide'],
      ],
    },
  ];
};
