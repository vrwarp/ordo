import { LOOK_MAIN, LOOK_STAGE } from '@ordo/domain';
import type { Settings } from '@ordo/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The settings documents the hub was sent, in order. */
const puts: { key: string; base: unknown; value: unknown }[] = [];
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (path: string, init: { json: { base: unknown; value: unknown } }) => {
    puts.push({ key: path.split('/').at(-1)!, ...init.json });
    return init.json.value;
  }),
}));

const { emptyLibrary } = await import('../src/core/libraryStore.ts');
const { useLibrary } = await import('../src/state/library.ts');
const {
  resetSettingsDraftsForTests,
  saveScreensDraft,
  saveSettingsFields,
  setSettingsDraft,
  useSettingsDraftStore,
} = await import('../src/state/settingsDrafts.ts');

const settings = () => useLibrary.getState().data.settings;
const ids = (list: unknown) => (list as { id: string }[]).map((x) => x.id);

beforeEach(() => {
  puts.length = 0;
  resetSettingsDraftsForTests();
  const data = emptyLibrary();
  const outputs = [{ id: 'o1', name: 'Audience 1', lookId: LOOK_MAIN.id }] as unknown as Settings['outputs'];
  useLibrary.setState({
    data: { ...data, settings: { ...data.settings, looks: [LOOK_MAIN, LOOK_STAGE], outputs } },
  });
});

describe('settings documents', () => {
  it('saves one field at once and leaves the open draft of the page unsaved', async () => {
    setSettingsDraft('general', (g) => ({ ...g, venueName: 'Grace Chapel' }));
    await saveSettingsFields('general', { defaultThemeId: 't2' });
    expect(puts).toHaveLength(1);
    expect(puts[0]!.value).toMatchObject({ defaultThemeId: 't2' });
    expect(puts[0]!.base).toEqual(emptyLibrary().settings.general);
    expect((puts[0]!.value as Settings['general']).venueName).not.toBe('Grace Chapel');
    expect(useSettingsDraftStore.getState().entries.general?.draft).toMatchObject({
      venueName: 'Grace Chapel',
      defaultThemeId: 't2',
    });
  });

  it('saves a new look before the screen that uses it, and drops a used look after its screen', async () => {
    setSettingsDraft('looks', [{ ...LOOK_MAIN, id: 'new', name: 'New' }, LOOK_STAGE]);
    setSettingsDraft('outputs', (o) => o.map((x) => ({ ...x, lookId: 'new' })));
    expect(await saveScreensDraft()).toBe(true);
    expect(puts.map((p) => p.key)).toEqual(['looks', 'outputs', 'looks']);
    expect(ids(puts[0]!.value)).toEqual(['new', LOOK_STAGE.id, LOOK_MAIN.id]);
    expect(ids(puts[2]!.value)).toEqual(['new', LOOK_STAGE.id]);
    expect(ids(settings().looks)).toEqual(['new', LOOK_STAGE.id]);
    expect(useSettingsDraftStore.getState().entries).toEqual({});
  });
});
