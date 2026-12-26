import { readFileSync } from 'node:fs';
import type { FromAsset, FromRender, ToAsset, ToRender } from '@ordo/renderer/messages.ts';
import { describe, expect, it } from 'vitest';

/**
 * B1 contract freeze: every member of the worker unions has a named handler case in each receiver, and
 * each receiver's switch ends in `default: unhandled(m)` (a compile-time exhaustiveness check). The records below
 * must list every tag of their union (a member added to a union fails the typecheck here until it is listed), and
 * the scan then requires a `case '<tag>'` in every receiver: a new member is never dropped silently.
 */

const TO_ASSET: Record<ToAsset['t'], true> = {
  init: true,
  ports: true,
  fonts: true,
  job: true,
  warm: true,
  warmUnits: true,
  hurry: true,
  units: true,
  standIn: true,
  cancel: true,
  resize: true,
  prepareGone: true,
  prune: true,
  svgRaster: true,
  picture: true,
  watch: true,
  rerank: true,
  admit: true,
  stall: true,
  ping: true,
  wanted: true,
  chaos: true,
  bitmapCounts: true,
};

const TO_RENDER: Record<ToRender['t'], true> = {
  init: true,
  step: true,
  clock: true,
  clear: true,
  content: true,
  flip: true,
  vframe: true,
  vclear: true,
  snapshot: true,
  frames: true,
  bitmapCounts: true,
  tick: true,
  visibility: true,
  canvas: true,
  ports: true,
  flipCue: true,
  expectFlip: true,
  goSeen: true,
  ring: true,
};

const FROM_RENDER: Record<FromRender['t'], true> = {
  ready: true,
  telemetry: true,
  frames: true,
  bitmapCounts: true,
  held: true,
  snapshot: true,
  lost: true,
  restored: true,
  fatal: true,
  needCanvas: true,
  canvasUnused: true,
  flipAck: true,
  pictureHeld: true,
  pictureGone: true,
  ring: true,
};

const FROM_ASSET: Record<FromAsset['t'], true> = {
  done: true,
  unitsReady: true,
  drawing: true,
  unitsWarmed: true,
  warmed: true,
  error: true,
  fonts: true,
  picture: true,
  standIn: true,
  beat: true,
  span: true,
  slice: true,
  pong: true,
  want: true,
};

const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');

/** The body of a method or function `name` (from its declaration to the next one at the same indent). */
function body(file: string, decl: RegExp): string {
  const s = src(file);
  const m = decl.exec(s);
  if (!m) throw new Error(`${file}: no ${decl}`);
  const indent = /^\s*/.exec(s.slice(s.lastIndexOf('\n', m.index) + 1))![0];
  const end = s.indexOf(`\n${indent}}`, m.index);
  return s.slice(m.index, end);
}

const RECEIVERS: { what: string; tags: string[]; bodies: () => string[] }[] = [
  {
    what: 'asset.worker.ts (onJobMessage + onmessage)',
    tags: Object.keys(TO_ASSET),
    bodies: () => [
      body('./asset.worker.ts', /function onJobMessage\(m: ToAsset\)/),
      body('./asset.worker.ts', /scope\.onmessage = \(ev\) => \{/),
    ],
  },
  {
    what: 'render.worker.ts (handle + onmessage)',
    tags: Object.keys(TO_RENDER),
    bodies: () => [
      body('./render.worker.ts', /function handle\(m: ToRender\)/),
      body('./render.worker.ts', /scope\.onmessage = \(ev\) => \{/),
    ],
  },
  {
    what: 'link-core.ts onRender',
    tags: Object.keys(FROM_RENDER),
    bodies: () => [body('./link-core.ts', /private onRender\(m: FromRender\)/)],
  },
  {
    what: 'link-core.ts onAsset',
    tags: Object.keys(FROM_ASSET),
    bodies: () => [body('./link-core.ts', /private onAsset\(m: FromAsset\)/)],
  },
  {
    what: 'host.ts onRender',
    tags: Object.keys(FROM_RENDER),
    bodies: () => [body('./host.ts', /private onRender\(m: FromRender\)/)],
  },
];

describe('worker message unions (contract freeze)', () => {
  for (const r of RECEIVERS)
    it(`${r.what}: a case for every tag, and the switch ends in unhandled(m)`, () => {
      const text = r.bodies().join('\n');
      const missing = r.tags.filter((t) => !text.includes(`case '${t}'`));
      expect(missing, `${r.what} has no case for`).toEqual([]);
      expect(r.bodies()[0]).toMatch(/default:\s*\n?\s*unhandled\(m\);/);
    });
});
