/** Settings, their versions, and output tokens. Library process. */
import {
  type NewItemAccess,
  type NewItemSettings,
  type Look,
  type MusicPlaylist,
  newId,
  type Output,
  mergeById,
} from '@ordo/domain';
import { SETTINGS_BODY, type Settings, type SettingsKey } from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeTx } from './db.ts';
import { badRequest, conflict, forbidden, gone, notFound } from './errors.ts';
import { newToken, SETTINGS_KEYS, settingsFor, stripTokens } from './librarysettings.ts';
import { mayBooth } from './access.ts';
import { checkSharedMedia, savedByName } from './enforce.ts';
import { validate } from './validate.ts';
import { logAccess } from './accesslog.ts';
import type { LibraryKit } from './libraryKit.ts';
import { params, roomFor, routeFn, sessionRole, type LibraryApiCtx } from './routeKit.ts';

/** Two people gave the sound to two screens: whoever saves last says which one plays it. */
const oneAudioMaster = (mine: Output[], merged: Output[]): Output[] => {
  const chosen = mine.find((o) => o.audioMaster)?.id;
  return merged.filter((o) => o.audioMaster).length > 1 && chosen !== undefined
    ? merged.map((o) => ({ ...o, audioMaster: o.id === chosen }))
    : merged;
};
const NEW_ITEM_WORDS: Record<NewItemAccess, string> = {
  edit: 'everyone can edit',
  view: 'everyone can view',
  mine: 'only who made it',
};
/** `PATCH /settings/:key`: the document the change was made from, and with the change; checked as the key's own body. */
const SettingsChange = z.object({ base: z.unknown(), value: z.unknown() }).strict();

export function registerSettingsRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });
  const { by } = kit;

  route('GET', '/settings', 'decks', 'view', 'filtered', async (req) => {
    const s = settingsFor(lib.getSettings(roomFor(lib, req.raw)), req.viewer);
    return sessionRole(req.principal) === 'operate' ? s : stripTokens(s);
  });
  route('GET', '/settings/:key', 'decks', 'view', 'filtered', async (req) => {
    const key = params(req).key as SettingsKey;
    if (!SETTINGS_KEYS.includes(key)) throw notFound(`Unknown setting ${key}`);
    // What is Booth's reads as it is out of the box for whoever has no Booth, as in the snapshot.
    const v = mayBooth(req.viewer)
      ? lib.getSetting(key, roomFor(lib, req.raw))
      : settingsFor(lib.getSettings(), req.viewer)[key];
    return key === 'outputs' && sessionRole(req.principal) !== 'operate'
      ? (v as Output[]).map(({ token: _t, ...o }) => o)
      : v;
  });
  const settingsKey = (req: FastifyRequest): SettingsKey => {
    const key = params(req).key as SettingsKey;
    if (!SETTINGS_KEYS.includes(key)) throw notFound(`Unknown setting ${key}`);
    return key;
  };
  /** Checks a settings document as whoever sends it may save it, and saves it. */
  const saveSetting = (req: FastifyRequest, key: SettingsKey, sent: unknown) => {
    if (
      (key === 'guests' || key === 'newItems') &&
      hub.cfg.accounts.on &&
      !(req.principal?.kind === 'session' && req.principal.person?.admin === true)
    )
      throw forbidden(
        key === 'guests'
          ? 'Only an admin can change Guest Decks access.'
          : 'Only an admin can change who has what people make.',
      );
    if (key === 'newItems' && hub.cfg.accounts.on) {
      const { templates, decks } = sent as NewItemSettings;
      logAccess(lib.db, {
        by: req.principal,
        ip: req.ip,
        what: 'new_items',
        about: `new templates: ${NEW_ITEM_WORDS[templates]}; new decks: ${NEW_ITEM_WORDS[decks]}`,
      });
    }
    const room = roomFor(lib, req.raw);
    let value = sent as Settings[SettingsKey];
    if (key === 'outputs') {
      if (!Array.isArray(value)) throw badRequest('outputs must be an array');
      const cur = new Map(lib.getSetting('outputs', room).map((o) => [o.id, o]));
      // Tokens are only changed by rotation; new outputs get a fresh one.
      value = (value as Output[]).map((o) => ({
        ...o,
        id: o.id || newId(),
        token: cur.get(o.id)?.token ?? newToken(),
      }));
      const ids = new Set<string>();
      for (const o of value as Output[]) {
        if (ids.has(o.id)) throw badRequest(`Two screens in the list are the same one (${o.name})`);
        ids.add(o.id);
      }
      assertOneAudioMaster(value as Output[]);
    }
    checkSharedMedia(lib, req.viewer, value, lib.getSetting(key, room));
    return lib.putSetting(key, value, by(req), room);
  };
  route('PUT', '/settings/:key', 'operate', 'full', 'none', async (req) => {
    const key = settingsKey(req);
    return saveSetting(req, key, validate(SETTINGS_BODY[key], req.body, key));
  });
  // From Decks' own page, for an admin who has no Booth.
  route('PUT', '/new-items', 'admin', 'full', 'none', async (req) =>
    saveSetting(req, 'newItems', validate(SETTINGS_BODY.newItems, req.body, 'newItems')),
  );
  // What the pages send (design/39 step 0): the document as it was when the change was made, and with the change. Only
  // the change goes in, so two people who save different things in one document both keep theirs.
  route('PATCH', '/settings/:key', 'operate', 'full', 'none', async (req) => {
    const key = settingsKey(req);
    const { base, value } = validate(SettingsChange, req.body);
    const [was, is] = [base, value].map((v) => validate(SETTINGS_BODY[key], v, key));
    return writeTx(lib.db, () => {
      const now = lib.getSetting(key, roomFor(lib, req.raw));
      const next = mergeById<unknown>(was, is, now);
      return saveSetting(
        req,
        key,
        key === 'outputs' ? oneAudioMaster(is as Output[], next as Output[]) : next,
      );
    });
  });
  route('GET', '/settings/:key/revisions', 'operate', 'full', 'none', async (req) =>
    savedByName(req.viewer, lib.settingsHistory.list(settingsKey(req), roomFor(lib, req.raw))),
  );
  route('POST', '/settings/:key/restore/:rev', 'operate', 'full', 'none', async (req) => {
    const key = settingsKey(req);
    const room = roomFor(lib, req.raw);
    return writeTx(lib.db, () => {
      let value: unknown = lib.settingsHistory.revision(
        key,
        Number(params(req).rev),
        lib.getSetting(key, room),
        room,
      );
      const there = (id: string | undefined) => !id || !!lib.media.get(id);
      if (key === 'looks') {
        const old = (value as Look[]).map(({ holdingMediaId, ...l }) =>
          there(holdingMediaId) && holdingMediaId ? { ...l, holdingMediaId } : l,
        );
        // A look made since that a screen uses stays.
        const used = new Set(lib.allOutputs().map((o) => o.lookId));
        const ids = new Set(old.map((l) => l.id));
        value = [...old, ...lib.getSetting('looks').filter((l) => used.has(l.id) && !ids.has(l.id))];
      } else if (key === 'outputs') {
        const looks = new Set(lib.getSetting('looks').map((l) => l.id));
        const lost = (value as Output[]).find((o) => !looks.has(o.lookId));
        if (lost)
          throw conflict(
            `“${lost.name}” had a look that was deleted since. Restore an earlier version of the looks first.`,
          );
      } else if (key === 'music') {
        value = (value as MusicPlaylist[]).map((l) => ({
          ...l,
          songs: l.songs.filter((s) => there(s.mediaId)),
        }));
      } else if (key === 'general') {
        const { logoMediaId, defaultThemeId, ...g } = value as Settings['general'];
        value = {
          ...g,
          ...(logoMediaId && there(logoMediaId) ? { logoMediaId } : {}),
          ...(defaultThemeId && lib.themes.get(defaultThemeId) ? { defaultThemeId } : {}),
        };
      }
      return saveSetting(req, key, value);
    });
  });
  route('POST', '/outputs/:id/token/rotate', 'operate', 'full', 'none', async (req) => {
    const id = params(req).id!;
    const room = roomFor(lib, req.raw);
    const outputs = lib.getSetting('outputs', room);
    const o = outputs.find((x) => x.id === id);
    if (!o) throw gone('screen');
    const next = { ...o, token: newToken() };
    lib.putSetting(
      'outputs',
      outputs.map((x) => (x.id === id ? next : x)),
      undefined,
      room,
    );
    hub.disconnectOutput(id, 'token-rotated');
    hub.log.info({ output: id }, 'output token rotated');
    return next;
  });
}

/**
 * Exactly one output window plays audio (design/18): the hub accepts `media.ended` only from it, so the
 * outputs list must name exactly one audio master, and it must be an output (not the stage) that is enabled.
 */
export function assertOneAudioMaster(
  outputs: Pick<Output, 'kind' | 'audioMaster' | 'enabled' | 'name'>[],
): void {
  const masters = outputs.filter((o) => o.audioMaster);
  if (masters.length !== 1)
    throw badRequest(
      masters.length === 0
        ? 'One screen has to play the sound; none is set.'
        : `Only one screen can play the sound; ${masters.length} are set (${masters.map((m) => m.name).join(', ')}).`,
      'audio_master',
    );
  const m = masters[0]!;
  if (m.kind === 'stage') throw badRequest('The stage screen cannot play the sound.', 'audio_master');
  if (m.enabled === false)
    throw badRequest(
      `${m.name} plays the sound but is turned off. Turn it on, or choose another screen for the sound.`,
      'audio_master',
    );
}
