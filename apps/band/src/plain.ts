/**
 * Starts that did not last (TURN-7): the iPad ends an app that takes too much, without a word, so the app counts its
 * own starts. After two that ended within ten seconds it starts plainly, until the evening or until somebody asks for
 * everything again.
 */
const KEY = 'ordo.band.starts';
const LASTED_MS = 10_000;
const PLAIN_HOURS = 6;
type Starts = { fails: number; open: boolean; plain?: number };

const read = (): Starts => {
  try {
    return { fails: 0, open: false, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { fails: 0, open: false };
  }
};
const write = (s: Starts) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Without a memory it cannot count, and starts as always.
  }
};

let plain = false;
export const isPlain = () => plain;
export function countStart(): void {
  const was = read();
  // Closed by its owner, a page says so; one that was ended does not.
  const fails = was.open ? was.fails + 1 : was.fails;
  const till = was.plain ?? 0;
  plain = fails >= 2 || till > Date.now();
  let s: Starts = {
    fails,
    open: true,
    ...(plain ? { plain: fails >= 2 ? Date.now() + PLAIN_HOURS * 3600_000 : till } : {}),
  };
  write(s);
  const lasted = () => {
    s = { ...s, fails: 0, open: false };
    write(s);
  };
  setTimeout(lasted, LASTED_MS);
  addEventListener('pagehide', () => write({ ...s, open: false }));
}
export function startFully(): void {
  addEventListener('pagehide', () => localStorage.removeItem(KEY));
  location.reload();
}
