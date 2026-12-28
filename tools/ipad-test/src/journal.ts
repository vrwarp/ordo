import { useSyncExternalStore } from 'react';

/** What was found, kept on this iPad only. localStorage: it is written at once, also when the page is about to go. */
export type TestId =
  | 'home'
  | 'signin'
  | 'pedal'
  | 'awake'
  | 'sleep'
  | 'offline'
  | 'follow'
  | 'pdf'
  | 'read'
  | 'notify';
export type Verdict = 'yes' | 'partly' | 'no';
export type Result = { verdict: Verdict; text: string; at: number };
type Kept = {
  name: string;
  version: string;
  results: Partial<Record<TestId, Result[]>>;
  log: { at: number; text: string }[];
};

const KEY = 'ipad-test';
const LOG_MAX = 300;
const RESULTS_MAX = 12;
const fresh = (): Kept => ({ name: '', version: '', results: {}, log: [] });

function load(): Kept {
  try {
    return { ...fresh(), ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept>) };
  } catch {
    return fresh();
  }
}
let kept = load();
const subs = new Set<() => void>();

function save(next: Kept): void {
  kept = next;
  put(KEY, next);
  for (const f of subs) f();
}

export const useJournal = (): Kept =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => kept,
  );

export const setAbout = (about: Partial<Pick<Kept, 'name' | 'version'>>): void => save({ ...kept, ...about });
export const note = (text: string): void =>
  save({ ...kept, log: [...kept.log, { at: Date.now(), text }].slice(-LOG_MAX) });

/** `same`: it takes the place of the last one, as a test that is still running does. */
export function report(id: TestId, verdict: Verdict, text: string, same = false): void {
  const before = kept.results[id] ?? [];
  const list = [...(same ? before.slice(0, -1) : before), { verdict, text, at: Date.now() }];
  save({ ...kept, results: { ...kept.results, [id]: list.slice(-RESULTS_MAX) } });
}

export const latest = (id: TestId): Result | undefined => kept.results[id]?.at(-1);
export const forgetAll = (): void => save({ ...fresh(), name: kept.name, version: kept.version });

/** A small thing of a test that has to outlive the page. */
export function put(key: string, value: unknown): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // full, or refused: the tests go on, and the page says that nothing is kept (`Setup`)
  }
}
export function get<T>(key: string): T | undefined {
  try {
    const v = localStorage.getItem(key);
    return v === null ? undefined : (JSON.parse(v) as T);
  } catch {
    return undefined;
  }
}

const TITLES: Record<TestId, string> = {
  home: 'Opened from the Home Screen',
  signin: 'Sign-in copied to the Home Screen app',
  pedal: 'Pedal',
  awake: 'Screen stays on',
  sleep: 'Sleep and wake',
  offline: 'Opens without a network',
  follow: 'Follows another device',
  pdf: 'Long PDF',
  read: 'Reading at the stand',
  notify: 'A notification opens the app',
};
export const titleOf = (id: TestId): string => TITLES[id];

const when = (at: number) => new Date(at).toLocaleString();
export function asText(k: Kept): string {
  const lines = [
    `ordo iPad test: ${k.name || 'no name'}, iPadOS ${k.version || 'not given'}`,
    navigator.userAgent,
    '',
  ];
  for (const id of Object.keys(TITLES) as TestId[]) {
    const list = k.results[id];
    if (!list?.length) lines.push(`- ${TITLES[id]}: not tried`);
    for (const r of list ?? [])
      lines.push(`- ${TITLES[id]}: ${r.verdict.toUpperCase()}. ${r.text} (${when(r.at)})`);
  }
  lines.push('', 'What happened:', ...k.log.map((l) => `${when(l.at)}  ${l.text}`));
  return lines.join('\n');
}
