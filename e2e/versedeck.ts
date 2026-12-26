/** The deck of the verse journeys (design/33 §2): a point with an empty box, and the team's own scripture slide. */
const ink = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });
const LIGHT = ink(250, 248, 243);
const DARK = ink(27, 38, 49);
const GREY = ink(86, 98, 110);

function text(id: string, box: [number, number, number, number], words: string, style: object = {}) {
  const [x, y, w, h] = box;
  return {
    id,
    type: 'text',
    box: { x, y, w, h, rotation: 0 },
    text: words,
    style: {
      fontFamily: 'Calibri',
      fontSizePx: 56,
      color: DARK,
      align: 'left',
      valign: 'top',
      lineHeight: 1.25,
      ...style,
    },
    opacity: 1,
  };
}
const fill = (id: string, box: [number, number, number, number], color: object) => ({
  id,
  type: 'shape',
  box: { x: box[0], y: box[1], w: box[2], h: box[3], rotation: 0 },
  shape: 'rect',
  fill: color,
  opacity: 1,
  radius: 0,
});

export const VERSE_FROM_THE_DECK =
  'Finally, brothers, whatever things are true, whatever things are honorable, whatever things are just, whatever things are pure, whatever things are lovely, whatever things are of good report: think about these things.';

/** `picture`: an uploaded picture on the point's slide. */
export function verseDeck(id = 'verse-deck', picture?: string) {
  return {
    id,
    rev: 1,
    title: 'What you dwell on',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 'sec',
        label: 'Slides',
        short: 'S',
        slides: [
          {
            id: 'v1',
            objects: [
              fill('v1bg', [0, 0, 1920, 1080], DARK),
              text('v1t', [160, 380, 1600, 200], 'What you dwell on', {
                fontSizePx: 130,
                fontWeight: 700,
                color: LIGHT,
              }),
              text('v1s', [160, 590, 1600, 90], 'Sunday morning', { color: ink(188, 198, 208) }),
            ],
          },
          {
            id: 'v2',
            objects: [
              fill('v2bg', [0, 0, 1920, 1080], LIGHT),
              ...(picture
                ? [
                    {
                      id: 'v2pic',
                      type: 'image',
                      box: { x: 1560, y: 820, w: 200, h: 160, rotation: 0 },
                      mediaId: picture,
                      fit: 'cover',
                      opacity: 1,
                      radius: 0,
                    },
                  ]
                : []),
              text('v2t', [160, 110, 1600, 120], 'What fills your mind shapes you', {
                fontSizePx: 88,
                fontWeight: 700,
              }),
              text('v2p', [160, 260, 1600, 90], 'We become like the things we keep looking at.', {
                color: GREY,
              }),
              text('v2v', [160, 430, 1300, 500], 'Your verse here', { fontSizePx: 60 }),
            ],
          },
          {
            id: 'v3',
            objects: [
              fill('v3bg', [0, 0, 1920, 1080], LIGHT),
              fill('v3band', [0, 0, 560, 1080], DARK),
              text('v3r', [70, 100, 430, 240], 'Philippians 4:8 (WEB-P)', {
                fontWeight: 700,
                color: LIGHT,
              }),
              text('v3w', [640, 90, 1190, 900], VERSE_FROM_THE_DECK, {
                fontSizePx: 70,
                lineHeight: 1.2,
                valign: 'middle',
              }),
            ],
          },
          {
            id: 'v4',
            objects: [
              fill('v4bg', [0, 0, 1920, 1080], LIGHT),
              text('v4t', [160, 110, 1600, 120], 'This week', { fontSizePx: 88, fontWeight: 700 }),
              text('v4p', [160, 300, 1600, 400], 'Choose one thing to look at first each day.'),
            ],
          },
        ],
      },
    ],
    arrangements: [],
    archived: false,
  };
}
