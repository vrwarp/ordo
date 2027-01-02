import { describe, expect, it } from 'vitest';
import { jsonWithPlanNames, withPlanNames } from './storedPlans.ts';

describe('what was stored when a plan was a playlist', () => {
  it('has the names of today, however deep', () => {
    expect(
      withPlanNames({
        kind: 'playlist',
        playlistId: 'a',
        list: [{ what: 'playlist', playlist: { id: 'a', items: [] } }],
        beside: [[{ playlist_id: 'a', rev: 2 }]],
      }),
    ).toEqual({
      kind: 'plan',
      planId: 'a',
      list: [{ what: 'plan', plan: { id: 'a', items: [] } }],
      beside: [[{ plan_id: 'a', rev: 2 }]],
    });
  });

  it('leaves what people wrote, and the playlists of music', () => {
    const kept = {
      name: 'playlist',
      title: 'Our playlist',
      kind: 'song',
      music: { playlists: ['Christmas'] },
      lost: ['audio playlist "Music"'],
    };
    expect(withPlanNames(kept)).toBe(kept);
  });

  it('gives back the same object where there is nothing to rename, and does not touch others', () => {
    const bytes = new Uint8Array([1]);
    const now = { plans: [{ id: 'a' }], bytes, at: new Date(0) };
    expect(withPlanNames(now)).toBe(now);
    const was = { playlists: [now.plans[0]], bytes };
    expect(withPlanNames(was)).toEqual({ plans: [{ id: 'a' }], bytes });
    expect(was).toHaveProperty('playlists');
  });

  it('renames the keys of drafts, which begin with what they are', () => {
    expect(withPlanNames({ 'playlist:a#p1': { key: 'playlist:a', page: 'p1' } })).toEqual({
      'plan:a#p1': { key: 'plan:a', page: 'p1' },
    });
  });

  it('reads JSON, and leaves what is none', () => {
    expect(jsonWithPlanNames('{"playlistId":"a"}')).toBe('{"planId":"a"}');
    expect(jsonWithPlanNames('{"playlistId":')).toBe('{"playlistId":');
    expect(jsonWithPlanNames('{ "plans": [] }')).toBe('{ "plans": [] }');
  });
});
