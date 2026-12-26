import { useEffect, useState } from 'react';
import { ask } from './dialogs.ts';
import { followFileNews, newsOk, undoNews, useFileNews } from './fileNews.ts';
import { fileNewsWords } from './shareRules.ts';

const SHOWN = 3;

/** Whoever may edit a deck may share and move it without asking; its owner reads here what they did, and can undo it. */
export function FileNewsLines() {
  const news = useFileNews((s) => s.news);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(followFileNews, []);
  if (!news.length) return null;
  const run = (what: Promise<void>) => {
    setBusy(true);
    void what.finally(() => setBusy(false));
  };
  const shown = all ? news : news.slice(0, SHOWN);
  return (
    <div className="decks-news" data-file-news>
      {shown.map((n) => (
        <div key={`${n.kind} ${n.id} ${n.about}`} className="banner" role="status">
          <span className="grow">{fileNewsWords(n)}</span>
          {n.undo && (
            <button type="button" disabled={busy} onClick={() => run(undoNews(n))}>
              {n.left ? `Move it to ${n.left.name} too` : 'Undo'}
            </button>
          )}
          <button
            type="button"
            onClick={() => ask({ do: 'share', what: n.kind === 'folder' ? 'folder' : 'deck', id: n.id })}
          >
            See who has it
          </button>
          <button type="button" className="primary" disabled={busy} onClick={() => run(newsOk([n]))}>
            OK
          </button>
        </div>
      ))}
      {news.length > SHOWN && (
        <div className="row">
          {!all && (
            <button type="button" className="share-link" onClick={() => setAll(true)}>
              Show {news.length - SHOWN} more
            </button>
          )}
          <button type="button" className="share-link" disabled={busy} onClick={() => run(newsOk(news))}>
            OK to all {news.length}
          </button>
        </div>
      )}
    </div>
  );
}
