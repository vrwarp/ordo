/**
 * D2-3 s-1 (deepen round 2, track S): Convert to song splits a deck's section into parts. A playlist item of that
 * deck can carry its own per-service section order (`sections`, written through the API while it was a deck). The
 * save that converts it remaps that order to the parts (`sectionSplits`/`remapSectionIds`, read from the stored and
 * the saved presentation: no new stored field), so the service still shows every slide it showed, in order. Off
 * (the song tools' switch, injected through the test-only `songTools`), the save leaves every playlist as 0.13.0 did.
 */
import {
  convertToSong,
  DEFAULT_LYRIC_STYLE,
  expandCues,
  newId,
  type Playlist,
  type Presentation,
  type Slide,
} from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { presentationOf } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const slide = (id: string, words: string): Slide =>
  ({
    id,
    objects: [
      {
        id: `${id}t`,
        type: 'text',
        box: { x: 0, y: 0, w: 800, h: 400, rotation: 0 },
        text: words,
        style: { ...DEFAULT_LYRIC_STYLE },
        opacity: 1,
      },
    ],
  }) as Slide;
const deck = (): Presentation => {
  const base = presentationOf([
    slide('v1', 'Verse 1\nline'),
    slide('c1', 'Chorus\nsing'),
    slide('v2', 'Verse 2\nx'),
  ]);
  return {
    ...base,
    kind: 'slides',
    sections: [...base.sections, { id: newId(), label: 'End', short: 'E', slides: [slide('end', 'amen')] }],
  };
};
const shown = (p: Presentation, pl: Playlist) =>
  expandCues({ playlist: pl, presentations: { [p.id]: p }, media: {}, midiPresets: [] } as never).map(
    (c) => c.slideId,
  );

async function run(songTools: boolean | undefined) {
  hub = await startHub(songTools === undefined ? {} : { songTools });
  const ed = await login(hub.url, EDIT_PIN);
  const p = await ed.json<Presentation>('/presentations', { method: 'POST', json: deck() });
  const [first, end] = p.sections.map((s) => s.id) as [string, string];
  const item = (sections?: string[]) => ({
    id: newId(),
    kind: 'presentation',
    presentationId: p.id,
    ...(sections ? { sections } : {}),
  });
  const ordered = await ed.json<Playlist>('/playlists', {
    method: 'POST',
    json: { name: 'Ordered', items: [item([end, first]), item()] },
  });
  const plain = await ed.json<Playlist>('/playlists', {
    method: 'POST',
    json: { name: 'Plain', items: [item()] },
  });
  const before = shown(p, ordered);
  const q = await ed.json<Presentation>(`/presentations/${p.id}`, {
    method: 'PUT',
    json: convertToSong(p, newId),
  });
  return {
    p,
    q,
    first,
    end,
    before,
    ordered: await ed.json<Playlist>(`/playlists/${ordered.id}`),
    orderedRev: ordered.rev,
    plain: await ed.json<Playlist>(`/playlists/${plain.id}`),
    plainRev: plain.rev,
  };
}

describe('Convert to song remaps per-service section orders', () => {
  it('on: the order names every part of the split section, and the service shows the same slides', async () => {
    const r = await run(true);
    expect(r.q.sections.map((s) => s.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2', 'End']);
    const parts = r.q.sections.slice(0, 3).map((s) => s.id);
    expect(parts[0]).toBe(r.first);
    const it0 = r.ordered.items[0]!;
    expect(it0.kind === 'presentation' && it0.sections).toEqual([r.end, ...parts]);
    expect(r.ordered.rev).toBe(r.orderedRev + 1);
    expect(shown(r.q, r.ordered)).toEqual(r.before);
    expect(r.before).toEqual(['end', 'v1', 'c1', 'v2', 'v1', 'c1', 'v2']);
    // A playlist without an order of its own is not touched.
    expect(r.plain.rev).toBe(r.plainRev);
  });
  it('the default follows the switch (on)', async () => {
    const r = await run(undefined);
    expect(shown(r.q, r.ordered)).toEqual(r.before);
  });
  it('off: no playlist is changed (0.13.0)', async () => {
    const r = await run(false);
    expect(r.ordered.rev).toBe(r.orderedRev);
    const it0 = r.ordered.items[0]!;
    expect(it0.kind === 'presentation' && it0.sections).toEqual([r.end, r.first]);
  });
});
