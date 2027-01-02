import { api } from '@ordo/client';
import {
  dressedSlide,
  isTemplate,
  type Slide,
  type NewItemAccess,
  newId,
  type Presentation,
  templateFrom,
} from '@ordo/domain';
import type { ItemAccess } from '@ordo/protocol';
import { accessTo, hasOwners, mayEdit, teamOf } from '../lib/access.ts';
import { freeName } from '../lib/copyName.ts';
import { matches } from '../lib/deckSearch.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import { toast } from '../state/toasts.ts';
import { refused } from './actions.ts';
import { nameForNextUse, type Reader } from './deckList.ts';
import { goWhereItLands, homeListsNow, landing, looksAtBooth, placeQuery, readerOf } from './homeStore.ts';
import { ordoTemplate } from './ordoTemplates.ts';
import { editHash } from './route.ts';
import { noteUsed } from './templateUse.ts';
import { noteStarted } from './untouched.ts';

/**
 * Deck templates in Decks (design/50): which there are, a deck made from one, and a template made from a deck.
 */

/** Newest change first: what somebody works on now is what the others are told to use. */
export const templatesIn = (all: readonly Presentation[]): Presentation[] =>
  all
    .filter((p) => isTemplate(p) && !p.archived)
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));

export type TemplateGroup = { key: string; name: string; templates: Presentation[] };

/** The church's templates as the page shows them: everyone's, each team's, those of somebody who shared one, and mine alone. */
export function templateGroups(
  lib: Pick<LibraryData, 'presentations' | 'access'>,
  reader: Reader | undefined,
  words = '',
): TemplateGroup[] {
  const list = templatesIn(lib.presentations).filter((p) => !words || matches(p, words));
  if (!hasOwners(lib)) return list.length ? [{ key: 'all', name: 'Your church', templates: list }] : [];
  const groups: TemplateGroup[] = [
    { key: 'everyone', name: 'Everyone', templates: [] },
    ...(reader?.teams ?? []).map((t) => ({ key: t.id, name: t.name, templates: [] })),
    { key: 'booth', name: 'Booth', templates: [] },
    { key: 'shared', name: 'Shared with you', templates: [] },
    { key: 'mine', name: 'Only you', templates: [] },
  ];
  for (const p of list) {
    const a = accessTo(lib, 'presentations', p.id);
    const team = teamOf(a);
    const key = a.everyone
      ? 'everyone'
      : team
        ? team
        : a.mine && !a.shared && !a.booth
          ? 'mine'
          : (a.teams?.[0] ?? 'shared');
    (groups.find((g) => g.key === key) ?? groups.find((g) => g.key === 'shared')!).templates.push(p);
  }
  return groups.filter((g) => g.templates.length);
}

/** Whoever else has a template: for the words over it. */
export function whoUses(a: ItemAccess): string {
  if (a.everyone) return 'Everyone in Decks uses it.';
  const team = teamOf(a);
  if (team) return `Everyone in ${a.owner?.name ?? 'Booth'} uses it.`;
  if (!a.mine || a.shared || a.teams?.length) return 'Other people use it too.';
  return '';
}

/** The names a new item must not have: those of its own kind. */
const taken = (template: boolean) =>
  useLibrary.getState().data.presentations.filter((p) => isTemplate(p) === template);

async function post(p: Presentation, query: URLSearchParams): Promise<Presentation> {
  const q = query.toString();
  const saved = await api<Presentation>(`/presentations${q && `?${q}`}`, { method: 'POST', json: p });
  upsertLocal('presentations', saved);
  return saved;
}

/** Starts a deck from a template: in the open folder or team, named for the coming Sunday, and opened. */
export async function startFrom(t: Presentation, wanted?: string, team?: string): Promise<void> {
  const folderId = landing(homeListsNow(), wanted);
  const { createdAt: _c, updatedAt: _u, folderId: _f, meta, ...rest } = structuredClone(t);
  const { template: _t, ...bare } = meta;
  const query = new URLSearchParams(folderId ? '' : placeQuery(team));
  query.set('copyOf', t.id);
  try {
    const saved = await post(
      {
        ...rest,
        id: newId(),
        rev: 1,
        title: freeName(nameForNextUse(t.title), taken(false)),
        meta: bare,
        archived: false,
        ...(folderId ? { folderId } : {}),
      },
      query,
    );
    goWhereItLands(folderId, team);
    noteUsed(t.id);
    noteStarted(saved.id);
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not start a deck from “${t.title}”: ${refused(e, 'deck')}`, 'error');
  }
}

/** Starts a deck from one of ordo's own: it is made here, and comes from no template of the church. */
export async function startFromOrdo(id: string, wanted?: string, team?: string): Promise<void> {
  const folderId = landing(homeListsNow(), wanted);
  const p = ordoTemplate(id);
  const { template: _t, ...meta } = p.meta;
  try {
    const saved = await post(
      {
        ...p,
        id: newId(),
        meta,
        title: freeName(nameForNextUse(p.title), taken(false)),
        ...(folderId ? { folderId } : {}),
      },
      new URLSearchParams(folderId ? '' : placeQuery(team)),
    );
    goWhereItLands(folderId, team);
    noteUsed(p.id);
    noteStarted(saved.id);
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not make a deck: ${refused(e, 'folder')}`, 'error');
  }
}

/** Who a template is for: everyone to change or to use, its maker alone, or a team (`booth` too), which then owns it. */
export type ForWhom = NewItemAccess | `team:${string}`;
export type WhoChoice = { value: ForWhom; label: string };

export const FOR_ALL: Record<NewItemAccess, string> = {
  edit: 'Everyone in Decks can use and edit it',
  view: 'Everyone in Decks can use it. Only you can change it',
  mine: 'Only you',
};

/** None where nothing belongs to anybody: a hub without accounts, and a PIN. */
export function whoChoices(): WhoChoice[] {
  const s = useSession.getState();
  const reader = readerOf(s);
  if (!hasOwners(useLibrary.getState().data) || !s.me?.person || !reader) return [];
  return [
    ...(['edit', 'view', 'mine'] as const).map((value) => ({ value, label: FOR_ALL[value] })),
    ...reader.teams.map((t): WhoChoice => ({ value: `team:${t.id}`, label: `The team ${t.name}` })),
    ...(reader.booth && !looksAtBooth()
      ? [{ value: 'team:booth' as const, label: 'Booth, for services' }]
      : []),
  ];
}
export const defaultWho = (): NewItemAccess =>
  useLibrary.getState().data.settings.newItems?.templates ?? 'mine';

/** Said where a deck begins, when the church has new ones open to all (design/50 §6); else nothing: it is its maker's. */
export function openToAll(): string {
  const can = useLibrary.getState().data.settings.newItems?.decks;
  return can === 'edit' || can === 'view'
    ? `Everyone in Decks can ${can === 'edit' ? 'edit' : 'view'} new decks. Use Share to change that for one.`
    : '';
}

/** What is said of a template that was just made. */
export function madeWords(title: string, who: ForWhom | undefined): string {
  const for_ =
    who === undefined || who === 'edit'
      ? 'Everyone in Decks can use and edit it.'
      : who === 'view'
        ? 'Everyone in Decks can use it.'
        : who === 'mine'
          ? 'Only you have it, until you share it.'
          : `It belongs to ${whoChoices()
              .find((c) => c.value === who)
              ?.label.replace(/^The team |, for services$/g, '')} now.`;
  return `“${title}” is a template. ${for_}`;
}

/** A choice as the hub is asked for it: the team it is made in, or who else has it. */
export const teamFor = (who: ForWhom | undefined): string | undefined =>
  who?.startsWith('team:') ? who.slice(5) : undefined;
export const accessFor = (who: ForWhom | undefined): NewItemAccess | undefined =>
  who === 'edit' || who === 'view' || who === 'mine' ? who : undefined;

/** Saves deck `p` as a new template. `p` may hold changes its deck does not have: what the window was asked to put right. */
export async function saveTemplate(
  p: Presentation,
  o: { title: string; who?: ForWhom; notes: boolean; hidden: boolean },
): Promise<Presentation | undefined> {
  const t = templateFrom(p, { id: newId(), title: o.title, notes: o.notes, hidden: o.hidden }, newId);
  const query = new URLSearchParams(placeQuery(teamFor(o.who)));
  query.set('copyOf', p.id);
  const access = accessFor(o.who);
  if (access) query.set('for', access);
  try {
    return await post(t, query);
  } catch (e) {
    toast(`Could not save the template: ${refused(e, 'deck')}`, 'error', 8000);
    return undefined;
  }
}

/** A name for the template of deck `p`: the deck's without its date. */
export const templateName = (title: string): string =>
  title
    .replace(/ \([A-Z][a-z]{2} \d{1,2}\)( \d+)?$/, '')
    .replace(/\s*[[(]?(\d{4}|\d{2})[.\-/]\d{1,2}[.\-/]\d{1,2}[\])]?\s*/g, ' ')
    .trim() || title;

/** An empty template, its maker's alone until they share it: a half-finished one is in nobody else's list. */
export async function newTemplate(): Promise<void> {
  const { starterDeck } = await import('./starters.ts');
  const s = starterDeck('blank');
  const own = whoChoices().length > 0;
  try {
    const saved = await post(
      {
        id: newId(),
        rev: 1,
        title: freeName('New template', taken(true)),
        kind: 'slides',
        meta: { tags: [], template: true },
        sections: [{ id: newId(), label: 'Slides', short: 'S', slides: s.slides }],
        arrangements: [],
        archived: false,
        source: { kind: 'manual' },
      },
      new URLSearchParams(own ? { for: 'mine' } : {}),
    );
    openLayoutsOf = saved.id;
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not make a template: ${refused(e, 'deck')}`, 'error');
  }
}
let openLayoutsOf: string | undefined;
/** Once: whether the template that opens now was just made, and so opens on its layouts. */
export function opensOnLayouts(id: string): boolean {
  const yes = openLayoutsOf === id;
  if (yes) openLayoutsOf = undefined;
  return yes;
}

// ---- "Put it back as it was when you opened it" (design/50 §4.3) ----

/** Each template as it was when its editor opened here. */
const opened = new Map<string, Presentation>();
export const noteOpened = (p: Presentation): void => void (opened.has(p.id) || opened.set(p.id, p));
export const forgetOpened = (id: string): void => void opened.delete(id);

type Version = { rev: number; savedBy?: string };
/**
 * The template as it was when it was opened here, when only the person here changed it since; undefined: nothing was changed,
 * or somebody else's work would go too.
 */
export async function asOpened(now: Presentation): Promise<Presentation | undefined> {
  const was = opened.get(now.id);
  if (!was || now.rev <= was.rev || !mayEdit(accessTo(useLibrary.getState().data, 'presentations', now.id)))
    return undefined;
  const since = await api<Version[]>(`/presentations/${now.id}/revisions`)
    .then((v) => v.filter((r) => r.rev > was.rev))
    .catch(() => [] as Version[]);
  const me = useSession.getState().me?.person?.name;
  const savers = new Set(since.map((r) => r.savedBy ?? ''));
  const mine =
    me !== undefined ? [...savers].every((s) => s === me || s === `${me}, phone`) : savers.size === 1;
  return since.length && mine ? was : undefined;
}

export async function putBack(was: Presentation): Promise<void> {
  const now = useLibrary.getState().data.presentations.find((p) => p.id === was.id);
  if (!now) return;
  try {
    const saved = await api<Presentation>(`/presentations/${was.id}`, {
      method: 'PUT',
      json: { ...was, rev: now.rev },
    });
    upsertLocal('presentations', saved);
    forgetOpened(was.id);
  } catch (e) {
    toast(`Could not put “${was.title}” back: ${refused(e, 'deck')}`, 'error', 8000);
  }
}
