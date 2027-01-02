/**
 * A pretend Google Drive for the browser tests (design/48 §7): what Ordo's pages ask Google for, answered at Google's own
 * addresses, so the hub's policy is held against them as it would be. The two libraries are small ones with the calls that
 * ordo makes; the picker is a page in a frame, as Google's is, with a button for each file.
 */
import type { Page } from '@playwright/test';

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  /** What Google hands over; `large`: over Google's limit for a conversion. */
  data?: Buffer;
  large?: boolean;
};
export const SLIDES = 'application/vnd.google-apps.presentation';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const TOKEN = 'pretend-token';

const SIGN_IN = `window.google = window.google || {};
google.accounts = { oauth2: {
  hasGrantedAllScopes: (a, s) => a.scope === s,
  initTokenClient: (o) => ({ requestAccessToken() {
    window.pretendAsked = { client: o.client_id, scope: o.scope, prompt: o.prompt, hint: o.login_hint, click: navigator.userActivation.isActive };
    const how = window.pretendSignIn || 'yes';
    setTimeout(() => how === 'closed' ? o.error_callback({ type: 'popup_closed' })
      : how === 'no' ? o.callback({ error: 'access_denied' })
      : o.callback({ access_token: '${TOKEN}', scope: o.scope }), 20);
  } }),
} };`;
const LOADER = `window.gapi = { load(name, o) {
  const s = document.createElement('script');
  s.src = 'https://apis.google.com/_/scs/abc-static/_/js/' + name + '.js';
  s.onload = o.callback; s.onerror = o.onerror;
  document.head.append(s);
} };`;
const PICKER = `window.google = window.google || {};
(() => {
  const chain = (o) => new Proxy(o, { get: (t, k) => k in t ? t[k] : (...a) => { (t.set = t.set || {})[k] = a; return chain(t); } });
  google.picker = {
    DocsView: function () { return chain({}); },
    DocsViewMode: { LIST: 'list' }, Feature: { MULTISELECT_ENABLED: 'several', SUPPORT_DRIVES: 'drives' },
    PickerBuilder: function () {
      let tell; const views = [], features = [], set = {};
      const b = {
        setDeveloperKey: (v) => (set.key = v, b), setAppId: (v) => (set.app = v, b), setOAuthToken: (v) => (set.token = v, b),
        setOrigin: (v) => (set.origin = v, b), addView: (v) => (views.push(v.set), b), enableFeature: (v) => (features.push(v), b),
        setCallback: (f) => (tell = f, b),
        build: () => {
          window.pretendPicker = { ...set, features, views };
          const f = document.createElement('iframe');
          f.title = 'Google picker'; f.className = 'pretend-picker';
          // Around it what Google puts there, which the page's own styles fit to a phone.
          const box = document.createElement('div'), inner = document.createElement('div');
          box.className = 'picker picker-dialog'; inner.className = 'picker picker-dialog-content';
          f.classList.add('picker-dialog-frame');
          const w = Math.min(innerWidth, 1052), h = Math.max(480, Math.min(650, innerHeight * 0.7));
          box.style.cssText = 'position:absolute;z-index:1001;background:#fff;left:' + (innerWidth - w) / 2 + 'px;top:' + Math.max(0, (innerHeight - h) / 2) + 'px';
          inner.style.cssText = 'width:' + w + 'px;height:' + h + 'px';
          f.style.cssText = 'display:block;min-width:100%;width:1px;height:100%;border:0';
          inner.append(f); box.append(inner);
          f.src = 'https://docs.google.com/picker?key=' + set.key;
          const hear = (e) => { if (e.source === f.contentWindow) tell(e.data); };
          addEventListener('message', hear);
          return { setVisible: (on) => on ? document.body.append(box) : box.remove(), dispose: () => removeEventListener('message', hear) };
        },
      };
      return b;
    },
  };
})();`;

/** Everything Google answers. The page's own policy refuses what it does not let in: `refusals` has it. */
export async function pretendDrive(page: Page, files: DriveFile[]) {
  const asked: { url: string; token?: string }[] = [];
  /** What the picker's page was told of where it is shown (Google checks its key by it). */
  const referrers: (string | undefined)[] = [];
  const refusals: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) refusals.push(m.text());
  });
  const script = (body: string) => ({ contentType: 'text/javascript', body });
  await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill(script(SIGN_IN)));
  await page.route('https://apis.google.com/js/api.js', (r) => r.fulfill(script(LOADER)));
  await page.route('https://apis.google.com/_/scs/**', (r) => r.fulfill(script(PICKER)));
  await page.route('https://docs.google.com/picker**', async (r) => {
    referrers.push(r.request().headers().referer);
    const docs = files.map(({ id, name, mimeType }) => ({ id, name, mimeType }));
    await r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<title>Pick</title><body style="font:16px sans-serif">${docs
        .map((d) => `<label style="display:block"><input type=checkbox value="${d.id}">${d.name}</label>`)
        .join(
          '',
        )}<input type=search aria-label="Search in Drive"><button id=ok>Select</button><button id=no>Cancel</button>
<script>const docs = ${JSON.stringify(docs)};
ok.onclick = () => parent.postMessage({ action: 'picked', docs: docs.filter((d) => document.querySelector('[value="' + d.id + '"]').checked) }, '*');
no.onclick = () => parent.postMessage({ action: 'cancel' }, '*');</script>`,
    });
  });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await page.route('https://www.googleapis.com/drive/v3/files/**', async (r) => {
    const url = r.request().url();
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    asked.push({ url, token: r.request().headers().authorization });
    const f = files.find((x) => url.includes(`/files/${x.id}`));
    if (f?.large || !f?.data)
      return r.fulfill({
        status: f ? 403 : 404,
        headers: cors,
        json: { error: { errors: [{ reason: f ? 'exportSizeLimitExceeded' : 'notFound' }] } },
      });
    return r.fulfill({ status: 200, headers: cors, contentType: PPTX, body: f.data });
  });
  const picker = page.frameLocator('.pretend-picker');
  return {
    asked,
    refusals,
    referrers,
    picker,
    /** Choose these in the picker. */
    async choose(...names: string[]) {
      for (const n of names) await picker.getByLabel(n, { exact: true }).check();
      await picker.getByRole('button', { name: 'Select' }).click();
    },
  };
}
