import { castContext, type CastSession } from '../../operator/src/lib/castSender.ts';

/** The laptop's side of the trial: starts the test on the TV and collects what it says, to be copied. */
export const TRIAL_NS = 'urn:x-cast:ordo.trial';

const by = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (s: string) => {
  by('say').textContent = s;
};
const app = by<HTMLInputElement>('app');
const out = by<HTMLTextAreaElement>('out');
const tests = [...document.querySelectorAll<HTMLButtonElement>('button[data-run]')];
let used = '';
let stopped = false;
const RESULTS = 'ordo.trial.results';
out.value = localStorage.getItem(RESULTS) ?? '';
const address = new URL('tv/', location.href).href;
by('address').textContent = address;
by('copyAddress').onclick = () => void navigator.clipboard.writeText(address);
by('copy').onclick = () => void navigator.clipboard.writeText(out.value);
app.value = localStorage.getItem('ordo.trial.app') ?? '';

let session: CastSession | null = null;
by('load').onclick = async () => {
  const id = app.value.trim().toUpperCase();
  if (!/^[0-9A-Z]{8}$/.test(id)) return say('An application ID has eight letters and digits.');
  if (used && used !== id) {
    // Google's library takes one ID for as long as the page lives.
    localStorage.setItem('ordo.trial.app', id);
    location.reload();
    return;
  }
  try {
    say('Loading…');
    const c = await castContext(id);
    localStorage.setItem('ordo.trial.app', id);
    if (used) return say('Ready.');
    used = id;
    for (const b of tests) b.disabled = false;
    say('Ready.');
    let heard = 0;
    let done = true;
    let quiet = false;
    let before = '';
    let latest = '';
    const show = (more = '') => {
      out.value = before + latest + more;
      out.scrollTop = out.scrollHeight;
      localStorage.setItem(RESULTS, out.value);
    };
    const finish = (note: string) => {
      if (done) return;
      done = true;
      show(`\n${note}`);
      say('The TV stopped. That can be the result: copy it.');
    };
    /** Hears a TV out: one just started, or one that went on while this page was reloaded. */
    const listen = () => {
      session = c.getCurrentSession();
      heard = Date.now();
      done = false;
      quiet = false;
      session?.addMessageListener(TRIAL_NS, (_ns, m) => {
        const r = JSON.parse(m) as { run?: string; doing?: string; text: string };
        if (done || !r.text) return;
        heard = Date.now();
        quiet = false;
        latest = `TEST: ${tests.find((b) => b.dataset.run === r.run)?.textContent}\n${r.text}`;
        show();
        if (r.text.endsWith('\nEND')) done = true;
        say(done ? 'Done. Copy the results.' : `${r.doing ?? ''}…`);
      });
    };
    c.addEventListener('sessionstatechanged', (e) => {
      if (e.sessionState === 'SESSION_ENDED') finish(`${stopped ? 'STOPPED' : 'THE TV STOPPED'} HERE`);
      if (e.sessionState === 'SESSION_RESUMED') {
        const test = out.value.lastIndexOf('TEST: ');
        before = out.value.slice(0, Math.max(0, test));
        latest = out.value.slice(Math.max(0, test));
        listen();
        void session?.sendMessage(TRIAL_NS, {});
      }
    });
    setInterval(() => {
      // Only a note: the TV may be heard again.
      if (done || quiet || Date.now() - heard < 30_000) return;
      quiet = true;
      show(`\nNOTHING HEARD FROM THE TV SINCE ${new Date(heard).toLocaleTimeString()}`);
      say('The TV says nothing. If it froze, that is the result: copy it.');
    }, 1000);
    for (const b of tests)
      b.onclick = async () => {
        try {
          // Each test has a TV of its own: what one leaves would weigh on the next.
          if (c.getCurrentSession()) {
            done = true;
            c.getCurrentSession()?.endSession(true);
            for (let i = 0; i < 30 && c.getCurrentSession(); i++)
              await new Promise((r) => setTimeout(r, 100));
          }
          await c.requestSession();
          stopped = false;
          before = out.value ? `${out.value}\n\n` : '';
          latest = `TEST: ${b.textContent}`;
          listen();
          show();
          say('The test is starting on the TV…');
          // The laptop stays awake to hear it, where the browser allows that.
          void navigator.wakeLock?.request('screen').catch(() => {});
          await session?.sendMessage(TRIAL_NS, { run: b.dataset.run });
        } catch (e) {
          done = true;
          say(
            e === 'cancel'
              ? ''
              : `The TV did not start it (${String((e as { code?: string }).code ?? e)}). Try again; if it stays so, restart the Chromecast.`,
          );
        }
      };
  } catch (e) {
    say(`${(e as Error).message} Use Chrome or Edge on a computer.`);
  }
};
by('stop').onclick = () => {
  stopped = true;
  session?.endSession(true);
};
by('clear').onclick = () => {
  out.value = '';
  localStorage.removeItem(RESULTS);
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session) void navigator.wakeLock?.request('screen').catch(() => {});
});
