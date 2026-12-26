import { type BuildEffect, newId, type Transition, type TransitionStyle } from '@ordo/domain';

/**
 * The demo's deck of transitions and animations (docs/design/36): John 10 (WEB) on slides that each come in another
 * way, with things on them that come, go and turn on a click, together, or by themselves. Every transition style and
 * every effect is in it at least once.
 */

type Rgba = { r: number; g: number; b: number; a: number };
type Obj = Record<string, unknown> & { id: string };
type Box = [x: number, y: number, w: number, h: number];
type Name = TransitionStyle['name'];

const hex = (h: string, a = 1): Rgba => ({
  r: Number.parseInt(h.slice(1, 3), 16),
  g: Number.parseInt(h.slice(3, 5), 16),
  b: Number.parseInt(h.slice(5, 7), 16),
  a,
});
const box = ([x, y, w, h]: Box, rotation = 0) => ({ x, y, w, h, rotation });

/** Paper and ink pairs, so that one slide giving way to the next is plain to see. */
const LOOKS = {
  night: ['#101a3a', '#27407a', '#ffffff', '#f2c14e'],
  meadow: ['#dfeecb', '#a9cf86', '#17321d', '#2f7d32'],
  clay: ['#8a3b22', '#c8693a', '#fff6ec', '#ffd08a'],
  sky: ['#cfe8f7', '#8cc3e6', '#0f2e44', '#0b57a4'],
  wheat: ['#f6e3b4', '#e3b75c', '#3b2606', '#a4501a'],
  plum: ['#3a1846', '#7b3f8c', '#ffffff', '#ffb3c8'],
} as const;
type Look = keyof typeof LOOKS;

function ground(look: Look): Obj {
  const [a, b] = LOOKS[look];
  return {
    id: newId(),
    type: 'shape',
    box: box([0, 0, 1920, 1080]),
    shape: 'rect',
    fill: hex(a),
    gradient: {
      kind: 'linear',
      angle: 60,
      stops: [
        { at: 0, color: hex(a) },
        { at: 1, color: hex(b) },
      ],
    },
    opacity: 1,
    radius: 0,
  };
}
function shape(at: Box, color: string, preset?: string, radius = 0): Obj {
  return {
    id: newId(),
    type: 'shape',
    box: box(at),
    shape: 'rect',
    fill: hex(color),
    opacity: 1,
    radius,
    ...(preset ? { geom: { preset } } : {}),
  };
}
function words(
  look: Look,
  text: string,
  at: Box,
  size: number,
  o: {
    weight?: number;
    align?: 'left' | 'center';
    accent?: boolean;
    color?: string;
    valign?: 'top' | 'middle';
  } = {},
): Obj {
  const [, , ink, accent] = LOOKS[look];
  return {
    id: newId(),
    type: 'text',
    box: box(at),
    text,
    style: {
      fontFamily: 'Inter',
      fontWeight: o.weight ?? 600,
      fontStyle: 'normal',
      fontSizePx: size,
      color: hex(o.color ?? (o.accent ? accent : ink)),
      align: o.align ?? 'left',
      valign: o.valign ?? 'top',
      lineHeight: 1.35,
      letterSpacing: 0,
      padding: 0,
      transform: 'none',
    },
    opacity: 1,
  };
}

type Do = Partial<Omit<BuildEffect, 'target'>> & { on: Obj; line?: number };
const act = ({ on, line, ...e }: Do): BuildEffect => ({
  start: 'click',
  ms: 600,
  effect: 'fade',
  ...e,
  target: { objectId: on.id, ...(line === undefined ? {} : { paras: [line, line] }) },
});
/** Each line of `on` on a click of its own. */
const lines = (on: Obj, e: Omit<Do, 'on' | 'line'>): BuildEffect[] =>
  (on.text as string).split('\n').map((_, line) => act({ on, line, ...e }));

const style = (name: Name, dir?: TransitionStyle['dir'], ms = 900): Transition => ({
  kind: 'crossfade',
  ms,
  style: { name, ...(dir ? { dir } : {}) },
});

/** The slide's own transition and effects, in small letters at its foot: the deck says what it shows. */
const says = (look: Look, text: string) =>
  words(look, text, [120, 985, 1680, 50], 28, { weight: 500, accent: true });

export function motionSlides(): Record<string, unknown>[] {
  const slide = (transition: Transition, objects: Obj[], build: BuildEffect[] = [], notes?: string) => ({
    id: newId(),
    transition,
    objects,
    ...(build.length ? { build } : {}),
    ...(notes ? { notes } : {}),
  });
  const out: Record<string, unknown>[] = [];

  {
    const l = 'night';
    const sun = shape([1380, 180, 360, 360], '#f2c14e', 'sun');
    const title = words(l, 'The good shepherd', [120, 380, 1200, 170], 120, { weight: 700 });
    const sub = words(l, 'John 10, in motion', [120, 560, 1200, 80], 52, { accent: true });
    out.push(
      slide(
        style('black', undefined, 1000),
        [ground(l), sun, title, sub, says(l, 'Fade through black, then by itself: float in, fade in, spin')],
        [
          act({ on: title, start: 'after', effect: 'float', ms: 900 }),
          act({ on: sub, start: 'after', effect: 'fade' }),
          act({ on: sun, start: 'with', effect: 'spin', ms: 2400, turnDeg: 180 }),
        ],
        'Nothing to click here: this slide plays by itself.',
      ),
    );
  }
  {
    const l = 'meadow';
    const list = words(
      l,
      'He knows each one by name\nHe walks ahead of them\nHe looks for the one that is lost\nHe lays down his life',
      [120, 330, 1050, 460],
      58,
    );
    const heart = shape([1330, 330, 380, 360], '#c8693a', 'heart');
    out.push(
      slide(
        { kind: 'crossfade', ms: 700 },
        [
          ground(l),
          words(l, 'What the shepherd does', [120, 130, 1500, 120], 84, { weight: 700 }),
          list,
          heart,
          says(l, 'Crossfade, then one point a click; the heart zooms in with the last one'),
        ],
        [...lines(list, { effect: 'fade' }), act({ on: heart, start: 'with', effect: 'zoom', ms: 900 })],
        '**Four clicks.** Wait for each point before the next.',
      ),
    );
  }
  {
    const l = 'clay';
    const bar = shape([120, 330, 14, 330], '#ffd08a');
    const quote = words(
      l,
      '“I am the good shepherd.\nThe good shepherd lays down\nhis life for the sheep.”',
      [180, 320, 1500, 360],
      84,
      { weight: 700 },
    );
    const ref = words(l, 'John 10:11 (WEB)', [180, 720, 900, 70], 42, { accent: true });
    out.push(
      slide(
        style('wipe', 'l'),
        [
          ground(l),
          bar,
          quote,
          ref,
          says(l, 'Wipe from the left, then a wipe down, a wipe across and a fade'),
        ],
        [
          act({ on: bar, effect: 'wipe', dir: 'u', ms: 500 }),
          act({ on: quote, start: 'after', effect: 'wipe', dir: 'l', ms: 1100 }),
          act({ on: ref, start: 'after', effect: 'fade' }),
        ],
      ),
    );
  }
  {
    const l = 'sky';
    const cards = ['Call', 'Listen', 'Follow', 'Rest'].map((w, i) => {
      const x = 120 + i * 430;
      return [
        shape([x, 380, 390, 330], ['#0b57a4', '#1d7a8c', '#c8693a', '#7b3f8c'][i]!, undefined, 28),
        words(l, w, [x, 380, 390, 330], 60, { align: 'center', valign: 'middle', color: '#ffffff' }),
      ] as const;
    });
    const dirs = ['l', 'd', 'u', 'r'] as const;
    out.push(
      slide(
        style('split', 'out'),
        [
          ground(l),
          words(l, 'Four words for this week', [120, 150, 1500, 120], 84, { weight: 700 }),
          ...cards.flat(),
          says(l, 'Split, then one click: four cards fly in from four sides, one a little after the other'),
        ],
        cards.flatMap(([card, w], i) => [
          act({
            on: card,
            start: i ? 'with' : 'click',
            effect: 'fly',
            dir: dirs[i],
            ms: 800,
            delayMs: i * 180,
          }),
          act({ on: w, start: 'with', effect: 'fly', dir: dirs[i], ms: 800, delayMs: i * 180 }),
        ]),
      ),
    );
  }
  {
    const l = 'wheat';
    const door = shape([1180, 250, 420, 560], '#8a3b22', undefined, 200);
    const text = words(l, 'I am the door.\nWhoever enters by me\nwill be saved.', [120, 340, 960, 380], 76, {
      weight: 700,
    });
    out.push(
      slide(
        style('circle', 'out', 1100),
        [ground(l), text, door, says(l, 'Circle, then a circle and a split')],
        [
          act({ on: door, effect: 'circle', dir: 'out', ms: 1000 }),
          act({ on: text, effect: 'split', dir: 'out', ms: 900 }),
        ],
      ),
    );
  }
  {
    const l = 'plum';
    const star = shape([1330, 330, 380, 380], '#ffb3c8', 'star5');
    const a = words(l, 'Ninety-nine are safe.', [120, 360, 1150, 120], 84, { weight: 700 });
    const b = words(l, 'One is not.', [120, 520, 1150, 120], 84, { weight: 700, accent: true });
    out.push(
      slide(
        style('diamond', 'out'),
        [ground(l), a, b, star, says(l, 'Diamond, then appear, zoom from large, and a spin on a click')],
        [
          act({ on: a, effect: 'appear', ms: 0 }),
          act({ on: b, effect: 'zoom', dir: 'out', ms: 700 }),
          act({ on: star, effect: 'spin', turnDeg: 360, ms: 1600 }),
        ],
      ),
    );
  }
  {
    const l = 'meadow';
    const steps = words(l, 'Count them\nMiss one\nGo and look\nCarry it home', [120, 330, 1200, 460], 64);
    out.push(
      slide(
        style('wedge', undefined, 1200),
        [
          ground(l),
          words(l, 'How he looks for the lost one', [120, 130, 1600, 120], 84, { weight: 700 }),
          steps,
          says(l, 'Wedge, then the lines peek in one after another, by themselves'),
        ],
        lines(steps, { start: 'after', effect: 'peek', dir: 'd', ms: 500 }),
      ),
    );
  }
  {
    const l = 'night';
    const before = words(l, 'The hired hand sees the wolf\nand runs.', [120, 380, 1680, 240], 84, {
      weight: 700,
      align: 'center',
    });
    const after = words(l, 'The shepherd stays.', [120, 420, 1680, 160], 110, {
      weight: 700,
      align: 'center',
      accent: true,
    });
    out.push(
      slide(
        style('wheel', undefined, 1200),
        [
          ground(l),
          before,
          after,
          says(l, 'Wheel, then one click: the first line fades out and the second floats in'),
        ],
        [
          act({ on: before, effect: 'fade', out: true, ms: 500 }),
          act({ on: after, start: 'after', effect: 'float', dir: 'd', ms: 800 }),
        ],
      ),
    );
  }
  {
    const l = 'sky';
    const photo = shape([1050, 250, 720, 560], '#0b57a4', undefined, 24);
    const hill = shape([1050, 530, 720, 280], '#2f7d32', undefined, 24);
    const sun = shape([1500, 320, 150, 150], '#f2c14e', 'ellipse');
    const text = words(l, 'Green pastures.\nQuiet waters.', [120, 400, 860, 260], 84, { weight: 700 });
    out.push(
      slide(
        style('blinds', 'u'),
        [
          ground(l),
          text,
          photo,
          hill,
          sun,
          says(l, 'Blinds, then blinds over the picture; the sun floats up into it'),
        ],
        [
          act({ on: photo, effect: 'blinds', dir: 'l', ms: 900 }),
          act({ on: hill, start: 'with', effect: 'blinds', dir: 'l', ms: 900 }),
          act({ on: sun, start: 'after', effect: 'float', dir: 'd', ms: 1200 }),
        ],
      ),
    );
  }
  {
    const l = 'clay';
    const big = words(l, 'Lost', [120, 330, 1680, 260], 200, { weight: 700, align: 'center' });
    const found = words(l, 'and found', [120, 600, 1680, 160], 110, {
      weight: 700,
      align: 'center',
      accent: true,
    });
    out.push(
      slide(
        style('strips', 'l'),
        [ground(l), big, found, says(l, 'Strips, then the word dissolves in, and the next one with it')],
        [
          act({ on: big, effect: 'dissolve', ms: 1000 }),
          act({ on: found, start: 'with', effect: 'dissolve', ms: 1000, delayMs: 700 }),
        ],
      ),
    );
  }
  {
    const l = 'wheat';
    out.push(
      slide(style('dissolve', undefined, 1000), [
        ground(l),
        words(l, 'Other sheep, one voice,\none flock.', [120, 360, 1680, 300], 110, {
          weight: 700,
          align: 'center',
        }),
        says(l, 'Dissolve in squares, and nothing to click'),
      ]),
    );
  }
  const plain = (
    look: Look,
    big: string,
    small: string,
    t: Transition,
    note: string,
    e?: Omit<Do, 'on' | 'line'>,
  ) => {
    const a = words(look, big, [120, 350, 1680, 180], 130, { weight: 700, align: 'center' });
    const b = words(look, small, [120, 570, 1680, 100], 56, { align: 'center', accent: true });
    out.push(slide(t, [ground(look), a, b, says(look, note)], e ? [act({ on: b, ...e })] : []));
  };
  plain('sky', 'He calls', 'John 10:3', style('push', 'r'), 'Push from the right, then fly in from below', {
    effect: 'fly',
    dir: 'd',
  });
  plain('plum', 'He leads', 'John 10:4', style('cover', 'd'), 'Cover from the bottom, then wipe in', {
    effect: 'wipe',
    dir: 'l',
  });
  plain('meadow', 'He gives', 'John 10:10', style('uncover', 'u'), 'Uncover to the top, then zoom in', {
    effect: 'zoom',
    dir: 'in',
  });
  plain('night', 'He knows', 'John 10:14', style('cube', 'r', 1200), 'Cube to the left, then fade in', {
    effect: 'fade',
  });
  plain('clay', 'He stays', 'John 10:13', style('gallery', 'r', 1200), 'Gallery to the left, then peek in', {
    effect: 'peek',
    dir: 'd',
  });
  plain('sky', 'He returns', 'John 10:18', style('flip', 'r', 1000), 'Flip to the left, then blinds', {
    effect: 'blinds',
    dir: 'l',
  });
  {
    const l = 'wheat';
    const items = ['Fear', 'Hurry', 'Noise'].map((w, i) => {
      const y = 330 + i * 170;
      return words(l, w, [120, y, 1000, 140], 100, { weight: 700 });
    });
    const left = words(l, 'What is left:\nhis voice.', [1000, 420, 800, 300], 92, {
      weight: 700,
      accent: true,
    });
    out.push(
      slide(
        { kind: 'cut' },
        [
          ground(l),
          words(l, 'Let go of', [120, 150, 1000, 120], 84, { weight: 600 }),
          ...items,
          left,
          says(l, 'No transition; each click takes one away: fly out, wipe out, zoom out'),
        ],
        [
          act({ on: items[0]!, effect: 'fly', dir: 'l', out: true, ms: 700 }),
          act({ on: items[1]!, effect: 'wipe', dir: 'l', out: true, ms: 700 }),
          act({ on: items[2]!, effect: 'zoom', out: true, ms: 700 }),
          act({ on: left, start: 'after', effect: 'float', dir: 'd', ms: 900 }),
        ],
      ),
    );
  }
  {
    const l = 'night';
    const a = words(l, 'Whose voice do I follow?', [120, 430, 1680, 160], 110, {
      weight: 700,
      align: 'center',
    });
    out.push(
      slide(
        style('black', undefined, 1600),
        [ground(l), a, says(l, 'Fade through black, then a slow fade')],
        [act({ on: a, start: 'after', effect: 'fade', ms: 1500 })],
      ),
    );
  }
  return out;
}
