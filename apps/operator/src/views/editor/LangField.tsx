import { useEffect, useState } from 'react';
import { validLang } from './FormatBar.tsx';

/**
 * The language of the selection or the box (BCP 47: he, ar, en-GB), applied on Enter or when the field is left;
 * an invalid tag goes back to what is stored. Moved out of FormatBar.tsx (ed1 EO-7) so the panel's Advanced group
 * can use it.
 */
export function LangField(props: {
  value: string | undefined;
  onChange: (tag: string) => void;
  label?: string;
  disabled?: boolean;
}) {
  const shown = props.value ?? '';
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const apply = () => {
    const t = text.trim();
    if (t === shown) return;
    if (!t || validLang(t)) props.onChange(t);
    else setText(shown);
  };
  return (
    <label className="field">
      <span>{props.label ?? 'Language (for example he, ar, en-GB)'}</span>
      <input
        value={text}
        maxLength={35}
        disabled={props.disabled}
        placeholder={props.value === undefined ? 'Mixed' : 'As the box'}
        style={{ width: 140 }}
        onChange={(e) => setText(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply();
        }}
      />
    </label>
  );
}
