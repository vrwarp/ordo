/**
 * What the operator shows about font matches, in every state: the rows of the import cards and the PowerPoint report,
 * the Fonts page's sections and specimen, the font picker's tag and the slide's PowerPoint card. Static markup; the
 * presses are `pressOf` (fontMatches.test.ts) and e2e/pro7-import.spec.ts.
 */
import type { Font, Slide } from '@ordo/domain';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FontPicker, FontTag } from '../src/components/FontPicker.tsx';
import { ImportSummary } from '../src/decks/ImportHost.tsx';
import { useHubCapsStore } from '../src/lib/hubCaps.ts';
import { type MatchEntries, matchedFamilies } from '../src/lib/fontMatches.ts';
import { fontFamilies } from '../src/services/fonts.ts';
import { PptxSlideCardView } from '../src/views/editor/PptxSlideCard.tsx';
import { useMayMatch } from '../src/services/fontMatches.ts';
import { useSession } from '../src/state/session.ts';
import { FontsLink, keepsFonts } from '../src/views/library/FontsLink.tsx';
import { MissingFontRowsView } from '../src/views/library/FontMatchRows.tsx';
import {
  MatchedFontsSection,
  MatchSpecimen,
  MissingFontsSection,
} from '../src/views/library/FontMatchSections.tsx';

const noop = () => undefined;
const html = <P extends object>(c: FunctionComponent<P>, props: P) =>
  renderToStaticMarkup(createElement(c, props));
const text = (h: string) =>
  h
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');
const buttons = (h: string) =>
  [...h.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map((m) => ({
    text: text(m[2]!).trim(),
    name: /aria-label="([^"]*)"/.exec(m[1]!)?.[1]?.replace(/&#x27;/g, "'"),
    off: m[1]!.includes('aria-disabled="true"'),
  }));

let n = 0;
const font = (family: string, o: Partial<Font> = {}): Font =>
  ({
    id: `f${++n}`,
    family,
    weight: 400,
    style: 'normal',
    source: 'upload',
    file: { hash: `h${n}`, bytes: 1, mime: 'font/woff2', path: '' },
    ...o,
  }) as Font;
const standIn = (family: string, weight: number, by: string, faceWeight: number) =>
  font(family, { weight, source: 'google', standIn: { family: by, weight: faceWeight } });
const AVENIR = [standIn('Avenir', 400, 'Geom', 300), standIn('Avenir', 900, 'Nunito Sans', 800)];
/** Matches whose files come with ordo: one close to the missing font, and two that are the font itself. */
const GOTHIC = [400, 700].map((w) => standIn('Century Gothic', w, 'TeX Gyre Adventor', w));
const ADVENTOR = [400, 700].map((w) => standIn('TeX Gyre Adventor', w, 'TeX Gyre Adventor', w));
const BEBAS = [400, 700].map((w) => standIn('Bebas Neue Book', w, 'Bebas Neue Book', 400));
const LIVE = 'A service is running. Fonts can be changed after it ends.';
const SCOPE = 'Applies to every presentation that uses these fonts, on every screen.';

describe('the rows of an import', () => {
  const rows = (o: Partial<Parameters<typeof MissingFontRowsView>[0]> = {}) =>
    html(MissingFontRowsView, {
      families: ['Avenir'],
      fonts: [],
      may: true,
      live: false,
      entries: {},
      batch: [],
      onUse: noop,
      onUndo: noop,
      ...o,
    });
  const entry = (e: Partial<MatchEntries[string]>): MatchEntries => ({
    avenir: { id: 1, phase: 'adding', ...e },
  });

  it('offers the match beside the upload, and says how far it reaches', () => {
    const h = rows();
    expect(text(h)).toContain(
      'Upload Avenir for exact line breaks, or use a close match from Google Fonts. Use Geom',
    );
    expect(text(h)).toContain(SCOPE);
    expect(buttons(h)).toEqual([{ text: 'Use Geom', name: 'Use Geom for Avenir', off: false }]);
    expect(h).toContain('href="#/library/fonts"');
  });
  it('is only text for a family without a match, and without full access or a hub that has matches', () => {
    for (const h of [rows({ families: ['Tahoma'] }), rows({ may: false, families: ['Avenir', 'Futura'] })]) {
      expect(buttons(h)).toEqual([]);
      expect(text(h)).not.toContain('close match');
      expect(text(h)).not.toContain(SCOPE);
      expect(text(h)).toMatch(/Upload (Tahoma|Avenir) for exact line breaks\. /);
    }
  });
  it('to a person without Booth says what is used and whom to ask: no Use, no Undo, no upload', () => {
    // As `useMayMatch` and `useKeepsFonts` answer for them.
    const none = { may: false, adds: false };
    for (const h of [
      rows({ ...none, families: ['Avenir', 'Tahoma'] }),
      rows({ ...none, fonts: AVENIR }),
      rows({ ...none, families: ['Helvetica Neue'], fonts: [font('Inter')] }),
    ]) {
      expect(buttons(h)).toEqual([]);
      // The link under the rows asks the session itself (the next test).
      expect(text(h)).not.toMatch(/Upload (?!fonts)/);
      expect(text(h)).not.toContain(SCOPE);
    }
    expect(text(rows({ ...none, fonts: AVENIR }))).toContain('Avenir is drawn with Geom now.');
    expect(text(rows({ ...none, families: ['Tahoma'] }))).toContain(
      'Tahoma is not on the hub. A close font is used.',
    );
  });
  it('a person without Booth may not add a match, whose slides change on every screen', () => {
    const may = (me?: object) => {
      Object.assign(useSession.getInitialState(), { me });
      Object.assign(useHubCapsStore.getInitialState(), { caps: { fontMatches: true } });
      const h = html(() => createElement('b', null, String(useMayMatch())), {});
      Object.assign(useSession.getInitialState(), { me: undefined });
      Object.assign(useHubCapsStore.getInitialState(), { caps: undefined });
      return h;
    };
    const person = (booth: string) => ({ role: null, person: { id: 'm', decks: true, booth } });
    expect(may(person('none'))).toBe('<b>false</b>');
    for (const me of [person('prepare'), { role: 'edit', accounts: {} }, { role: 'edit' }])
      expect(may(me)).toBe('<b>true</b>');
  });
  it('the summary of an import into Decks says who adds the fonts', () => {
    const report = { done: [], failed: [], fonts: [{ family: 'Avenir', decks: 2 }] };
    const said = (me?: object) => {
      Object.assign(useSession.getInitialState(), { me });
      const h = text(html(ImportSummary, { total: 2, report }));
      Object.assign(useSession.getInitialState(), { me: undefined });
      return h;
    };
    expect(said({ role: null, person: { id: 'm', decks: true, booth: 'none' } })).toContain(
      'A close one is used until someone with Booth adds them.',
    );
    expect(said()).toContain("A close one is used until someone adds them in ordo's Fonts page.");
  });
  it('the Fonts page is linked only for whoever may change fonts', () => {
    const link = (me?: object) => {
      Object.assign(useSession.getInitialState(), { me });
      const h = html(FontsLink as FunctionComponent<object>, { children: 'Upload fonts', many: true });
      Object.assign(useSession.getInitialState(), { me: undefined });
      return h;
    };
    const person = (booth: string) => ({ role: null, person: { id: 'm', decks: true, booth } });
    expect(link(person('none'))).toBe('<span class="muted small">Ask someone with Booth to add them.</span>');
    // A person with Booth, a PIN and a hub without accounts: as before.
    for (const me of [person('prepare'), { role: 'edit', accounts: {} }, { role: 'edit' }, undefined])
      expect(link(me)).toMatch(/^<a class="btn small" href="#\/library\/fonts"[^>]*>Upload fonts<\/a>$/);
    expect(keepsFonts(person('none') as never)).toBe(false);
  });
  it('says it is being added, with a bar once it takes a while', () => {
    const h = rows({ entries: entry({}) });
    expect(buttons(h)).toEqual([{ text: 'Cancel', name: 'Cancel adding Geom for Avenir', off: false }]);
    expect(text(h)).toContain('Avenir: Adding Geom…');
    expect(h).not.toContain('role="progressbar"');
    expect(rows({ entries: entry({ progress: 0.4 }) })).toMatch(
      /role="progressbar" aria-label="Adding Geom"[^>]*aria-valuenow="40"/,
    );
  });
  it('says that a match waits for the end of the service, and that it is being cancelled', () => {
    const waiting = rows({ live: true, entries: entry({ queued: true, progress: 0.95 }) });
    expect(text(waiting)).toContain('Geom is added after the service ends.');
    expect(text(waiting)).toContain(LIVE);
    expect(waiting).not.toContain('role="progressbar"');
    // The hub withdraws nothing during a service.
    expect(buttons(waiting)[0]).toMatchObject({ text: 'Cancel', off: true });
    const cancelling = rows({ entries: entry({ phase: 'cancelling' }) });
    expect(text(cancelling)).toContain('Cancelling Geom…');
    expect(buttons(cancelling)).toEqual([
      { text: 'Cancelling…', name: 'Cancelling Geom for Avenir', off: true },
    ]);
    const kept = rows({ entries: entry({ error: 'no answer' }) });
    expect(text(kept)).toContain('Could not cancel Geom for Avenir: no answer');
    expect(buttons(kept)[0]).toMatchObject({ text: 'Cancel', off: false });
  });
  it('claims no other line breaks for Georgia, whose match has its widths', () => {
    const GEORGIA = [standIn('Georgia', 400, 'Gelasio', 400), standIn('Georgia', 700, 'Gelasio', 700)];
    expect(text(rows({ families: ['Georgia'] }))).toContain(
      'Upload Georgia for the exact letters, or use a close match from Google Fonts.',
    );
    const own = { heading: 'Missing (lines can break elsewhere):', headingSame: 'Missing:' };
    const h = text(rows({ families: ['Georgia'], fonts: GEORGIA, ...own }));
    expect(h).toContain('Georgia is drawn with Gelasio now. Upload Georgia for the exact letters.');
    expect(h).not.toMatch(/line/);
    expect(text(rows({ families: ['Georgia', 'Avenir'], fonts: [...GEORGIA, ...AVENIR], ...own }))).toContain(
      'lines can break elsewhere',
    );
  });
  it('offers a close match that comes with ordo, without a word of Google Fonts', () => {
    const h = rows({ families: ['Century Gothic', 'Yu Gothic UI'] });
    expect(text(h)).toContain(
      'Upload Century Gothic for exact line breaks, or use a close match that comes with ordo. Use TeX Gyre Adventor',
    );
    expect(text(h)).not.toContain('Google');
    expect(buttons(h).map((b) => b.name ?? b.text)).toEqual([
      'Use TeX Gyre Adventor for Century Gothic',
      'Use Selawik for Yu Gothic UI',
      'Use all 2 matches',
    ]);
    const used = rows({ families: ['Century Gothic'], fonts: GOTHIC });
    expect(text(used)).toContain(
      'Century Gothic is drawn with TeX Gyre Adventor now. Upload Century Gothic for exact line breaks.',
    );
    expect(buttons(used)[0]!.name).toBe('Undo: stop using TeX Gyre Adventor for Century Gothic');
  });
  it('says of the font itself that it comes with ordo, never that it is close', () => {
    const own = (o: Parameters<typeof rows>[0] = {}) => rows({ families: ['TeX Gyre Adventor'], ...o });
    const at = (e: Partial<MatchEntries[string]>): MatchEntries => ({
      'tex gyre adventor': { id: 1, phase: 'adding', ...e },
    });
    const heading = { heading: 'Missing (lines can break elsewhere):', headingSame: 'Missing:' };
    const states = [
      own(),
      own({ entries: at({}) }),
      own({ entries: at({ queued: true }), live: true }),
      own({ entries: at({ phase: 'failed', error: 'no file.' }) }),
      own({ fonts: ADVENTOR, ...heading }),
      own({ fonts: ADVENTOR, entries: at({ phase: 'undo-failed', error: 'no answer' }) }),
    ];
    for (const h of states)
      expect(text(h)).not.toMatch(/Google|close match|line break|lines|for TeX|its match/);
    expect(text(states[0]!)).toContain('TeX Gyre Adventor comes with ordo. Use it');
    expect(buttons(states[0]!)).toEqual([{ text: 'Use it', name: 'Use it: TeX Gyre Adventor', off: false }]);
    expect(states[1]!).toContain('<span role="status">Adding TeX Gyre Adventor…</span>');
    expect(buttons(states[1]!)[0]!.name).toBe('Cancel adding TeX Gyre Adventor');
    expect(text(states[2]!)).toContain('TeX Gyre Adventor is added after the service ends.');
    expect(text(states[3]!)).toContain('Could not add TeX Gyre Adventor: no file.');
    expect(text(states[4]!)).toContain(
      'Missing: TeX Gyre Adventor is drawn with the copy that comes with ordo. Undo',
    );
    expect(buttons(states[4]!)[0]).toMatchObject({
      text: 'Undo',
      name: "Undo: stop using ordo's copy of TeX Gyre Adventor",
    });
    expect(text(states[5]!)).toContain("Could not stop using ordo's copy of TeX Gyre Adventor: no answer");
  });
  it('says why it failed, with the button back', () => {
    const h = rows({ entries: entry({ phase: 'failed', error: 'The hub could not reach Google Fonts.' }) });
    expect(h).toContain('role="alert"');
    expect(text(h)).toContain('Could not add Geom for Avenir: The hub could not reach Google Fonts.');
    expect(buttons(h)).toEqual([{ text: 'Use Geom', name: 'Use Geom for Avenir', off: false }]);
  });
  it('says what draws it now, with Undo', () => {
    const h = rows({ fonts: AVENIR });
    expect(text(h)).toContain('Avenir is drawn with Geom now. Upload Avenir for exact line breaks.');
    expect(buttons(h)).toEqual([{ text: 'Undo', name: 'Undo: stop using Geom for Avenir', off: false }]);
    expect(text(h)).not.toContain(SCOPE);
    expect(buttons(rows({ fonts: AVENIR, may: false }))).toEqual([]);
    expect(buttons(rows({ fonts: AVENIR, entries: entry({ phase: 'undoing' }) }))).toEqual([
      { text: 'Undoing…', name: 'Undoing Geom for Avenir', off: true },
    ]);
    const failed = rows({ fonts: AVENIR, entries: entry({ phase: 'undo-failed', error: LIVE }) });
    expect(text(failed)).toContain(`Could not stop using Geom for Avenir: ${LIVE}`);
  });
  it('says the real font is here, without Undo', () => {
    const h = rows({ fonts: [...AVENIR, font('Avenir')] });
    expect(text(h)).toContain('Avenir is on the hub now.');
    expect(buttons(h)).toEqual([]);
  });
  it('says what already draws Helvetica Neue best', () => {
    const h = rows({ families: ['Helvetica Neue'], fonts: [font('Liberation Sans')] });
    expect(text(h)).toContain(
      'Helvetica Neue is drawn with Liberation Sans, the closest free font. Upload Helvetica Neue for exact line breaks.',
    );
    expect(buttons(h)).toEqual([]);
  });
  it('waits for the end of a service, and says so', () => {
    const h = rows({ live: true, families: ['Avenir', 'Futura'] });
    expect(buttons(h).map((b) => b.off)).toEqual([true, true, true]);
    const id = /aria-describedby="([^"]+)"/.exec(h)![1]!;
    expect(h).toContain(`id="${id}">${LIVE}</span>`);
    expect(text(rows({ live: true, fonts: AVENIR }))).toContain(LIVE);
    // Nothing to press, nothing to explain.
    expect(text(rows({ live: true, families: ['Tahoma'] }))).not.toContain(LIVE);
    expect(text(rows({ live: true, fonts: AVENIR, may: false }))).not.toContain(LIVE);
  });
  it('uses all of them at once from two up', () => {
    expect(text(rows())).not.toContain('Use all');
    const h = rows({ families: ['Avenir', 'Tahoma', 'Futura'] });
    expect(buttons(h).map((b) => b.text)).toEqual(['Use Geom', 'Use Jost', 'Use all 2 matches']);
    const adding = rows({
      families: ['Avenir', 'Futura'],
      entries: entry({}),
      fonts: [standIn('Futura', 500, 'Jost', 500)],
      batch: ['avenir', 'futura'],
    });
    expect(buttons(adding).at(-1)).toEqual({ text: 'Adding matches: 1 of 2', name: undefined, off: true });
  });
  it('offers no match beside a download of the family itself', () => {
    const h = rows({
      families: ['Avenir', 'Futura'],
      own: (f) => (f === 'Avenir' ? createElement('i', null, 'Download Avenir') : undefined),
    });
    expect(text(h)).toContain('Download Avenir');
    expect(buttons(h).map((b) => b.text)).toEqual(['Use Jost']);
  });
  it('keeps the report’s heading and its plain names', () => {
    const h = rows({
      families: ['Avenir', 'Tahoma'],
      heading: 'Fonts this hub does not have:',
      plain: (f) => f,
    });
    expect(text(h)).toContain('Fonts this hub does not have:');
    expect(h).toContain('<span role="status">Tahoma</span>');
    expect(buttons(h)).toHaveLength(1);
  });
  it('renders a family’s name as text', () => {
    expect(rows({ families: ['<b>x</b>'] })).not.toContain('<b>');
  });
});

describe('the Fonts page', () => {
  const matched = (o: Partial<Parameters<typeof MatchedFontsSection>[0]> = {}) => {
    const fonts = o.fonts ?? AVENIR;
    return html(MatchedFontsSection, {
      items: matchedFamilies(fonts),
      fonts,
      may: true,
      live: false,
      entries: {},
      onSelect: noop,
      onRemove: noop,
      ...o,
    });
  };
  const missing = (o: Partial<Parameters<typeof MissingFontsSection>[0]> = {}) =>
    html(MissingFontsSection, {
      items: [
        { family: 'Avenir', presentations: 12 },
        { family: 'Tahoma', presentations: 1 },
      ],
      fonts: [],
      may: true,
      live: false,
      entries: {},
      batch: [],
      google: { tahoma: null },
      onUse: noop,
      onUndo: noop,
      ...o,
    });

  it('lists a matched family with every font that draws it, and one Remove', () => {
    const h = matched();
    expect(text(h)).toContain('Matched fonts (1)');
    expect(text(h)).toContain('Drawn with Geom and Nunito Sans');
    expect(buttons(h).at(-1)).toEqual({ text: 'Remove', name: 'Remove the match for Avenir', off: false });
    expect(buttons(matched({ entries: { avenir: { id: 1, phase: 'undoing' } } })).at(-1)).toMatchObject({
      text: 'Removing…',
      off: true,
    });
    expect(
      text(matched({ entries: { avenir: { id: 1, phase: 'undo-failed', error: 'no answer' } } })),
    ).toContain('Could not stop using Geom for Avenir: no answer');
  });
  it('names what comes with ordo: a close match by its name, the font itself as ordo’s copy', () => {
    const h = matched({ fonts: [...GOTHIC, ...ADVENTOR] });
    expect(text(h)).toContain('Century Gothic Drawn with TeX Gyre Adventor');
    expect(text(h)).toContain('TeX Gyre Adventor Drawn with the copy that comes with ordo');
    expect(buttons(h).flatMap((b) => b.name ?? [])).toEqual([
      'Remove the match for Century Gothic',
      "Remove ordo's copy of TeX Gyre Adventor",
    ]);
    const m = missing({
      items: ['Century Gothic', 'Bebas Neue Book'].map((family) => ({ family, presentations: 1 })),
    });
    expect(text(m)).toContain('Named by 1 presentation. It comes with ordo.');
    expect(text(m).match(/It comes with ordo/g)).toHaveLength(1);
    expect(buttons(m).map((b) => b.name ?? b.text)).toEqual([
      'Use all 2 matches',
      'Use TeX Gyre Adventor for Century Gothic',
      'Use it: Bebas Neue Book',
    ]);
  });
  it('explains a Remove that waits for the service, and has none without access', () => {
    const live = matched({ live: true });
    expect(text(live)).toContain(LIVE);
    expect(buttons(live).at(-1)!.off).toBe(true);
    const view = matched({ may: false, live: true });
    expect(buttons(view)).toHaveLength(1);
    expect(text(view)).not.toContain(LIVE);
  });
  it('lists the missing fonts with how often they are named', () => {
    const h = missing();
    expect(text(h)).toContain('Missing fonts (2)');
    expect(text(h)).toContain('Named by 12 presentations');
    expect(text(h)).toContain('Named by 1 presentation. No close match: upload it.');
    expect(text(h)).toContain(SCOPE);
    expect(buttons(h)).toEqual([{ text: 'Use Geom', name: 'Use Geom for Avenir', off: false }]);
    const two = missing({
      items: [
        { family: 'Avenir', presentations: 2 },
        { family: 'Futura', presentations: 1 },
      ],
    });
    expect(buttons(two)[0]).toMatchObject({ text: 'Use all 2 matches', off: false });
    expect(buttons(missing({ live: true }))[0]!.off).toBe(true);
    expect(text(missing({ live: true }))).toContain(LIVE);
  });
  it('offers the download of a family Google Fonts has, and never says that only an upload helps', () => {
    const items = [
      { family: 'bebas neue', presentations: 1 },
      { family: 'Tahoma', presentations: 1 },
    ];
    const h = missing({ items, google: { 'bebas neue': 'Bebas Neue', tahoma: null } });
    expect(buttons(h)).toEqual([
      { text: 'Download', name: 'Download bebas neue from Google Fonts', off: false },
    ]);
    expect(text(h)).toContain('Named by 1 presentation. Google Fonts has it.');
    expect(text(h).match(/No close match: upload it\./g)).toHaveLength(1);
    // Not known yet, or no answer: no judgement.
    expect(text(missing({ items, google: {} }))).not.toContain('upload it');
  });
  it('counts a Use all from its batch, though each finished family leaves the list', () => {
    const h = missing({
      items: [{ family: 'Futura', presentations: 1 }],
      fonts: [...AVENIR, standIn('Georgia', 400, 'Gelasio', 400)],
      entries: { futura: { id: 1, phase: 'adding' } },
      batch: ['avenir', 'futura', 'georgia'],
    });
    expect(buttons(h)[0]).toMatchObject({ text: 'Adding matches: 2 of 3', off: true });
  });
  it('shows a match on its way, also one that waits for the service', () => {
    const at = (o: object) => missing({ entries: { avenir: { id: 1, phase: 'adding', ...o } } });
    expect(text(at({}))).toContain('Named by 12 presentations. Adding Geom…');
    expect(buttons(at({}))[0]).toMatchObject({ text: 'Cancel', off: false });
    expect(
      text(missing({ live: true, entries: { avenir: { id: 1, phase: 'adding', queued: true } } })),
    ).toContain('Geom is added after the service ends.');
  });
  it('shows a failure and Helvetica Neue’s closest font', () => {
    expect(
      text(missing({ entries: { avenir: { id: 1, phase: 'failed', error: 'no internet' } } })),
    ).toContain('Could not add Geom for Avenir: no internet');
    expect(
      text(
        missing({
          items: [{ family: 'Helvetica Neue', presentations: 1 }],
          fonts: [font('Liberation Sans')],
        }),
      ),
    ).toContain('Drawn with Liberation Sans, the closest free font.');
  });
  it('makes no judgement where the hub has no matches', () => {
    const h = missing({ may: false });
    expect(buttons(h)).toEqual([]);
    expect(text(h)).not.toContain('close match');
    expect(text(h)).not.toContain(SCOPE);
  });
  it('hides an empty section', () => {
    expect(matched({ fonts: [] })).toBe('');
    expect(missing({ items: [] })).toBe('');
  });
  it('shows each matched weight once, with the face it is', () => {
    const korean = [400, 700].flatMap((w) =>
      Array.from({ length: 93 }, () => standIn('Apple SD Gothic Neo', w, 'Asta Sans', w)),
    );
    const h = html(MatchSpecimen, {
      match: matchedFamilies(korean)[0]!,
      text: 'Amazing grace\nsecond',
      onText: noop,
      onUpload: noop,
    });
    expect(h.match(/Weight 400, drawn with Asta Sans 400/g)).toHaveLength(1);
    expect(h.match(/Weight \d+/g)).toHaveLength(2);
    expect(buttons(h).map((b) => b.text)).toEqual(['Upload Apple SD Gothic Neo']);
    expect(text(h)).toContain('a line can break elsewhere');
    const georgia = html(MatchSpecimen, {
      match: matchedFamilies([standIn('Georgia', 400, 'Gelasio', 400)])[0]!,
      text: 'x',
      onText: noop,
      onUpload: noop,
    });
    expect(text(georgia)).toContain('Gelasio has the same line breaks as Georgia, but other letters.');
    expect(text(georgia)).not.toContain('break elsewhere');
  });
  it('shows the font itself without calling it close, and says which face draws a weight it lacks', () => {
    const h = html(MatchSpecimen, {
      match: matchedFamilies(BEBAS)[0]!,
      text: 'x',
      onText: noop,
      onUpload: noop,
    });
    expect(text(h)).toContain('Weights from ordo');
    expect(h).toContain('>Weight 400</span>');
    expect(h).toContain('>Weight 700, drawn with weight 400</span>');
    expect(text(h)).toContain(
      'This is Bebas Neue Book itself, from the copy that comes with ordo. A copy you upload is used everywhere instead.',
    );
    expect(text(h)).not.toMatch(/close|elsewhere|other letters/);
  });
});

describe('the font picker', () => {
  const tag = (o: Partial<Parameters<typeof FontTag>[0]> = {}) =>
    html(FontTag, { family: 'Avenir', fonts: [], ...o });

  it('says what a matched family is drawn with, without a warning', () => {
    const h = tag({ fonts: AVENIR });
    expect(h).toContain('class="tag"');
    expect(h).toContain('title="Avenir is not on the hub: screens draw it with Geom and Nunito Sans"');
    expect(text(h).trim()).toBe('Drawn with Geom');
    const small = tag({ fonts: AVENIR, compact: true });
    expect(small).not.toContain('amber');
    expect(small).toContain(
      'aria-label="Avenir is not on the hub: screens draw it with Geom and Nunito Sans"',
    );
  });
  it('says that the font itself is from ordo', () => {
    const own = { family: 'TeX Gyre Adventor', fonts: ADVENTOR };
    expect(tag(own)).toBe(
      '<span class="tag" title="TeX Gyre Adventor is drawn with the copy that comes with ordo">From ordo</span>',
    );
    expect(text(tag({ ...own, compact: true })).trim()).toBe('ordo');
    expect(text(tag({ family: 'Century Gothic', fonts: GOTHIC })).trim()).toBe(
      'Drawn with TeX Gyre Adventor',
    );
  });
  it('keeps today’s warning without a match, and nothing for a font of the hub', () => {
    expect(tag()).toBe(
      '<span class="tag amber" title="Not installed: screens will use a system fallback font">System font</span>',
    );
    expect(text(tag({ compact: true })).trim()).toBe('!');
    expect(tag({ fonts: [font('Avenir')] })).toBe('');
    expect(tag({ fonts: [...AVENIR, font('Avenir', { scope: 'p' })], deck: 'p' })).toBe('');
    expect(tag({ fonts: [...AVENIR, font('Avenir', { scope: 'p' })], deck: 'q' })).toContain('Drawn with');
    expect(tag({ family: '' })).toBe('');
  });
  it('leaves its tag to the line below where its select has a narrow place', () => {
    const picker = (noTag?: boolean) =>
      html(FontPicker, { value: 'Not On Hub', onChange: noop, ...(noTag ? { noTag } : {}) });
    expect(picker()).toContain('System font');
    expect(picker(true)).not.toContain('System font');
    expect(picker(true)).toContain('Not On Hub');
  });
  it('never offers a matched family as a font to pick', () => {
    expect(fontFamilies([...AVENIR, font('Lato')])).toContain('Lato');
    expect(fontFamilies([...AVENIR, font('Lato')])).not.toContain('Avenir');
  });
});

describe('the slide’s PowerPoint card', () => {
  const card = (missingFonts: string[], names: Record<string, string[]>) =>
    text(
      html(PptxSlideCardView, {
        slide: {
          id: 's',
          objects: [],
          pptx: { fileId: 'f', index: 0, class: 'native', version: 1 },
        } as unknown as Slide,
        readOnly: false,
        on: false,
        missingFonts,
        matched: (f) => names[f] ?? [],
        onToggle: noop,
        onShowObjects: noop,
      }),
    );

  it('tells a matched font from one that is only missing', () => {
    const t = card(['Avenir', 'Tahoma'], { Avenir: ['Geom'] });
    expect(t).toContain('A font this hub does not have: Tahoma. The text is drawn in another font');
    expect(t).toContain(
      'Avenir is drawn with Geom, a close match, so a line can break elsewhere than in PowerPoint.',
    );
    expect(card(['Avenir'], { Avenir: ['Geom'] })).not.toContain('does not have');
  });
  it('has nothing to say about the font itself from ordo', () => {
    const t = card(['TeX Gyre Adventor'], { 'TeX Gyre Adventor': ['TeX Gyre Adventor'] });
    expect(t).not.toContain('Adventor');
    expect(card(['Century Gothic'], { 'Century Gothic': ['TeX Gyre Adventor'] })).toContain(
      'Century Gothic is drawn with TeX Gyre Adventor, a close match',
    );
  });
  it('has nothing to say about a match with the font’s own widths', () => {
    expect(card(['Georgia'], { Georgia: ['Gelasio'] })).not.toContain('Georgia');
  });
});
