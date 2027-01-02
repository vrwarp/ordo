export type Route =
  | { name: 'live' }
  | { name: 'library'; tab: 'presentations' | 'media' | 'music' | 'themes' | 'fonts' | 'import' | 'trash' }
  /** The editor. `from`: the page its Back returns to, when it is not the library's list. */
  | { name: 'edit'; id: string; from?: Route }
  /** A presentation's words and slides on a phone; opened from a plan, in the order of that item. */
  | { name: 'view'; id: string; planId?: string; itemId?: string }
  /** `itemId`: the item (or the loop's entry) selected when it opens. */
  | { name: 'plans'; id?: string; itemId?: string }
  | { name: 'settings'; page: string }
  | { name: 'setup' }
  | { name: 'checklist' }
  | { name: 'previews'; id?: string; slideId?: string };

export const SETTINGS_PAGES = [
  'outputs',
  'looks',
  'audio',
  'keys',
  'streamdeck',
  'midi',
  'sections',
  'messages',
  'general',
  'decks',
  'rooms',
  'pins',
  'people',
  'teams',
  'booths',
  'access',
  'backups',
  'diagnostics',
] as const;

/** A part of an address as it was meant; as it is when it was cut or damaged on the way (`%E2%8`), which would throw. */
export function decodePart(p: string): string {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

/** The page the editor was opened from: one part of its address, the other page's own address. */
function editFrom(part: string | undefined): { from?: Route } {
  const from = part ? parseRoute(`#/${part}`) : null;
  return from && ['live', 'library', 'plans', 'previews'].includes(from.name) ? { from } : {};
}

/** Parse a location hash like `#/edit/01H...` into a route. Unknown hashes yield null. */
export function parseRoute(hash: string): Route | null {
  const parts = hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean).map(decodePart);
  const [head, a] = parts;
  switch (head) {
    case undefined:
    case 'live':
      return { name: 'live' };
    case 'library': {
      const tab =
        a === 'media' || a === 'music' || a === 'themes' || a === 'fonts' || a === 'import' || a === 'trash'
          ? a
          : 'presentations';
      return { name: 'library', tab };
    }
    case 'edit':
      return a ? { name: 'edit', id: a, ...editFrom(parts[2]) } : null;
    case 'view':
      return a ? { name: 'view', id: a, ...(parts[3] ? { planId: parts[2], itemId: parts[3] } : {}) } : null;
    case 'plans':
    // Bookmarks and links from when a plan was called a playlist.
    case 'playlists':
      return { name: 'plans', id: a, ...(parts[2] ? { itemId: parts[2] } : {}) };
    case 'settings':
      if (a === 'themes') return { name: 'library', tab: 'themes' };
      return {
        name: 'settings',
        page: a && (SETTINGS_PAGES as readonly string[]).includes(a) ? a : 'outputs',
      };
    case 'setup':
    case 'checklist':
      return { name: 'setup' };
    case 'previews':
      return { name: 'previews', id: a, slideId: parts[2] };
    default:
      return null;
  }
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case 'live':
      return '#/live';
    case 'library':
      return r.tab === 'presentations' ? '#/library' : `#/library/${r.tab}`;
    case 'edit':
      return `#/edit/${[r.id, ...(r.from ? [routeHash(r.from).slice(2)] : [])].map(encodeURIComponent).join('/')}`;
    case 'view':
      return `#/view/${[r.id, ...(r.planId && r.itemId ? [r.planId, r.itemId] : [])].map(encodeURIComponent).join('/')}`;
    case 'plans':
      return r.id
        ? `#/plans/${[r.id, ...(r.itemId ? [r.itemId] : [])].map(encodeURIComponent).join('/')}`
        : '#/plans';
    case 'settings':
      return `#/settings/${r.page}`;
    case 'setup':
      return '#/setup';
    case 'checklist':
      return '#/setup';
    case 'previews':
      return `#/previews${r.id ? `/${encodeURIComponent(r.id)}` : ''}${r.id && r.slideId ? `/${encodeURIComponent(r.slideId)}` : ''}`;
  }
}

/** Settings pages that make sense on an edit-profile device (no outputs, audio devices, keys or backups). */
export const EDIT_PROFILE_SETTINGS: readonly string[] = [
  'looks',
  'messages',
  'general',
  'decks',
  'pins',
  'people',
  'teams',
  'booths',
  'access',
];

/**
 * Routes a role may open on a device of this profile; everything else redirects to the library. An
 * edit-profile device (an iPad) never opens the live view or the checklist, and only the settings pages
 * in EDIT_PROFILE_SETTINGS.
 */
export function allowedForRole(
  r: Route,
  role: 'operate' | 'edit',
  profile: 'full' | 'edit' = 'full',
): boolean {
  if (['library', 'edit', 'view', 'plans', 'previews'].includes(r.name)) return true;
  if (role !== 'operate') return false;
  if (profile === 'full') return true;
  return r.name === 'settings' && EDIT_PROFILE_SETTINGS.includes(r.page);
}

type LibraryTab = Extract<Route, { name: 'library' }>['tab'];

/** The page a route shows, with the props its body takes. */
export type PageChoice =
  | { page: 'library'; props: { tab: LibraryTab } }
  | { page: 'live'; props: Record<string, never> }
  | { page: 'edit'; props: { id: string; from?: Route } }
  | { page: 'words'; props: { id: string } }
  | { page: 'view'; props: { id: string; planId?: string; itemId?: string } }
  | { page: 'plans'; props: { id?: string; itemId?: string } }
  | { page: 'previews'; props: { id?: string; slideId?: string } }
  | { page: 'settings'; props: { page: string } }
  | { page: 'setup'; props: Record<string, never> };

/**
 * pageFor's answer: a page to render, a redirect (with `replace`: no history entry, decided during render so
 * the refused page's chunk is never requested), or nothing.
 */
export type PageDecision = PageChoice | { page: null; redirect: Route; replace: boolean } | { page: null };

const LIBRARY: Route = { name: 'library', tab: 'presentations' };

/**
 * Where a route goes on the compact layout or on a phone (design/28 §2.1, §3.1): Setup and the checklist,
 * every settings page, the live view, the Music, Themes, Fonts and Import tabs and the Previews page without a
 * presentation go to the Library. A phone never opens the canvas editor: the compact layout has the words editor in its
 * place, and the regular one (Safari's "Request Desktop Website") the previews. Null: the route opens as it is.
 */
export function compactRedirect(r: Route, layout: 'compact' | 'regular' = 'compact'): Route | null {
  switch (r.name) {
    case 'settings':
    case 'setup':
    case 'checklist':
    case 'live':
      return LIBRARY;
    case 'library':
      return r.tab === 'music' ||
        r.tab === 'themes' ||
        r.tab === 'fonts' ||
        r.tab === 'import' ||
        r.tab === 'trash'
        ? LIBRARY
        : null;
    case 'previews':
      return r.id ? null : LIBRARY;
    case 'edit':
    case 'view':
      return layout === 'compact' ? null : { name: 'previews', id: r.id };
    case 'plans':
      return null;
  }
}

/**
 * The page for a route (App renders it; design/28 §3.1 "Routes"). On the compact layout, or when `restricted`
 * (a phone on either layout, Safari's "Request Desktop Website" included; the shell adds a capped session),
 * compactRedirect wins and its redirect replaces the history entry; what stays is the Library (Presentations
 * and Media), the plans, a presentation's page and previews, and on the compact layout its words. Otherwise today's rules, unchanged: allowedForRole
 * (a refused route renders nothing and is pushed to the Library), the settings for the operate role only,
 * the live view for the operate role on the full profile only.
 */
export function pageFor(
  r: Route,
  ctx: {
    role: 'operate' | 'edit';
    profile: 'full' | 'edit';
    layout: 'compact' | 'regular';
    restricted: boolean;
  },
): PageDecision {
  if (ctx.layout === 'compact' || ctx.restricted) {
    const target = compactRedirect(r, ctx.layout);
    if (target) return { page: null, redirect: target, replace: true };
  } else if (r.name === 'view')
    // A link from a phone, opened on a computer.
    return { page: null, redirect: { name: 'previews', id: r.id }, replace: true };
  else if (!allowedForRole(r, ctx.role, ctx.profile))
    return { page: null, redirect: LIBRARY, replace: false };
  switch (r.name) {
    case 'live':
      return ctx.role === 'operate' && ctx.profile === 'full' ? { page: 'live', props: {} } : { page: null };
    case 'library':
      return { page: 'library', props: { tab: r.tab } };
    case 'edit':
      return ctx.layout === 'compact'
        ? { page: 'words', props: { id: r.id } }
        : { page: 'edit', props: { id: r.id, from: r.from } };
    case 'view':
      return { page: 'view', props: { id: r.id, planId: r.planId, itemId: r.itemId } };
    case 'plans':
      return { page: 'plans', props: { id: r.id, itemId: r.itemId } };
    case 'settings':
      return ctx.role === 'operate' ? { page: 'settings', props: { page: r.page } } : { page: null };
    case 'setup':
    case 'checklist':
      return { page: 'setup', props: {} };
    case 'previews':
      return { page: 'previews', props: { id: r.id, slideId: r.slideId } };
  }
}

/** Where somebody goes once signed in, when it is not here (`toBand.ts`). */
export const THEN = 'ordo.then';
/** Kept apart from `toBand.ts`: the sign-in page asks it too, and a chunk for the two brought the command palette along. */
export const forBand = (): boolean => globalThis.sessionStorage?.getItem(THEN) === 'band';
