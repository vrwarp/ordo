import { api } from '@ordo/client';
import { useEffect, useState } from 'react';
import { errorText } from '../state/toasts.ts';

type Credits = {
  credits: { id: string; name: string; by: 'esv' | 'apiBible'; notice: string[] }[];
  problem?: string;
};

/**
 * The copyright page Crossway and API.Bible ask for (design/31 W12): the notice of each translation the church's
 * keys give, and none for a service without a key.
 */
export function CopyrightPage() {
  const [got, setGot] = useState<Credits>();
  const [failed, setFailed] = useState('');
  useEffect(() => {
    api<Credits>('/bible/credits').then(setGot, (e) => setFailed(errorText(e)));
  }, []);
  const problem = failed || got?.problem;
  return (
    <div className="decks-copyright">
      <h1>Bible copyright</h1>
      {problem && (
        <div className="banner" role="alert">
          {problem}
        </div>
      )}
      {!got && !failed && <p className="muted">Loading…</p>}
      {got && !got.credits.length && !problem && (
        <p className="muted">No Bible translations are set up in ordo.</p>
      )}
      {got?.credits.map((c) => (
        <section key={c.id} data-bible-credit={c.id}>
          <h2>
            {c.name} ({c.id})
          </h2>
          {c.notice.map((t) => (
            <p key={t}>{t}</p>
          ))}
          {!c.notice.length && (
            <p className="muted">API.Bible didn’t provide a copyright notice for this translation.</p>
          )}
          {c.by === 'esv' ? (
            <a href="https://www.esv.org" target="_blank" rel="noreferrer">
              esv.org
            </a>
          ) : (
            <a href="https://api.bible" target="_blank" rel="noreferrer">
              Bible text from API.Bible
            </a>
          )}
        </section>
      ))}
    </div>
  );
}
