/**
 * B3 embedded fonts, deepen: with ORDO_EMBEDDED_FONTS off a deck's scoped faces are hidden from every list a client,
 * an output or a key reads (GET /fonts, the library snapshot and its deltas, the goLive fonts and
 * manifest files, the picture keys), while the rows stay; on, they appear only where their presentation does. The
 * keys at save are held in prerender-keys-embedded.test.ts; here the keys job's face list is checked too.
 */
import { type Font, type LiveState, newId } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
import { EDIT_PIN, login, OPERATE_PIN, song, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

function font(h: TestHub, family: string, weight: number, mark: string, scope?: string): Font {
  const hash = mark.repeat(64);
  const f = h.lib.fonts.upsertFont({
    family,
    weight,
    style: 'normal',
    file: { hash, bytes: 3, mime: 'font/ttf', path: `fonts/${hash}.ttf` },
    source: 'upload',
    ...(scope ? { scope } : {}),
  });
  h.lib.emit([{ kind: 'font', id: f.id, entity: f }]);
  return f;
}

async function setup(h: TestHub) {
  const p = h.lib.savePresentation(song('In the playlist'), { create: true });
  const other = h.lib.savePresentation(song('Not in the playlist'), { create: true });
  const pl = h.lib.playlists.insert({
    id: newId(),
    rev: 1,
    name: 'Sunday',
    items: [{ id: newId(), kind: 'presentation', presentationId: p.id }],
  });
  return { p, other, pl };
}

describe('ORDO_EMBEDDED_FONTS hides deck-embedded faces everywhere when off (B3 deepen)', () => {
  for (const on of [true, false]) {
    it(`switch ${on ? 'on' : 'off'}: GET /fonts, snapshot, deltas, goLive, keys faces`, async () => {
      hub = await startHub({ embeddedFonts: embeddedFontsConfig(on ? 'on' : 'off') });
      const { p, other, pl } = await setup(hub);
      const seq = hub.lib.seq();
      const lib400 = font(hub, 'Inter', 400, 'a');
      const own700 = font(hub, 'Inter', 700, 'b', p.id);
      const foreign = font(hub, 'Inter', 400, 'c', other.id);
      const scoped = new Set([own700.id, foreign.id]);
      const ids = (fs: { id: string }[]) => fs.map((f) => f.id).sort();
      const want = on ? [lib400.id, own700.id, foreign.id].sort() : [lib400.id];

      const ed = await login(hub.url, EDIT_PIN);
      expect(ids(await ed.json<Font[]>('/fonts'))).toEqual(want);
      const snap = await ed.json<{ fonts: Font[] }>('/library/snapshot');
      expect(ids(snap.fonts)).toEqual(want);
      const d = hub.lib.changesSince(seq, { withTokens: false })!;
      for (const c of d.changes.filter((x) => x.kind === 'font'))
        expect(c.deleted === true, c.id).toBe(!on && scoped.has(c.id));
      // The keys job's faces (what every key it computes counts).
      const faces = (hub.prerenderKeys as unknown as { faces(): { hash: string; scope?: string }[] }).faces();
      expect(faces.filter((f) => f.scope).length).toBe(on ? 2 : 0);

      const op = await login(hub.url, OPERATE_PIN);
      await op.json('/live/events', {
        method: 'POST',
        json: { id: 'c1', event: { k: 'goLive', playlistId: pl.id } },
      });
      const res = (await op.json<{ state: LiveState }>('/live')).state.resolved!;
      // On: the playlist's own deck face ships; another deck's never does. Off: neither.
      expect(ids(res.fonts)).toEqual(on ? [lib400.id, own700.id].sort() : [lib400.id]);
      const files = new Set(res.files.map((f) => f.hash));
      expect(files.has(own700.file.hash)).toBe(on);
      expect(files.has(foreign.file.hash)).toBe(false);
      // The rows stay either way.
      expect(hub.lib.fonts.scopedFonts(p.id)).toHaveLength(1);
      expect(hub.lib.fonts.scopedFonts(other.id)).toHaveLength(1);
    });
  }
});
