/**
 * The words someone called right (spelling/spelling.ts) are names, more often than not. In Decks they are each person's
 * own, and leave the computer with the rest of what is theirs (design/33 §3.3); Booth and a PIN keep today's.
 */
import type { TextObject } from '@ordo/domain';
import type { AuthMeRes, MePerson } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIndexedDb, web } from './fakeBrowser.ts';

/** Dictionaries that know no word at all. */
class NoWords extends EventTarget {
  postMessage(q: { id: number; words?: string[] }): void {
    queueMicrotask(() =>
      this.dispatchEvent(new MessageEvent('message', { data: { id: q.id, bad: q.words ?? [] } })),
    );
  }
}
const person = (id: string) => ({ id, name: id, decks: true, booth: 'none' }) as MePerson;
const me = (o: Partial<AuthMeRes>) => ({ role: null, accounts: { google: true }, ...o }) as AuthMeRes;
const box = { id: 't', type: 'text', text: 'Wanjiku Okafor', style: {} } as unknown as TextObject;

let local = web();
beforeEach(() => {
  local = web();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', web());
  vi.stubGlobal('indexedDB', fakeIndexedDb(new Map()));
  vi.stubGlobal('Worker', NoWords);
});
afterEach(() => vi.unstubAllGlobals());

/** A page that `m` has opened, and what it marks as wrong. */
async function page(app: 'booth' | 'decks', m: AuthMeRes) {
  vi.resetModules();
  const session = await import('../src/state/session.ts');
  const spelling = await import('../src/spelling/spelling.ts');
  const { forgetCopies } = await import('../src/state/copies.ts');
  session.startApp(app);
  session.useSession.setState({ status: 'ready', me: m });
  await spelling.checkAll([box]);
  return { ...session, ...spelling, forgetCopies, wrong: () => spelling.mistakesOf(box).map((w) => w.word) };
}

describe('words that are right', () => {
  it('in Decks are each person’s own', async () => {
    const maria = await page('decks', me({ person: person('maria') }));
    maria.keepWord('Wanjiku');
    expect(maria.wrong()).toEqual(['Okafor']);
    expect((await page('decks', me({ person: person('ben') }))).wrong()).toEqual(['Wanjiku', 'Okafor']);
    expect((await page('decks', me({ person: person('maria') }))).wrong()).toEqual(['Okafor']);
    expect(local.getItem('ordo.words')).toBeNull();
  });

  it('are read again when somebody else is on the page', async () => {
    const p = await page('decks', me({ person: person('maria') }));
    p.keepWord('Wanjiku');
    p.useSession.setState({ me: me({ person: person('ben') }) });
    expect(p.wrong()).toEqual(['Wanjiku', 'Okafor']);
    p.keepWord('Okafor');
    expect(JSON.parse(local.getItem('ordo.words:ben')!)).toEqual(['Okafor']);
    expect(JSON.parse(local.getItem('ordo.words:maria')!)).toEqual(['Wanjiku']);
  });

  it('go when she signs out, and wait with her drafts when her sign-in ended by itself', async () => {
    const p = await page('decks', me({ person: person('maria') }));
    p.keepWord('Wanjiku');
    await p.forgetCopies({ scope: 'maria', service: false, keepDrafts: true });
    expect(local.getItem('ordo.words:maria')).not.toBeNull();
    await p.forgetCopies({ scope: 'maria', service: false });
    expect(local.getItem('ordo.words:maria')).toBeNull();
  });

  it('in Booth and with a PIN are those of this computer, as before', async () => {
    local.setItem('ordo.words', '["Wanjiku"]');
    const booth = await page('booth', me({ role: 'edit', person: person('maria') }));
    expect(booth.wrong()).toEqual(['Okafor']);
    booth.keepWord('Okafor');
    expect(JSON.parse(local.getItem('ordo.words')!)).toEqual(['Wanjiku', 'Okafor']);
    await booth.forgetCopies({ scope: '', service: true });
    expect((await page('decks', me({ role: 'edit' }))).wrong()).toEqual([]);
  });
});
