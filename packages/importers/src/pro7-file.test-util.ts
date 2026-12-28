import JSZip from 'jszip';
import { pro7Type } from './proto.ts';

/**
 * Made-up ProPresenter files for the tests of importing again (design/40): songs and decks by their words, playlists in
 * folders. What is given the same `id` twice is the same thing in ProPresenter.
 */
export type Pro7Doc = {
  id: string;
  title: string;
  /** Section labels with a line for each slide; "Verse 1" and the like make it a song. */
  sections: Record<string, string[]>;
  /** By name: the labels in order. The first one is the default. */
  arrangements?: Record<string, string[]>;
};
export type Pro7List = {
  id: string;
  name: string;
  items: (Pro7Doc | { doc: Pro7Doc; arrangement?: string } | { header: string })[];
};
export type Pro7Folder = { id: string; name: string; in: (Pro7List | Pro7Folder)[] };

const uuid = (string: string) => ({ string });
const encode = (type: string, obj: object): Uint8Array => {
  const T = pro7Type(type);
  return T.encode(T.fromObject(obj)).finish();
};
const rtf = (text: string): Uint8Array =>
  new TextEncoder().encode(
    `{\\rtf1\\ansi\\ansicpg1252\\cocoartf2639\n{\\fonttbl\\f0\\fnil\\fcharset0 Helvetica;}\n{\\colortbl;\\red255\\green255\\blue255;}\n\\pard\\qc\\f0\\fs160 \\cf1 ${[
      ...text,
    ]
      .map((c) => (c.charCodeAt(0) < 128 ? c : `\\u${c.charCodeAt(0)}?`))
      .join('')
      .replaceAll('\n', '\\\n')}}`,
  );

const cueId = (d: Pro7Doc, label: string, i: number) => `${d.id}-${label}-${i}`;
const slide = (id: string, text: string) => ({
  uuid: uuid(id),
  isEnabled: true,
  actions: [
    {
      uuid: uuid(`${id}-A`),
      type: 'ACTION_TYPE_PRESENTATION_SLIDE',
      isEnabled: true,
      slide: {
        presentation: {
          baseSlide: {
            uuid: uuid(`${id}-S`),
            size: { width: 1920, height: 1080 },
            elements: [
              {
                element: {
                  uuid: uuid(`${id}-E`),
                  name: 'Text',
                  bounds: { origin: { x: 100, y: 150 }, size: { width: 1720, height: 780 } },
                  opacity: 1,
                  text: { rtfData: rtf(text), verticalAlignment: 'VERTICAL_ALIGNMENT_MIDDLE' },
                },
              },
            ],
          },
        },
      },
    },
  ],
});

export function pro7Document(d: Pro7Doc): Uint8Array {
  const labels = Object.keys(d.sections);
  return encode('rv.data.Presentation', {
    applicationInfo: { platform: 'PLATFORM_MACOS', application: 'APPLICATION_PROPRESENTER' },
    uuid: uuid(d.id),
    name: d.title,
    cues: labels.flatMap((l) => d.sections[l]!.map((t, i) => slide(cueId(d, l, i), t))),
    cueGroups: labels.map((l) => ({
      group: { uuid: uuid(`${d.id}-${l}`), name: l },
      cueIdentifiers: d.sections[l]!.map((_, i) => uuid(cueId(d, l, i))),
    })),
    arrangements: Object.entries(d.arrangements ?? {}).map(([name, order]) => ({
      uuid: uuid(`${d.id}-arr-${name}`),
      name,
      groupIdentifiers: order.map((l) => uuid(`${d.id}-${l}`)),
    })),
  });
}

/** A `.proPlaylist`, as ProPresenter exports it: these playlists and the presentations they use. */
export async function proPlaylist(root: (Pro7List | Pro7Folder)[]): Promise<Uint8Array> {
  const docs = new Map<string, Pro7Doc>();
  const fileOf = (d: Pro7Doc) => `${d.title}.pro`;
  const node = (x: Pro7List | Pro7Folder): object => {
    if ('in' in x)
      return {
        uuid: uuid(x.id),
        name: x.name,
        type: 'TYPE_GROUP',
        playlists: { playlists: x.in.map(node) },
      };
    const items = x.items.map((it, i) => {
      if ('header' in it) return { uuid: uuid(`${x.id}-H-${it.header}`), name: it.header, header: {} };
      const { doc, arrangement } = 'doc' in it ? it : { doc: it, arrangement: undefined };
      docs.set(doc.id, doc);
      const nth = x.items.slice(0, i).filter((o) => ('doc' in o ? o.doc.id : 'id' in o && o.id) === doc.id);
      return {
        uuid: uuid(`${x.id}-I-${doc.id}-${nth.length}`),
        name: doc.title,
        presentation: {
          documentPath: {
            absoluteString: `file:///Users/booth/Documents/ProPresenter/Libraries/Default/${encodeURIComponent(fileOf(doc))}`,
            platform: 'PLATFORM_MACOS',
          },
          ...(arrangement
            ? { arrangement: uuid(`${doc.id}-arr-${arrangement}`), arrangementName: arrangement }
            : {}),
        },
      };
    });
    return { uuid: uuid(x.id), name: x.name, type: 'TYPE_PLAYLIST', items: { items } };
  };
  const rootNode = { type: 'TYPE_ROOT', playlists: { playlists: root.map(node) } };
  const zip = new JSZip().file(
    'data',
    encode('rv.data.PlaylistDocument', { type: 'TYPE_PRESENTATION', rootNode }),
  );
  for (const d of docs.values()) zip.file(fileOf(d), pro7Document(d));
  return zip.generateAsync({ type: 'uint8array' });
}
