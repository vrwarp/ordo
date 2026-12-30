/**
 * Who hears of which library change, on a hub that checks access (design/34 §6, "library.delta"). A change goes to each
 * session socket as its person may have it, in the app the socket belongs to: with what the item is to them (`access`),
 * as a deletion to whoever just lost it, and not at all, not even its id, to everyone else. The rule is `levelOf` (access.ts)
 * over the grants the library put on the change, so the live process needs no records and asks nobody.
 *
 * Closed when unknown: a deck, folder, media item or job that comes without its grants goes to nobody.
 *
 * One batch costs one stringify of each item (two of the outputs, whose links only operators get), then one buffer per
 * distinct result, shared by every socket that gets it: sixty people looking on cost no more than one.
 */
import type { Font, Output, Presentation } from '@ordo/domain';
import { type OrdoApp, PROTOCOL_VERSION } from '@ordo/protocol';
import { accessOf, levelOf, mayBooth, mayDecks, onlyLooks, type Viewer, withoutNotes } from './access.ts';
import type { Change } from './library.ts';
import { settingFor } from './librarysettings.ts';

/** What one session socket hears of: whose it is, in which app, and with the outputs' links or without. */
export type Audience = {
  viewer: Viewer;
  app: OrdoApp;
  tokens: boolean;
  /** The same for every socket that hears the same. */
  key: string;
};

/**
 * `said` is what the socket's hello says; absent, Booth (a window from before there were two apps). Someone who may not
 * open that app hears what the other one lists: what they say never opens anything.
 */
export function audienceOf(viewer: Viewer, said: OrdoApp | undefined, tokens: boolean): Audience {
  const app =
    said === 'decks' ? (mayDecks(viewer) ? 'decks' : 'booth') : mayBooth(viewer) ? 'booth' : 'decks';
  return { viewer, app, tokens, key: JSON.stringify([viewer, app, tokens]) };
}

/** What one audience hears of a change: the item (`access` as JSON, when it has one), that it is gone, or nothing. */
type Heard = { access?: string; bare?: boolean } | 'gone' | undefined;

function heard(c: Change, a: Audience): Heard {
  const v = a.viewer;
  if (v.kind === 'none') return undefined;
  const plain = c.deleted ? 'gone' : {};
  switch (c.kind) {
    case 'presentation':
    case 'folder':
    case 'media':
    case 'job': {
      const access = accessOf(v, c.grants, a.app);
      if (c.accessOnly && JSON.stringify(access) === JSON.stringify(accessOf(v, c.was, a.app)))
        return undefined;
      if (access && !c.deleted)
        return { access: JSON.stringify(access), bare: c.kind === 'presentation' && onlyLooks(v, c.grants) };
      return access || levelOf(v, c.was, a.app) ? 'gone' : undefined;
    }
    // A face a deck brought along goes where the deck goes; the library's own go to everyone.
    case 'font':
      if (!c.grants && !(c.entity as Font | undefined)?.scope) return plain;
      if (levelOf(v, c.grants, a.app)) return c.accessOnly && levelOf(v, c.was, a.app) ? undefined : plain;
      return levelOf(v, c.was, a.app) ? 'gone' : undefined;
    case 'playlist':
      return mayBooth(v) ? plain : undefined;
    case 'settings':
      return settingFor(c.id as Parameters<typeof settingFor>[0], c.entity ?? true, v) === undefined
        ? undefined
        : plain;
    case 'theme':
      return plain;
    default:
      return undefined;
  }
}

const holdsTokens = (c: Change): boolean =>
  c.kind === 'settings' && c.id === 'outputs' && Array.isArray(c.entity);

/** The messages of one batch, made as they are asked for. */
export class AudienceFrames {
  private readonly changes: readonly Change[];
  /** Each change without its closing brace, as an operator gets it and without the outputs' links. */
  private readonly items = new Map<string, Buffer>();
  private readonly byAudience = new Map<string, Buffer | undefined>();
  private readonly byResult = new Map<string, Buffer>();

  constructor(changes: readonly Change[]) {
    this.changes = changes;
  }

  /** The `library.delta` for one audience; undefined when the batch has nothing for it. */
  for(a: Audience): Buffer | undefined {
    if (this.byAudience.has(a.key)) return this.byAudience.get(a.key);
    const all = this.changes.map((c) => heard(c, a));
    let frame: Buffer | undefined;
    if (all.some((x) => x !== undefined)) {
      const result = `${a.tokens}\n${all.map((x) => (x === undefined ? '' : x === 'gone' ? '-' : `${x.bare ? '~' : '+'}${x.access ?? ''}`)).join('\n')}`;
      frame = this.byResult.get(result);
      if (!frame) this.byResult.set(result, (frame = this.assemble(all, a.tokens)));
    }
    this.byAudience.set(a.key, frame);
    return frame;
  }

  private assemble(all: Heard[], tokens: boolean): Buffer {
    const parts: Buffer[] = [Buffer.from(`{"t":"library.delta","v":${PROTOCOL_VERSION},"changes":[`)];
    let first = true;
    all.forEach((x, i) => {
      if (x === undefined) return;
      const c = this.changes[i]!;
      if (!first) parts.push(COMMA);
      first = false;
      if (x === 'gone')
        parts.push(Buffer.from(JSON.stringify({ kind: c.kind, id: c.id, rev: c.rev, deleted: true })));
      else parts.push(this.item(i, tokens, x.bare), x.access ? Buffer.from(`,"access":${x.access}}`) : CLOSE);
    });
    parts.push(END);
    return Buffer.concat(parts);
  }

  /** `bare`: a deck without its slides' notes (`onlyLooks`). */
  private item(i: number, tokens: boolean, bare = false): Buffer {
    const c = this.changes[i]!;
    const strip = !tokens && holdsTokens(c);
    const key = `${i}${strip ? '-' : ''}${bare ? '~' : ''}`;
    let b = this.items.get(key);
    if (!b) {
      const entity = strip
        ? (c.entity as Output[]).map(({ token: _t, ...o }) => o)
        : bare && c.entity
          ? withoutNotes(c.entity as Presentation)
          : c.entity;
      // Named one by one: what each side granted stays in the hub.
      const text = JSON.stringify({ kind: c.kind, id: c.id, rev: c.rev, entity });
      this.items.set(key, (b = Buffer.from(text.slice(0, -1))));
    }
    return b;
  }
}
const COMMA = Buffer.from(',');
const CLOSE = Buffer.from('}');
const END = Buffer.from(']}');
