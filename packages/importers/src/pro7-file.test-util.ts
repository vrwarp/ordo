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
  /** Its first slide fires this macro. */
  macro?: string;
  /** This slide (from 1) starts a timer of so many seconds. */
  timer?: { slide: number; seconds: number };
  /** By slide (from 1): the picture it starts as the background, the colour of its page, whether it clears the background. */
  pages?: Record<number, { background?: string; color?: object; clears?: true }>;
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
const macroId = (name: string) => uuid(`MACRO-${name}`);
type Page = NonNullable<Pro7Doc['pages']>[number];
const slide = (id: string, text: string, macro?: string, seconds?: number, page: Page = {}) => ({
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
            ...(page.color ? { drawsBackgroundColor: true, backgroundColor: page.color } : {}),
            elements: !text
              ? []
              : [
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
    ...(page.background
      ? [
          {
            type: 'ACTION_TYPE_MEDIA',
            isEnabled: true,
            media: {
              layerType: 'LAYER_TYPE_BACKGROUND',
              element: {
                url: {
                  absoluteString: `file:///Users/booth/Documents/ProPresenter/Media/${encodeURIComponent(page.background)}`,
                  platform: 'PLATFORM_MACOS',
                },
                image: {},
              },
              audio: {},
            },
          },
        ]
      : []),
    ...(page.clears
      ? [
          {
            type: 'ACTION_TYPE_CLEAR',
            isEnabled: true,
            clear: { targetLayer: 'CLEAR_TARGET_LAYER_BACKGROUND' },
          },
        ]
      : []),
    ...(macro
      ? [
          {
            type: 'ACTION_TYPE_MACRO',
            isEnabled: true,
            macro: { identification: { parameterUuid: macroId(macro), parameterName: macro } },
          },
        ]
      : []),
    ...(seconds
      ? [
          {
            type: 'ACTION_TYPE_TIMER',
            isEnabled: true,
            timer: {
              actionType: 'ACTION_RESET_AND_START',
              timerIdentification: { parameterName: `${seconds / 60} min` },
              timerConfiguration: { countdown: { duration: seconds }, allowsOverrun: true },
            },
          },
        ]
      : []),
  ],
});

export function pro7Document(d: Pro7Doc): Uint8Array {
  const labels = Object.keys(d.sections);
  return encode('rv.data.Presentation', {
    applicationInfo: { platform: 'PLATFORM_MACOS', application: 'APPLICATION_PROPRESENTER' },
    uuid: uuid(d.id),
    name: d.title,
    cues: labels
      .flatMap((l) => d.sections[l]!.map((text, i) => ({ id: cueId(d, l, i), text })))
      .map(({ id, text }, n) =>
        slide(
          id,
          text,
          n === 0 ? d.macro : undefined,
          d.timer?.slide === n + 1 ? d.timer.seconds : undefined,
          d.pages?.[n + 1],
        ),
      ),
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

/**
 * A `.proPlaylist`, as ProPresenter exports it: these playlists, the presentations they use and the media `files` of its
 * Media folder, by name.
 */
export async function proPlaylist(
  root: (Pro7List | Pro7Folder)[],
  files: Record<string, Uint8Array> = {},
): Promise<Uint8Array> {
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
  for (const [name, bytes] of Object.entries(files))
    zip.file(`Users/booth/Documents/ProPresenter/Media/${name}`, bytes);
  return zip.generateAsync({ type: 'uint8array' });
}

export type Pro7Settings = {
  /** What each macro does: `plays` a music playlist by name, `counts` down to a time of day in seconds. */
  macros: Record<
    string,
    {
      plays?: string;
      counts?: number;
      stopsMusic?: true;
      clearsBackground?: true;
      /** The note it sends to the lights. */
      note?: number;
      /** How long its stage timer counts, in minutes. */
      minutes?: number;
    }
  >;
  /** The files of each music playlist, in order. */
  music: Record<string, string[]>;
  /** The sound files that are in the .zip. */
  files?: Record<string, Uint8Array>;
};

/** A .zip of ProPresenter's Configuration with the audio bin and some of its files. */
export async function pro7Settings(s: Pro7Settings): Promise<Uint8Array> {
  const on = (type: string, o: object) => ({ type: `ACTION_TYPE_${type}`, isEnabled: true, ...o });
  const macros = Object.entries(s.macros).map(([name, m]) => ({
    uuid: macroId(name),
    name,
    actions: [
      ...(m.counts === undefined
        ? []
        : [
            on('TIMER', {
              timer: {
                actionType: 'ACTION_RESET_AND_START',
                timerConfiguration: { countdownToTime: { timeOfDay: m.counts } },
              },
            }),
          ]),
      ...(m.plays
        ? [
            on('AUDIO_BIN_PLAYLIST', {
              playlistItem: { playlistUuid: uuid(`MUSIC-${m.plays}`), playlistName: m.plays },
            }),
          ]
        : []),
      ...(m.clearsBackground
        ? [on('CLEAR', { clear: { targetLayer: 'CLEAR_TARGET_LAYER_BACKGROUND' } })]
        : []),
      ...(m.note === undefined
        ? []
        : [
            on('COMMUNICATION', {
              communication: { midiCommand: { channel: 1, note: m.note, intensity: 127 } },
            }),
          ]),
      ...(m.minutes === undefined
        ? []
        : [
            on('TIMER', {
              timer: {
                actionType: 'ACTION_RESET_AND_START',
                timerIdentification: {
                  parameterUuid: uuid(`T-${m.minutes}`),
                  parameterName: `${m.minutes} min`,
                },
                timerConfiguration: { countdown: { duration: m.minutes * 60 } },
              },
            }),
          ]),
      ...(m.stopsMusic
        ? [
            on('CLEAR', { clear: { targetLayer: 'CLEAR_TARGET_LAYER_AUDIO' } }),
            on('CLEAR', { clear: { targetLayer: 'CLEAR_TARGET_LAYER_MESSAGES' } }),
          ]
        : []),
    ],
  }));
  const lists = Object.entries(s.music).map(([name, songs]) => ({
    uuid: uuid(`MUSIC-${name}`),
    name,
    type: 'TYPE_PLAYLIST',
    items: {
      items: songs.map((file, i) => ({
        uuid: uuid(`${name}-SONG-${i}`),
        cue: {
          actions: [
            on('MEDIA', {
              media: {
                element: {
                  url: { absoluteString: `file:///Users/booth/Music/${encodeURIComponent(file)}` },
                  audio: {},
                },
              },
            }),
          ],
        },
      })),
    },
  }));
  const zip = new JSZip()
    .file('ProPresenter/Configuration/Macros', encode('rv.data.MacrosDocument', { macros }))
    .file(
      'ProPresenter/Playlists/Audio',
      encode('rv.data.PlaylistDocument', {
        type: 'TYPE_AUDIO',
        rootNode: { type: 'TYPE_ROOT', playlists: { playlists: lists } },
      }),
    );
  for (const [name, bytes] of Object.entries(s.files ?? {})) zip.file(`Music/${name}`, bytes);
  return zip.generateAsync({ type: 'uint8array' });
}
