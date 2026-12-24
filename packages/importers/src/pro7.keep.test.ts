/**
 * 0.16.0 SO-3: a ProPresenter import keeps cue names (slide labels), cue and group hot keys and group colours, and
 * (with headers) a playlist header becomes a header item. Off (injected `keep: false`): exactly 0.15.0's result.
 */
import { describe, expect, it } from 'vitest';
import { importPro7 } from './index.ts';
import { pro7Type } from './proto.ts';

const enc = new TextEncoder();
const uuid = (s: string) => ({ string: s });
const rtf = (t: string) =>
  enc.encode(
    `{\\rtf1\\ansi\\ansicpg1252\n{\\fonttbl\\f0\\fnil\\fcharset0 Helvetica;}\n\\pard\\qc\\f0\\fs120 ${t}}`,
  );
function cue(id: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    uuid: uuid(id),
    isEnabled: true,
    ...extra,
    actions: [
      {
        uuid: uuid(`A-${id}`),
        type: 'ACTION_TYPE_PRESENTATION_SLIDE',
        isEnabled: true,
        slide: {
          presentation: {
            baseSlide: {
              size: { width: 1920, height: 1080 },
              uuid: uuid(`S-${id}`),
              elements: [
                {
                  element: {
                    uuid: uuid(`E-${id}`),
                    bounds: { origin: { x: 100, y: 100 }, size: { width: 1720, height: 800 } },
                    opacity: 1,
                    text: { rtfData: rtf(text) },
                  },
                },
              ],
            },
          },
        },
      },
    ],
  };
}
function pres(): Uint8Array {
  const T = pro7Type('rv.data.Presentation');
  const obj = {
    uuid: uuid('P-KEEP'),
    name: 'Keep Song',
    cues: [
      cue('C-1', 'Line one', { name: 'Intro', hotKey: { code: 'KEY_CODE_ANSI_Q' } }),
      cue('C-2', 'Line two', { hotKey: { code: 'KEY_CODE_SPACE' } }),
      cue('C-3', 'Line three', { name: 'Big end', hotKey: { code: 'KEY_CODE_ANSI_3' } }),
    ],
    cueGroups: [
      {
        group: {
          uuid: uuid('G-1'),
          name: 'Verse 1',
          color: { red: 1, green: 0, blue: 0, alpha: 1 },
          hotKey: { code: 'KEY_CODE_ANSI_V' },
        },
        cueIdentifiers: [uuid('C-1'), uuid('C-2')],
      },
      {
        group: { uuid: uuid('G-2'), name: 'Chorus', hotKey: { code: 'KEY_CODE_F1' } },
        cueIdentifiers: [uuid('C-3')],
      },
    ],
  };
  return T.encode(T.fromObject(obj)).finish();
}
function playlist(): Uint8Array {
  const T = pro7Type('rv.data.PlaylistDocument');
  const obj = {
    type: 'TYPE_PRESENTATION',
    rootNode: {
      uuid: uuid('ROOT'),
      type: 'TYPE_ROOT',
      playlists: {
        playlists: [
          {
            uuid: uuid('PL'),
            name: 'Sunday',
            type: 'TYPE_PLAYLIST',
            items: {
              items: [
                { uuid: uuid('I-H'), name: 'Worship', header: { color: { green: 1, alpha: 1 } } },
                {
                  uuid: uuid('I-1'),
                  name: 'Keep Song',
                  presentation: {
                    documentPath: { absoluteString: 'file:///x/Libraries/Default/Keep%20Song.pro' },
                  },
                },
                { uuid: uuid('I-H2'), name: 'Message', header: {} },
              ],
            },
          },
        ],
      },
    },
  };
  return T.encode(T.fromObject(obj)).finish();
}
const files = () =>
  new Map([
    ['Libraries/Default/Keep Song.pro', pres()],
    ['Playlists/PRESENTATIONS', playlist()],
  ]);
const msgs = (r: ReturnType<typeof importPro7>) => r.log.map((l) => l.message);
/** The result without ids (random per import) and without the new fields. */
function shape(r: ReturnType<typeof importPro7>) {
  return JSON.parse(
    JSON.stringify({ p: r.presentations, pl: r.playlists }, (k, v) =>
      k === 'id' || k.endsWith('Id') || k.endsWith('Ids') ? undefined : v,
    ),
  );
}

describe('ProPresenter keep (SO-3)', () => {
  it('off: slide labels counted as skipped, header logged, no new fields', () => {
    const r = importPro7(files(), { keep: false, headers: false });
    const p = r.presentations[0]!;
    expect(p.sections.map((s) => [s.color, s.hotKey])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(p.sections.flatMap((s) => s.slides.map((sl) => [sl.label, sl.hotKey]))).toEqual([
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(msgs(r).join('\n')).toMatch(/skipped slide labels \(2\)/);
    expect(msgs(r)).toContain('playlist "Sunday": header "Worship" before item 1 not imported');
    expect(r.playlists[0]!.items.map((i) => i.kind)).toEqual(['presentation']);
  });
  it('on: labels, hot keys and colours kept; their log lines gone; everything else identical', () => {
    const off = importPro7(files(), { keep: false, headers: false });
    const r = importPro7(files(), { keep: true, headers: false });
    const p = r.presentations[0]!;
    expect(p.sections[0]).toMatchObject({ color: { r: 255, g: 0, b: 0, a: 1 }, hotKey: 'V' });
    expect(p.sections[1]).toMatchObject({ hotKey: 'F1' });
    const slides = p.sections.flatMap((s) => s.slides);
    expect(slides.map((s) => s.label)).toEqual(['Intro', undefined, 'Big end']);
    expect(slides.map((s) => s.hotKey)).toEqual(['Q', undefined, 'Digit3']);
    const m = msgs(r).join('\n');
    expect(m).not.toMatch(/slide labels/);
    expect(m).toMatch(/skipped hot keys \(unsupported key\) \(1\)/);
    // F1 and 3 clash with the operator's default keys: kept, and said once each.
    expect(m).toMatch(/hot key F1 on "Chorus" clashes with the operator key map; it does nothing/);
    expect(m).toMatch(/hot key Digit3 on "Big end" clashes with the operator key map; it does nothing/);
    // The header line stays (headers off).
    expect(msgs(r)).toContain('playlist "Sunday": header "Worship" before item 1 not imported');
    // Stripped of the new fields, the result is 0.15.0's.
    const strip = (x: ReturnType<typeof importPro7>) => {
      for (const pr of x.presentations)
        for (const s of pr.sections) {
          delete s.color;
          delete s.hotKey;
          for (const sl of s.slides) {
            delete sl.label;
            delete sl.hotKey;
          }
        }
      return shape(x);
    };
    expect(strip(r)).toEqual(strip(off));
  });
  it('on with headers: a playlist header becomes a header item, its line gone', () => {
    const r = importPro7(files(), { keep: true, headers: true });
    const items = r.playlists[0]!.items;
    expect(items.map((i) => i.kind)).toEqual(['header', 'presentation', 'header']);
    expect(items[0]).toMatchObject({ kind: 'header', title: 'Worship', color: { r: 0, g: 255, b: 0, a: 1 } });
    expect(items[2]).toMatchObject({ kind: 'header', title: 'Message' });
    expect(msgs(r).join('\n')).not.toMatch(/header .* not imported/);
  });
});
