import { createContext, useContext } from 'react';

/**
 * ed1 EO-2 (`OPTIONS_PANEL_ON`): whether the controls below name what they write. The options panel provides
 * `true`; everywhere else (the 0.15.0 panel, Settings) nothing is tagged, so their markup stays as it was.
 */
export const FieldTagContext = createContext(false);

/**
 * `tag(path)` is `path` inside the options panel and `undefined` elsewhere (React leaves the attribute out):
 * `data-field={tag('style.align')}` names the stored path a control writes, `data-action={tag('align-to-slide')}`
 * a one-shot command that shows no stored value.
 */
export function useFieldTag(): (path: string) => string | undefined {
  return useContext(FieldTagContext) ? tagOn : tagOff;
}
const tagOn = (p: string) => p;
const tagOff = () => undefined;
