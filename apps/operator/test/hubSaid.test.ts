import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { barWord, viewWords, workWords } from '../src/components/HubSaid.tsx';
import { askWhenSavesDiffer, hubSaid, SAID_AFTER_MS } from '../src/state/hubSaid.ts';
import { useLive } from '../src/state/live.ts';
import { removeUnsaved, type UnsavedItem, upsertUnsaved } from '../src/state/unsaved.ts';

/** What Decks says of its connection (design/31 §4.2). */
describe('what Decks says of its connection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useLive.setState({ look: '0:1', hubConnected: true, hubAnswers: undefined, hubRefused: undefined });
  });
  afterEach(() => {
    useLive.setState({ look: undefined, hubConnected: false, hubAnswers: undefined, hubRefused: undefined });
    vi.useRealTimers();
  });

  it('says nothing of a hub that is back within three seconds', () => {
    useLive.setState({ hubConnected: false, hubAnswers: false });
    vi.advanceTimersByTime(SAID_AFTER_MS - 1);
    expect(hubSaid()).toBeUndefined();
    useLive.setState({ hubConnected: true, hubAnswers: undefined });
    vi.advanceTimersByTime(60_000);
    expect(hubSaid()).toBeUndefined();
  });

  it('tells a hub that only lost its socket from one that does not answer, and waits until it knows', () => {
    useLive.setState({ hubConnected: false });
    vi.advanceTimersByTime(SAID_AFTER_MS);
    expect(hubSaid()).toBeUndefined();
    useLive.setState({ hubAnswers: true });
    expect(hubSaid()).toBe('paused');
    useLive.setState({ hubAnswers: false });
    expect(hubSaid()).toBe('offline');
    useLive.setState({ hubConnected: true, hubAnswers: undefined });
    expect(hubSaid()).toBeUndefined();
  });

  it('leaves it to the sign-in when the hub refuses the session, and says nothing before the core runs', () => {
    useLive.setState({ hubConnected: false, hubAnswers: false, hubRefused: 'unauthorized' });
    vi.advanceTimersByTime(SAID_AFTER_MS);
    expect(hubSaid()).toBeUndefined();
    useLive.setState({ look: undefined, hubRefused: undefined });
    vi.advanceTimersByTime(SAID_AFTER_MS);
    expect(hubSaid()).toBeUndefined();
  });

  it('never says that something is saved while it is not', () => {
    for (const said of ['paused', 'offline', undefined] as const)
      for (const unsaved of ['some', 'phone'] as const)
        expect(workWords(said, unsaved)).not.toMatch(/Everything/);
    expect(barWord('offline', 'some')).toBe('Offline · Not saved yet');
    expect(barWord('offline', 'phone')).toBe('Offline');
  });

  it('says nothing of saving or editing to somebody who can only look', () => {
    for (const said of ['paused', 'offline', undefined] as const)
      expect(viewWords(said)).not.toMatch(/sav|your (work|changes)|edit/i);
  });

  it('has the hub asked when a save went otherwise than the last answer says', () => {
    const ask = vi.fn();
    const off = askWhenSavesDiffer(ask);
    const it = (saving: boolean) =>
      upsertUnsaved({ key: 'pres:a', kind: 'presentation', id: 'a', saving } as unknown as UnsavedItem);
    const save = (ok: boolean) => {
      it(true);
      if (ok) removeUnsaved('pres:a');
      else it(false);
    };
    save(false);
    expect(ask).toHaveBeenCalledTimes(0); // the socket is up
    useLive.setState({ hubConnected: false, hubAnswers: true });
    save(true);
    expect(ask).toHaveBeenCalledTimes(0);
    save(false);
    expect(ask).toHaveBeenCalledTimes(1);
    useLive.setState({ hubAnswers: false });
    save(false);
    expect(ask).toHaveBeenCalledTimes(1);
    save(true);
    expect(ask).toHaveBeenCalledTimes(2);
    off();
    removeUnsaved('pres:a');
  });
});
