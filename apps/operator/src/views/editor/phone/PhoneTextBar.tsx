import type { ReactNode } from 'react';
import { AlignIcon } from '../../../components/AlignIcons.tsx';
import { rgbaCssString } from '../../../components/colorMath.ts';
import { Icon } from '../../../components/Icons.tsx';
import { setList } from '../textCommands.ts';
import type { TextFormat } from '../textFormat.ts';

const NEXT = { left: 'center', center: 'right', right: 'left' } as const;

/** Shared rich-text formatting bar over the mobile keyboard (used in both Decks and Booth). A press preserves the caret. */
export function PhoneTextBar({
  f,
  off,
  list,
  onSheet,
}: {
  f: TextFormat;
  off: boolean;
  list: boolean;
  onSheet: (s: 'colour' | 'tools') => void;
}) {
  const align = f.align === 'center' || f.align === 'right' ? f.align : 'left';
  const press = (label: string, run: () => void, face: ReactNode, on?: boolean | 'mixed', more = '') => (
    <button
      type="button"
      className={`ghost ph-tool${on === true ? ' on' : ''}${more}`}
      aria-label={label}
      {...(on === undefined ? {} : { 'aria-pressed': on })}
      disabled={off}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {face}
    </button>
  );
  return (
    <div className="ph-bar" role="toolbar" aria-label="Text tools">
      {press('Bold', f.toggleBold, <b>B</b>, f.bold)}
      {/* Eight do not fit under 360 px: there this one is with the other letters (PhoneTextTools.tsx). */}
      {press('Italic', f.toggleItalic, <i>I</i>, f.italic, ' ph-wide')}
      {press('Smaller', () => f.stepSize(-1), <span className="ph-a small">A</span>)}
      {press('Larger', () => f.stepSize(1), <span className="ph-a">A</span>)}
      {press(
        'Text color',
        () => onSheet('colour'),
        <span className="ph-colour" style={{ background: rgbaCssString(f.color) }} />,
      )}
      {press(`Alignment: ${align}`, () => f.setAlign(NEXT[align]), <AlignIcon align={align} />)}
      {press('Bullets', () => setList(list ? 'none' : 'char:•'), <Icon name="list" size={20} />, list)}
      {press('More text tools', () => onSheet('tools'), <Icon name="moreHorizontal" size={20} />)}
    </div>
  );
}
