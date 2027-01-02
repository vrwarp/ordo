/**
 * Google's own file picker (design/48), as far as it is used here: a sign-in window of Google's gives this page a token
 * for the files that are chosen and for no others (`drive.file`), and Google's page in a frame shows what there is.
 *
 * Both libraries come from Google, who allow no other copy, and only on a hub where the picker is set up: the hub's policy
 * lets them in nowhere else. They are loaded ahead (`warmPicker`), as a browser opens Google's window only right after a
 * click.
 */
import type { MeDrive } from '@ordo/protocol';

const LOADER = 'https://apis.google.com/js/api.js';
const SIGN_IN = 'https://accounts.google.com/gsi/client';
/** The files somebody opens with this app, one by one. Google counts it as not sensitive. */
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const LOAD_MS = 15_000;

export const NO_LIBRARY = 'Google Drive could not be loaded. Check the internet connection and try again.';
const NO_WINDOW =
  'The browser held back Google’s window. Click the button again, or allow pop-ups for this page.';
const NO_SIGN_IN = 'Google did not let ordo open your files. Try again.';
const NOT_ALLOWED = 'ordo can only open files from Google Drive if you allow it in Google’s window.';

/** A file as Google's picker names it. */
export type PickedFile = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  /** Google's proof that this person has a link to an older shared file. */
  resourceKey?: string;
};
export type Picked = { files: PickedFile[]; token: string };

type TokenAnswer = { access_token?: string; error?: string };
type TokenClient = { requestAccessToken(): void };
type View = {
  setMimeTypes(types: string): View;
  setIncludeFolders(on: boolean): View;
  setParent(id: string): View;
  setOwnedByMe(on: boolean): View;
  setStarred(on: boolean): View;
  setEnableDrives(on: boolean): View;
  setMode(mode: unknown): View;
  /** Google calls it deprecated and names nothing in its place: it may go. */
  setLabel?(label: string): View;
};
type Picker = { setVisible(on: boolean): void; dispose(): void };
type Builder = {
  setDeveloperKey(key: string): Builder;
  setAppId(id: string): Builder;
  setOAuthToken(token: string): Builder;
  setOrigin(origin: string): Builder;
  addView(view: View): Builder;
  enableFeature(feature: unknown): Builder;
  setCallback(fn: (answer: { action?: string; docs?: PickedFile[] }) => void): Builder;
  build(): Picker;
};
type Google = {
  accounts?: {
    oauth2: {
      initTokenClient(o: {
        client_id: string;
        scope: string;
        login_hint?: string;
        prompt?: string;
        callback(answer: TokenAnswer): void;
        error_callback(e: { type?: string }): void;
      }): TokenClient;
      hasGrantedAllScopes(answer: TokenAnswer, scope: string): boolean;
    };
  };
  picker?: {
    PickerBuilder: new () => Builder;
    DocsView: new () => View;
    DocsViewMode: { LIST: unknown };
    Feature: { MULTISELECT_ENABLED: unknown; SUPPORT_DRIVES: unknown };
  };
};
type Win = {
  google?: Google;
  gapi?: { load(name: string, o: { callback(): void; onerror(): void }): void };
};
const win = () => window as unknown as Win;

function script(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const end = (ok: boolean) => {
      clearTimeout(late);
      if (ok) return resolve();
      s.remove();
      reject(new Error(NO_LIBRARY));
    };
    const late = setTimeout(() => end(false), LOAD_MS);
    s.src = src;
    s.onload = () => end(true);
    s.onerror = () => end(false);
    document.head.append(s);
  });
}

type Libraries = { signIn: NonNullable<Google['accounts']>['oauth2']; picker: NonNullable<Google['picker']> };
let loading: Promise<Libraries> | undefined;
/** Once they are there: what a click may use without waiting. */
let loaded: Libraries | undefined;

/** Loads Google's two libraries, once; after a failure the next call tries again. */
export function warmPicker(): Promise<Libraries> {
  loading ??= (async () => {
    await Promise.all([
      script(SIGN_IN),
      script(LOADER).then(
        () =>
          new Promise<void>((resolve, reject) => {
            const fail = () => reject(new Error(NO_LIBRARY));
            const gapi = win().gapi;
            if (!gapi) return fail();
            const late = setTimeout(fail, LOAD_MS);
            gapi.load('picker', {
              callback: () => {
                clearTimeout(late);
                resolve();
              },
              onerror: fail,
            });
          }),
      ),
    ]);
    const signIn = win().google?.accounts?.oauth2;
    const picker = win().google?.picker;
    if (!signIn || !picker) throw new Error(NO_LIBRARY);
    loaded = { signIn, picker };
    return loaded;
  })();
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}

/**
 * Google's window, for a token. It is asked for at every use and kept nowhere: on a computer that many people use, the
 * next one would otherwise find the files of the one before. `undefined`: the person closed the window.
 */
function askToken(
  lib: Libraries,
  me: MeDrive,
  email: string | undefined,
  off: AbortSignal,
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    // A window that was closed is not always noticed: the next click takes its place.
    off.addEventListener('abort', () => resolve(undefined), { once: true });
    lib.signIn
      .initTokenClient({
        client_id: me.clientId,
        scope: SCOPE,
        // The person signed in here is most likely who they are at Google. Under a PIN Google asks which account.
        ...(email ? { login_hint: email, prompt: '' } : { prompt: 'select_account' }),
        callback: (a) => {
          if (a.access_token && lib.signIn.hasGrantedAllScopes(a, SCOPE)) resolve(a.access_token);
          else reject(new Error(a.access_token || a.error === 'access_denied' ? NOT_ALLOWED : NO_SIGN_IN));
        },
        error_callback: (e) => {
          if (e.type === 'popup_closed') resolve(undefined);
          else reject(new Error(e.type === 'popup_failed_to_open' ? NO_WINDOW : NO_SIGN_IN));
        },
      })
      .requestAccessToken();
  });
}

/** Google's picker over the page. `undefined`: closed without a choice. */
function show(
  lib: Libraries,
  me: MeDrive,
  token: string,
  o: { types: readonly string[]; several: boolean },
  off: AbortSignal,
): Promise<PickedFile[] | undefined> {
  return new Promise((resolve, reject) => {
    const { picker: g } = lib;
    // Without thumbnails: ordo may not see what was not chosen, so Google would show empty frames.
    const view = (label: string) => {
      const v = new g.DocsView().setMimeTypes(o.types.join(',')).setMode(g.DocsViewMode.LIST);
      v.setLabel?.(label);
      return v;
    };
    const b = new g.PickerBuilder()
      .setDeveloperKey(me.key)
      .setAppId(me.appId)
      .setOAuthToken(token)
      .setOrigin(location.origin)
      // No folders: only files that can be imported, as Google sorts them, the last changed first.
      .addView(view('Recent'))
      .addView(view('My Drive').setIncludeFolders(true).setParent('root'))
      .addView(view('Shared with me').setIncludeFolders(true).setOwnedByMe(false))
      .addView(view('Starred').setIncludeFolders(true).setStarred(true))
      .addView(view('Shared drives').setIncludeFolders(true).setEnableDrives(true))
      .enableFeature(g.Feature.SUPPORT_DRIVES)
      .setCallback((a) => {
        if (a.action === 'picked') end(() => resolve(a.docs ?? []));
        else if (a.action === 'cancel') end(() => resolve(undefined));
        else if (a.action === 'error') end(() => reject(new Error(NO_SIGN_IN)));
      });
    if (o.several) b.enableFeature(g.Feature.MULTISELECT_ENABLED);
    const p = b.build();
    let over = false;
    function end(settle: () => void) {
      if (over) return;
      over = true;
      p.setVisible(false);
      p.dispose();
      settle();
    }
    off.addEventListener('abort', () => end(() => resolve(undefined)), { once: true });
    p.setVisible(true);
  });
}

let last: AbortController | undefined;

/**
 * Files chosen in Google's picker, and the token that opens them. Must run in a click. A second call ends the one before.
 * `onOpen`: Google's picker lies over the page from now on.
 */
export async function pickFromDrive(
  me: MeDrive,
  o: { types: readonly string[]; several: boolean; email?: string; onOpen?: () => void },
): Promise<Picked | undefined> {
  last?.abort();
  const mine = new AbortController();
  last = mine;
  // Asked at once when it can be: after a wait the browser no longer counts the click.
  const lib = loaded ?? (await warmPicker());
  if (mine.signal.aborted) return undefined;
  const token = await askToken(lib, me, o.email, mine.signal);
  if (!token || mine.signal.aborted) return undefined;
  o.onOpen?.();
  const files = await show(lib, me, token, o, mine.signal);
  return files?.length ? { files, token } : undefined;
}

/** Closes Google's window and picker: who opened them is gone from the page. */
export const closePicker = (): void => last?.abort();
