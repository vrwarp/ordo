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
        ['Tab, Shift+Tab', 'While typing: next or previous text box; in a list, indent or outdent the item'],
        [k('C', { alt: true }), 'Copy formatting'],
        [k('V', { alt: true }), 'Paste formatting'],
        ['F7', 'Next spelling mistake'],
      ],
    },
    {
      name: 'Slides',
      keys: [
        [`${k('M')}, or Enter in the slide list`, 'New slide'],
        ['↑ ↓', 'The slide before or after'],
        [`${k('')}click`, 'Add or remove slide from selection'],
        ['Shift+click', 'Select a range of slides'],
        ['Alt+N', 'Speaker notes'],
        [
          `${k('+', { alt: true })}, ${k('−', { alt: true })}`,
          'Zoom in or out; also Ctrl or ⌘ with the mouse wheel',
        ],
      ],
    },
    {
      name: 'Things on a slide',
      keys: [
        ['Tab, Shift+Tab', 'Select the next or previous object; after the last, go to the buttons'],
        ['Arrows', 'Move a little'],
        ['Shift+arrows', 'Move ten times as far'],
        ['Shift+click', 'Add or remove object from selection'],
        [
          'Shift while dragging',
          'Move straight across or up and down; turn a line by 45°; keep a shape’s sides equal',
        ],
        ['Alt+drag', 'Drag out a copy'],
        [`${k('↑')}, ${k('↓')}`, 'Bring forward or send backward; with Shift, to the front or back'],
        ['Enter, or a letter', 'Type in a text box or a shape'],
        ['Esc', 'Stop typing, then deselect'],
        [k('Y', { alt: true }), 'Edit image alt text'],
      ],
    },
    {
      name: 'Presenting',
      keys: [
        ['F5', 'Present from the start'],
        ['Shift+F5', 'Present from this slide'],
        ['→, Space, or click', 'Next'],
        ['←, Backspace', 'Back'],
        ['Home, End', 'First or last slide'],
      ],
    },
  ];
};
