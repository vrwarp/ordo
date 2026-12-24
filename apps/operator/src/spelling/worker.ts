import nspell from 'nspell';
import gbAff from '../../node_modules/dictionary-en-gb/index.aff?url&no-inline';
import gbDic from '../../node_modules/dictionary-en-gb/index.dic?url&no-inline';
import usAff from '../../node_modules/dictionary-en/index.aff?url&no-inline';
import usDic from '../../node_modules/dictionary-en/index.dic?url&no-inline';
import { CHURCH_WORDS } from './churchWords.ts';

// Files of their own, never inlined: the hub's content policy lets a page fetch only from the hub.
/** The spelling dictionaries, out of the page's way: they come with the app, so no word leaves the computer. */
export type SpellAsk = { id: number; words?: readonly string[]; suggest?: string };
export type SpellAnswer = { id: number; bad?: string[]; suggestions?: string[]; failed?: true };

const text = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.text();
};

const load = async () => {
  const [ua, ud, ga, gd] = await Promise.all([usAff, usDic, gbAff, gbDic].map(text));
  // A word either English knows is right: a church writes "Savior" or "Saviour".
  const us = nspell(ua!, ud!);
  us.personal(CHURCH_WORDS.join('\n'));
  return [us, nspell(ga!, gd!)] as const;
};
let dictionaries: ReturnType<typeof load> | undefined;

self.addEventListener('message', async (e: MessageEvent<SpellAsk>) => {
  const { id, words, suggest } = e.data;
  const answer = (a: Omit<SpellAnswer, 'id'>) => self.postMessage({ id, ...a } satisfies SpellAnswer);
  try {
    dictionaries ??= load();
    const [us, gb] = await dictionaries;
    if (words) answer({ bad: words.filter((w) => !us.correct(w) && !gb.correct(w)) });
    else if (suggest) {
      const found = [...new Set([...us.suggest(suggest), ...gb.suggest(suggest)])];
      answer({ suggestions: found.slice(0, 6) });
    }
  } catch {
    dictionaries = undefined;
    answer({ failed: true });
  }
});
