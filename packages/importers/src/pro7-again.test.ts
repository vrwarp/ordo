import {
  arrangedSections,
  type Playlist,
  type Presentation,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { importPro7 } from './pro7.ts';
import {
  pro7Item,
  pro7SlideRef,
  placePro7Presentation,
  type Pro7Brought,
  type Pro7Existing,
  updatedPro7Playlist,
} from './pro7-again.ts';
import { type Pro7Doc, pro7Document } from './pro7-file.test-util.ts';

const SONG: Pro7Doc = {
  id: 'GRACE',
  title: 'Amazing Grace',
  sections: {
    'Verse 1': ['Amazing grace', 'that saved a wretch'],
    Chorus: ['My chains are gone'],
    'Verse 2': ['The Lord has promised'],
  },
  arrangements: { Default: ['Verse 1', 'Chorus', 'Verse 2', 'Chorus'], Short: ['Verse 1', 'Chorus'] },
};
const DECK: Pro7Doc = { id: 'NEWS', title: 'Announcements', sections: { Slides: ['Picnic', 'Choir'] } };
const imported = (d: Pro7Doc): Presentation =>
  importPro7(new Map([[`${d.title}.pro`, pro7Document(d)]])).presentations[0]!;
const with_ = (d: Pro7Doc, sections: Pro7Doc['sections'], more: Partial<Pro7Doc> = {}): Pro7Doc => ({
  ...d,
  ...more,
  sections: { ...d.sections, ...sections },
});

const slideText = (s: Slide): string =>
  s.objects
    .filter((o): o is TextObject => o.type === 'text')
    .map((o) => o.text)
    .join(' ');

/** Imports into a library of this one presentation, and what it has then. */
class Library {
  has: { is: Presentation; brought?: Pro7Brought }[] = [];
  put(d: Pro7Doc, how: Pro7Existing, used: (id: string) => boolean = () => false) {
    const from = imported(d);
    const r = placePro7Presentation(from, this.has, how, '2026-12-28', used);
    const at = this.has.findIndex((o) => o.is.id === r.into?.id);
    if (at < 0) {
      const id = this.has.length ? `${from.id}-again-${this.has.length + 1}` : from.id;
      this.has.push({ is: { ...r.save!, id }, brought: r.brought });
    } else this.has[at] = { is: r.save ?? this.has[at]!.is, brought: r.brought };
    return r;
  }
  get song(): Presentation {
    return this.has[0]!.is;
  }
  shows(arrangement?: string): string[] {
    return arrangedSections(this.song, arrangement).flatMap((s) => s.slides.map(slideText));
  }
  edit(from: string, to: string) {
    this.has[0]!.is = JSON.parse(JSON.stringify(this.song).replaceAll(from, to)) as Presentation;
  }
}
const lib = (d: Pro7Doc): Library => {
  const l = new Library();
  expect(l.put(d, 'keep').outcome).toBe('new');
  return l;
};
const WAS = [
  'Amazing grace',
  'that saved a wretch',
  'My chains are gone',
  'The Lord has promised',
  'My chains are gone',
];

describe('a presentation imported again', () => {
  it.each(['keep', 'overwrite'] as const)(
    'gets what its slides do to the music in its place, once, and no copy for that (%s)',
    (how) => {
      const l = lib(DECK);
      const again = (music?: { play: string } | { fade: true }) => {
        const from = imported(DECK);
        if (music) from.sections[0]!.slides[1]!.onShow = { music };
        const r = placePro7Presentation(from, l.has, how, '2026-12-28');
        l.has = [{ is: r.save ?? l.has[0]!.is, brought: r.brought }];
        return r;
      };
      const acts = () => l.song.sections[0]!.slides.map((x) => x.onShow?.music);
      expect(again({ play: 'M' }).outcome).toBe('here');
      expect(acts()).toEqual([undefined, { play: 'M' }]);
      expect(again({ play: 'M' }).save).toBeUndefined();
      // Somebody chose otherwise in ordo: that stays until ProPresenter's is another.
      l.song.sections[0]!.slides[1]!.onShow = undefined;
      again({ play: 'M' });
      expect(acts()).toEqual([undefined, undefined]);
      again({ fade: true });
      expect(acts()).toEqual([undefined, { fade: true }]);
      again();
      expect(acts()).toEqual([undefined, undefined]);
    },
  );
  it.each(['keep', 'overwrite'] as const)('is left alone when it is the same (%s)', (how) => {
    for (const d of [SONG, DECK, with_(SONG, {}, { arrangements: {} })]) {
      const l = lib(d);
      const was = l.song;
      expect(l.put(d, how)).toMatchObject({ outcome: 'here' });
      // One from before the hub kept what an import brought.
      delete l.has[0]!.brought;
      expect(l.put(d, how)).toMatchObject({ outcome: 'here' });
      expect(l.song).toBe(was);
    }
  });

  it.each(['keep', 'overwrite'] as const)('is left alone when only ordo changed it (%s)', (how) => {
    for (const d of [SONG, DECK]) {
      const l = lib(d);
      l.edit(d === SONG ? 'saved a wretch' : 'Picnic', 'EDITED');
      const was = l.song;
      expect(l.put(d, how)).toMatchObject({ outcome: 'here', into: was });
      expect(l.has).toHaveLength(1);
    }
  });

  it('keeps the song and adds the imported version as an arrangement, once', () => {
    const l = lib(SONG);
    const [full, short] = l.song.arrangements;
    const next = with_(SONG, { 'Verse 1': ['Amazing grace', 'that saved a soul'] });
    const r = l.put(next, 'keep');
    expect(r.outcome).toBe('arrangement');
    expect(l.shows()).toEqual(WAS);
    expect(l.shows(full!.id)).toEqual(WAS);
    expect(l.shows(short!.id)).toEqual(WAS.slice(0, 3));
    expect(l.song.arrangements.map((a) => a.name)).toEqual([
      'Default',
      'Short',
      'Default (imported 2026-12-28)',
      'Short (imported 2026-12-28)',
    ]);
    expect(l.song.sections.map((s) => s.label)).toEqual([
      'Verse 1',
      'Chorus',
      'Verse 2',
      'Verse 1 (imported)',
    ]);
    expect(l.shows(r.brought.arrangements[0])).toEqual(WAS.map((x) => x.replace('wretch', 'soul')));
    const was = l.song;
    expect(l.put(next, 'keep').outcome).toBe('here');
    delete l.has[0]!.brought;
    expect(l.put(next, 'keep').outcome).toBe('here');
    expect(l.put(SONG, 'keep').outcome).toBe('here');
    expect(l.song).toBe(was);
  });

  it('adds no section that no new arrangement shows', () => {
    const l = lib(SONG);
    const next = with_(SONG, { Bridge: ['Not sung'], 'Verse 2': ['Another verse'] });
    l.put(next, 'keep');
    expect(l.song.sections.map((s) => s.label)).not.toContain('Bridge');
    expect(l.song.arrangements.map((a) => a.name)).toEqual([
      'Default',
      'Short',
      'Default (imported 2026-12-28)',
    ]);
  });

  it('does not show added sections in a song that has no arrangement', () => {
    const l = lib(with_(SONG, {}, { arrangements: {} }));
    l.has[0]!.is = { ...l.song, arrangements: [] };
    const was = l.shows();
    l.put(with_(SONG, { Bridge: ['New'] }, { arrangements: {} }), 'keep');
    expect(l.shows()).toEqual(was);
    expect(l.shows(l.song.arrangements[1]!.id)).toEqual([...was, 'New']);
  });

  it('is found by what it shows where two sections are the same', () => {
    const twice = with_(
      SONG,
      { 'Chorus 2': ['My chains are gone'] },
      {
        arrangements: { Default: ['Verse 1', 'Chorus', 'Verse 2', 'Chorus 2'] },
      },
    );
    const l = lib(twice);
    delete l.has[0]!.brought;
    expect(l.put(twice, 'keep').outcome).toBe('here');
  });

  it('overwrites a song under the ids it had, and in its folder', () => {
    const l = lib(SONG);
    l.has[0]!.is = { ...l.song, folderId: 'f', meta: { ...l.song.meta, tags: ['ours'] } };
    const was = l.song;
    const r = l.put(with_(SONG, { 'Verse 1': ['Amazing grace', 'that saved a soul'] }), 'overwrite');
    expect(r.outcome).toBe('overwritten');
    const ids = (p: Presentation) => [
      p.arrangements.map((a) => a.id),
      p.sections.map((s) => [s.id, s.slides.map((x) => x.id)]),
    ];
    expect(ids(l.song)).toEqual(ids(was));
    expect(l.song).toMatchObject({ folderId: 'f' });
    expect(l.song.meta.tags).toContain('ours');
    expect(l.shows()).toEqual(WAS.map((x) => x.replace('wretch', 'soul')));
  });

  it('overwrites after Keep both, though the file is the same one, and playlists keep a full song', () => {
    const l = lib(SONG);
    const next = with_(SONG, { 'Verse 1': ['Amazing grace', 'that saved a soul'] });
    const added = l.put(next, 'keep').brought.arrangements;
    expect(l.put(next, 'overwrite', (a) => a === added[0]).outcome).toBe('overwritten');
    const now = WAS.map((x) => x.replace('wretch', 'soul'));
    expect(l.shows()).toEqual(now);
    expect(l.shows(added[0])).toEqual(now);
    expect(l.song.sections.map((s) => s.label)).toEqual(['Verse 1', 'Chorus', 'Verse 2']);
    expect(l.song.arrangements).toHaveLength(3);
    expect(l.put(next, 'overwrite', () => true).outcome).toBe('here');
  });

  it('keeps an arrangement made in ordo while a playlist uses it, and says when a section of it is gone', () => {
    const l = lib(SONG);
    const [v1, chorus, v2] = l.song.sections.map((s) => s.id);
    const ours = { id: 'ours', name: 'Youth', sectionIds: [v1!, chorus!, chorus!, v2!] };
    l.has[0]!.is = { ...l.song, arrangements: [...l.song.arrangements, ours] };
    const { 'Verse 2': _, ...sections } = SONG.sections;
    const next = {
      ...SONG,
      sections: { ...sections, Chorus: ['My chains fell off'] },
      arrangements: { Default: ['Verse 1', 'Chorus'] },
    };
    const r = l.put(next, 'overwrite', (a) => a === 'ours');
    expect(r.shortened.map((a) => a.name)).toEqual(['Youth']);
    expect(l.song.arrangements.map((a) => a.name)).toEqual(['Default', 'Youth']);
    expect(l.shows('ours')).toEqual([...WAS.slice(0, 2), 'My chains fell off', 'My chains fell off']);
  });

  it('puts a copy beside a presentation that is not a song, once', () => {
    const l = lib(DECK);
    const was = l.song;
    const next = with_(DECK, { Slides: ['Picnic on Sunday', 'Choir'] });
    const r = l.put(next, 'keep');
    expect(r).toMatchObject({ outcome: 'copy' });
    expect(l.has.map((o) => o.is.title)).toEqual(['Announcements', 'Announcements (imported 2026-12-28)']);
    expect(l.song).toBe(was);
    expect(l.put(next, 'keep').into?.id).toBe(l.has[1]!.is.id);
    expect(l.put(DECK, 'keep').into?.id).toBe(was.id);
    expect(l.has).toHaveLength(2);
    expect(l.put(next, 'overwrite')).toMatchObject({ outcome: 'overwritten', into: { id: was.id } });
  });
});

it('a stage timer starts on the library’s slide for the one of the import', () => {
  const slide = (id: string, notes: string): Slide => ({ id, objects: [], notes });
  const deck = (id: string, ...slides: Slide[]) =>
    ({ id, title: id, sections: [{ id: `${id}s`, slides }] }) as unknown as Presentation;
  const from = deck('new', slide('n1', 'a'), slide('n2', 'b'), slide('n3', 'b'), slide('n4', 'gone'));
  const into = deck('old', slide('o0', 'added'), slide('o1', 'a'), slide('o2', 'b'), slide('o3', 'b'));
  expect(['n1', 'n2', 'n3', 'n4', 'o2', 'x'].map((id) => pro7SlideRef(id, from, into))).toEqual([
    'o1',
    'o2',
    'o3',
    'o3',
    'o2',
    undefined,
  ]);
  const it_ = {
    id: 'i',
    kind: 'presentation' as const,
    presentationId: 'new',
    stageTimer: { lengthMs: 60_000, startSlideId: 'n3' },
  };
  const at = (slideId: string | undefined) =>
    pro7Item(
      it_,
      (d) => ({ ...d, presentationId: 'old' }),
      () => slideId,
    );
  expect(at('o3')).toEqual({
    ...it_,
    presentationId: 'old',
    stageTimer: { lengthMs: 60_000, startSlideId: 'o3' },
  });
  expect(at(undefined)).toEqual({ ...it_, presentationId: 'old', stageTimer: { lengthMs: 60_000 } });
});

describe('a playlist imported again', () => {
  const item = (id: string, more: object = {}) =>
    ({ id, kind: 'presentation', presentationId: `deck-${id}`, ...more }) as Playlist['items'][number];
  const list = (items: Playlist['items'], more: Partial<Playlist> = {}): Playlist => ({
    id: 'p',
    rev: 1,
    name: 'Sunday',
    items,
    ...more,
  });

  it('takes what changed in ProPresenter and keeps what was done to it in ordo', () => {
    const base = list([item('a'), item('b'), item('c')]);
    const stored = list(
      [item('a', { audioMediaId: 'm' }), item('ours'), item('b', { hiddenSlides: ['s'] })],
      {
        rev: 4,
        serviceDate: '2027-01-03',
        serviceTime: '09:30',
      },
    );
    const next = list([item('a', { arrangementId: 'x' }), item('new'), item('b'), item('c')], {
      name: 'Sunday, joint',
    });
    const r = updatedPro7Playlist(stored, next, base);
    expect(r).toMatchObject({ changed: true, lost: false });
    expect(r.playlist).toMatchObject({ name: 'Sunday, joint', rev: 4, serviceTime: '09:30' });
    expect(r.playlist.serviceDate).toBe('2027-01-03');
    expect(r.playlist.items.map((i) => i.id).sort()).toEqual(['a', 'b', 'new', 'ours']);
    expect(r.playlist.items[0]).toMatchObject({ audioMediaId: 'm', arrangementId: 'x' });
    expect(r.playlist.items.find((i) => i.id === 'b')).toMatchObject({ hiddenSlides: ['s'] });
  });

  it('keeps ordo’s where both changed the same thing, and says so', () => {
    const base = list([item('a', { arrangementId: 'was' })]);
    const r = updatedPro7Playlist(
      list([item('a', { arrangementId: 'ours' })]),
      list([item('a', { arrangementId: 'theirs' })]),
      base,
    );
    expect(r.lost).toBe(true);
    expect(r.playlist.items[0]).toMatchObject({ arrangementId: 'ours' });
  });

  it('drops the hidden slides of a deck that is another one now, and keeps the music', () => {
    const other = { presentationId: 'other' };
    const r = updatedPro7Playlist(
      list([item('a', { hiddenSlides: ['s'], audioMediaId: 'm' })]),
      list([item('a', other)]),
      list([item('a')]),
    );
    expect(r.playlist.items[0]).toEqual(item('a', { ...other, audioMediaId: 'm' }));
  });

  it('changes nothing when there is nothing new, and without a base only adds', () => {
    const p = list([item('a')]);
    expect(updatedPro7Playlist({ ...p, rev: 3 }, p, p).changed).toBe(false);
    const stored = list([item('a', { audioMediaId: 'm' })]);
    const r = updatedPro7Playlist(stored, list([item('a'), item('b')]));
    expect(r.playlist.items).toEqual([stored.items[0], item('b')]);
    expect(r.lost).toBe(false);
  });

  it('what was put in a loop here does not come back beside it', () => {
    const loop = {
      id: 'loop',
      kind: 'loop',
      defaultSlideMs: 8000,
      entries: [{ id: 'a', kind: 'presentation', presentationId: 'P' }],
    } as unknown as Playlist['items'][number];
    const r = updatedPro7Playlist(
      list([loop, item('b')]),
      list([item('a', { arrangementId: 'changed' }), item('b')]),
      list([item('a'), item('b')]),
    );
    expect(r.playlist.items.map((i) => i.id)).toEqual(['loop', 'b']);
  });
});
