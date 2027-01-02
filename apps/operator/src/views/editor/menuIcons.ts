import type { ContextMenuEntry } from '../../components/ContextMenu.tsx';
import type { IconName } from '../../components/Icons.tsx';

/** The pictures of the right-click menus' lines, by what the line does: those of the same lines in Decks' menus. */
const ICONS: readonly [RegExp, IconName][] = [
  [/^Edit (text|data)|^Add text|^Change link/, 'edit'],
  [/^Cut\b/, 'scissors'],
  [/^(Copy|Duplicate)\b/, 'copy'],
  [/^Paste( slide after)?$/, 'paste'],
  [/^Insert$|^New slide/, 'plus'],
  [/^Change shape$|^Crop to shape$/, 'shapes'],
  [/^Replace|^Add an image/, 'image'],
  [/^Align to slide$|^Screen placement$/, 'arrange'],
  [/^Arrange$/, 'layers'],
  [/^Flip$/, 'flipH'],
  [/^Group$/, 'group'],
  [/^(Un)?[Ll]ock\b/, 'lock'],
  [/^Slide background/, 'bgLayer'],
  [/^Hide slide/, 'eyeOff'],
  [/^Show slide/, 'eye'],
  [/^Move .* up$/, 'arrowUp'],
  [/^Move .* down$/, 'arrowDown'],
  [/^Format options$|^Open the .* panel$/, 'sliders'],
  [/^(Delete|Clear)\b/, 'trash'],
];

/** `entries` with a picture on each line that has one and brought none. */
export function withMenuIcons(entries: readonly ContextMenuEntry[]): ContextMenuEntry[] {
  return entries.map((e) => {
    if (!('label' in e) || e.kind === 'label' || e.icon) return e;
    const icon = ICONS.find(([words]) => words.test(e.label))?.[1];
    return icon ? { ...e, icon } : e;
  });
}
