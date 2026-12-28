import type { ReactNode } from 'react';
import { report, type TestId, titleOf, useJournal, type Verdict } from './journal.ts';

export const WORD: Record<Verdict, string> = { yes: 'Works', partly: 'Partly', no: 'Does not work' };

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="steps">{children}</ol>;
}

/** What this test found so far, the newest first. */
export function Found({ id }: { id: TestId }) {
  const list = useJournal().results[id];
  if (!list?.length) return null;
  return (
    <section className="found">
      <h2>Found so far</h2>
      <ul>
        {[...list].reverse().map((r) => (
          <li key={r.at} data-verdict={r.verdict}>
            <b>{WORD[r.verdict]}</b> {r.text} <time>{new Date(r.at).toLocaleString()}</time>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** For what only a person can see. */
export function Say({ id, yes, no }: { id: TestId; yes: string; no: string }) {
  return (
    <div className="row">
      <button type="button" onClick={() => report(id, 'yes', yes)}>
        {yes}
      </button>
      <button type="button" className="quiet" onClick={() => report(id, 'no', no)}>
        {no}
      </button>
    </div>
  );
}

export function Page({ id, why, children }: { id: TestId; why: string; children: ReactNode }) {
  return (
    <main>
      <a className="back" href="#">
        All tests
      </a>
      <h1>{titleOf(id)}</h1>
      <p className="why">{why}</p>
      {children}
      <Found id={id} />
    </main>
  );
}
