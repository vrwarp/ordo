import { createContext, createElement, Fragment, type ReactNode, useContext } from 'react';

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

/**
 * One home for several controls that write one path (a − / + pair, quick buttons with the full list below them):
 * inside the options panel a `display: contents` span tagged `data-field={field}` around them (the layout is the
 * parent's, as before); elsewhere (`field` undefined) the children alone, so the 0.15.0 markup is unchanged.
 */
export function FieldHome(props: { field: string | undefined; children: ReactNode }) {
  return props.field === undefined
    ? createElement(Fragment, null, props.children)
    : createElement('span', { 'data-field': props.field, style: { display: 'contents' } }, props.children);
}
