import { api, DEMO } from '@ordo/client';
import { useEffect, useState } from 'react';
import { journalFlushNow, markBypassBeforeUnload } from '../state/draftJournal.ts';
import { thisApp } from '../state/session.ts';
import { toast } from '../state/toasts.ts';

/** What the demo's VM host answers (apps/demo/src/vm-host.ts `choose`, vm-people.ts). */
export type DemoWho = {
  who: string;
  /** Signed out, or locked. */
  out: boolean;
  people: { id: string; name: string; about: string }[];
  pin: string;
};

/** Whom a visitor may be in this app; null in the simple demo, which has no accounts. Undefined: not told (yet). */
export function useDemoWho(): DemoWho | null | undefined {
  const [w, setW] = useState<DemoWho | null>();
  useEffect(() => {
    if (!DEMO) return;
    let on = true;
    api<DemoWho>('/demo/people')
      .then((r) => on && setW(Array.isArray(r?.people) ? r : null))
      .catch(() => on && setW(null));
    return () => {
      on = false;
    };
  }, []);
  return w;
}

/**
 * The demo has sample people instead of Google (docs/design/34-accounts-and-access.md §8.1): in the demo dialog, and on the
 * sign-in page after signing out. Being someone else loads the page again, as signing in does; unsaved work stays with
 * whose it was.
 */
export function DemoPeople({ signedOut = false }: { signedOut?: boolean }) {
  const w = useDemoWho();
  const [busy, setBusy] = useState<string>();
  if (!w) return null;
  const be = async (id: string) => {
    setBusy(id);
    try {
      await journalFlushNow();
      await api('/demo/person', { method: 'POST', json: { id } });
      // The machine is saved first when this tab runs it, so the load takes seconds and not a start of the machine.
      const vm = (globalThis as { __ordoVm?: { checkpoint(force?: boolean): Promise<boolean> } | null })
        .__ordoVm;
      await vm?.checkpoint(true);
      markBypassBeforeUnload();
      location.hash = '';
      location.reload();
    } catch (e) {
      setBusy(undefined);
      toast(`Couldn’t switch account: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };
  return (
    <div className="col" style={{ gap: 8 }} data-demo-people>
      <div style={{ fontWeight: 600 }}>
        {signedOut ? 'Sign in as' : `Signed in to ${thisApp() === 'decks' ? 'Decks' : 'Booth'} as`}
      </div>
      <div className="col" style={{ gap: 6 }}>
        {w.people.map((p) => {
          const here = p.id === w.who && !w.out;
          return (
            <button
              key={p.id}
              type="button"
              className="row"
              style={{ justifyContent: 'space-between', textAlign: 'start', gap: 12, padding: '8px 12px' }}
              data-demo-person={p.id}
              aria-pressed={here}
              disabled={here || !!busy}
              onClick={() => void be(p.id)}
            >
              <span className="col" style={{ gap: 2 }}>
                <b>{p.name}</b>
                <span className="small muted">{p.about}</span>
              </span>
              <span className="small muted">{here ? 'You' : busy === p.id ? 'Signing in…' : ''}</span>
            </button>
          );
        })}
      </div>
      <p className="small muted" style={{ margin: 0, lineHeight: 1.5 }}>
        These are sample accounts. On your church’s own hub, everyone signs in with their Google account.
      </p>
    </div>
  );
}
