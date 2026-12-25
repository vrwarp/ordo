import { describe, expect, it } from 'vitest';
import { DEFAULT_GENERAL, DEFAULT_LOOKS } from './defaults.ts';
import { type GoLiveInputs, GoLiveRejection, localDigest, resolvePlaylist } from './goLive.ts';
import { parseLyrics, songFromParsed } from './lyrics.ts';
import type { Media } from './schemas.ts';

const song = songFromParsed(parseLyrics('Verse 1\na\nb\n\nChorus\nc\nd'), { title: 'Song' });
const bg: Media = {
  id: 'bg',
  name: 'Background',
  kind: 'image',
  state: 'ready',
  original: { hash: 'a'.repeat(64), bytes: 10, mime: 'image/png' },
  tags: [],
  isBackground: true,
  loop: false,
} as unknown as Media;

const PLAYLIST = {
  id: 'pl',
  rev: 3,
  name: 'Sunday',
  items: [{ id: 'i', kind: 'presentation', presentationId: song.id, backgroundMediaId: 'bg' }],
};
const inputs = (over: Partial<GoLiveInputs> = {}): GoLiveInputs => ({
  playlist: PLAYLIST,
  presentation: (id: string) => (id === song.id ? song : undefined),
  media: (id: string) => (id === 'bg' ? bg : undefined),
  fonts: () => [],
  looks: DEFAULT_LOOKS,
  general: DEFAULT_GENERAL,
  ...over,
});

describe('resolvePlaylist (shared by the hub and the operator PC)', () => {
  it('freezes the playlist, its presentations, media and files, with the given digest', () => {
    const r = resolvePlaylist(inputs(), 'pl', { digest: localDigest });
    expect(r.playlist.rev).toBe(3);
    expect(Object.keys(r.presentations)).toEqual([song.id]);
    expect(Object.keys(r.media)).toEqual(['bg']);
    expect(r.files.map((f) => f.hash)).toEqual(['a'.repeat(64)]);
    expect(r.manifestId).toMatch(/^pc[0-9a-f]{24}$/);
    // Same inputs, same id; a playlist edit changes it.
    expect(resolvePlaylist(inputs(), 'pl', { digest: localDigest }).manifestId).toBe(r.manifestId);
    const edited = inputs({ playlist: { ...PLAYLIST, rev: 4 } });
    expect(resolvePlaylist(edited, 'pl', { digest: localDigest }).manifestId).not.toBe(r.manifestId);
  });

  it('refuses a missing playlist, a missing presentation and media that is not ready', () => {
    expect(() => resolvePlaylist(undefined, 'pl', { digest: localDigest })).toThrow(GoLiveRejection);
    expect(() =>
      resolvePlaylist(inputs({ presentation: () => undefined }), 'pl', { digest: localDigest }),
    ).toThrow(/Item 1 of the playlist was deleted from the library/);
    expect(() =>
      resolvePlaylist(inputs({ media: () => ({ ...bg, state: 'processing' }) as Media }), 'pl', {
        digest: localDigest,
      }),
    ).toThrow(/still processing/);
  });

  it('quarantines a broken slide instead of refusing the service', () => {
    const broken = { ...song, sections: [{ ...song.sections[0]!, slides: [{ id: 's1', objects: 'nope' }] }] };
    const r = resolvePlaylist(inputs({ presentation: () => broken }), 'pl', { digest: localDigest });
    expect(r.degraded?.[0]?.reason).toMatch(/invalid/);
  });

  it('materializes optional song title slides with venue CCLI license and hashes them into manifestId', () => {
    const titled = songFromParsed(parseLyrics(SONG_WITH_META), {
      title: 'Cornerstone',
      titleSlide: true,
    });
    const pl = {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items: [{ id: 'i', kind: 'presentation' as const, presentationId: titled.id }],
    };
    const r1 = resolvePlaylist(
      inputs({
        playlist: pl,
        presentation: (id) => (id === titled.id ? titled : undefined),
        general: { ...DEFAULT_GENERAL, ccliLicense: '112233' },
      }),
      'pl',
      { digest: localDigest },
    );
    const resolvedSong = r1.presentations[titled.id]!;
    expect(resolvedSong.sections[0]?.short).toBe('TTL');
    const allTexts = resolvedSong.sections[0]!.slides[0]!.objects.map((o) =>
      o.type === 'text' ? o.text : '',
    ).join('\n');
    expect(allTexts).toContain('Cornerstone');
    expect(allTexts).toContain('CCLI Song #777777');
    expect(allTexts).toContain('CCLI License #112233');

    const r2 = resolvePlaylist(
      inputs({
        playlist: pl,
        presentation: (id) => (id === titled.id ? titled : undefined),
        general: { ...DEFAULT_GENERAL, ccliLicense: '999999' },
      }),
      'pl',
      { digest: localDigest },
    );
    expect(r2.manifestId).not.toBe(r1.manifestId);
  });
});

const SONG_WITH_META = `Cornerstone

Verse 1
My hope is built on nothing less

CCLI Song # 777777
Edward Mote
© 2012 Hillsong Music`;

describe('deck-embedded faces at goLive (B3 embedded fonts)', () => {
  const fam = () => {
    const r = resolvePlaylist(
      inputs({
        fonts: () =>
          ['Inter', 'Open Sans', 'Montserrat', 'Arial'].map((family, i) => ({
            id: `l${i}`,
            family,
            weight: 400,
            style: 'normal' as const,
            file: { hash: `${i}`.repeat(64), bytes: 1, mime: 'font/ttf', path: 'x' },
            source: 'upload' as const,
          })),
      }),
      'pl',
      { digest: localDigest },
    );
    return r.fonts[0]!.family;
  };
  const face = (id: string, family: string, scope?: string) => ({
    id,
    family,
    weight: 400,
    style: 'normal' as const,
    file: { hash: id.padEnd(64, '0'), bytes: 1, mime: 'font/ttf', path: `fonts/${id}.ttf` },
    source: 'upload' as const,
    ...(scope ? { scope } : {}),
  });

  it('ships a scoped face only with its own presentation; the library face always', () => {
    const family = fam();
    const fonts = [face('lib', family), face('mine', family, song.id), face('theirs', family, 'another')];
    const r = resolvePlaylist(inputs({ fonts: () => fonts }), 'pl', { digest: localDigest });
    expect(r.fonts.map((f) => f.id).sort()).toEqual(['lib', 'mine']);
    expect(r.files.map((f) => f.hash)).toContain('mine'.padEnd(64, '0'));
    expect(r.files.map((f) => f.hash)).not.toContain('theirs'.padEnd(64, '0'));
  });
});
