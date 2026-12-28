import type { BusEndpoint } from '@ordo/client';
import type { FallbackMessage } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { PeerSet } from './bus.ts';

function booth() {
  let say: (m: FallbackMessage) => void = () => undefined;
  const heard: string[] = [];
  let open = true;
  const ep: BusEndpoint = {
    kind: 'port',
    post: (m) => void heard.push(m.t),
    onMessage: (fn) => {
      say = fn;
      return () => undefined;
    },
    alive: () => open,
    close: () => {
      open = false;
    },
  };
  return { ep, heard, say: (m: object) => say({ v: 1, ...m } as FallbackMessage) };
}
const HELLO = { t: 'fallback.hello', seq: 1, operatorMs: 0 };
const LEADS = { t: 'fallback.hub', hubUp: false };
const IDLE = { t: 'fallback.hub', hubUp: true };

describe('an iPad that is paired with the laptop and its spare', () => {
  it('stays with the one it follows, whatever the other says, until that one is silent', () => {
    let now = 0;
    const set = new PeerSet(() => now);
    const got: string[] = [];
    set.onMessage((m) => got.push(m.t));
    const [one, two] = [booth(), booth()];
    set.add('one', one.ep);
    set.add('two', two.ep);
    one.say(HELLO);
    two.say(IDLE);
    two.say({ t: 'live.state' });
    expect(got).toEqual(['fallback.hello']);
    set.post({ t: 'fallback.ready', v: 1, outputId: 's', appliedSeq: 0 });
    expect([one.heard, two.heard]).toEqual([['fallback.ready'], []]);

    // The laptop dies; its spare goes on with the service.
    now = 6000;
    two.say(IDLE);
    expect(got).toHaveLength(1);
    two.say(HELLO);
    expect(got).toHaveLength(2);
    set.post({ t: 'fallback.ready', v: 1, outputId: 's', appliedSeq: 0 });
    expect(two.heard).toEqual(['fallback.ready']);
  });

  it('changes over when the one it follows lets go and the other leads', () => {
    const set = new PeerSet(() => 0);
    const got: string[] = [];
    set.onMessage((m) => got.push(m.t));
    const [one, two] = [booth(), booth()];
    set.add('one', one.ep);
    set.add('two', two.ep);
    one.say(LEADS);
    one.say(IDLE);
    two.say(HELLO);
    expect(got).toEqual(['fallback.hub', 'fallback.hub', 'fallback.hello']);
  });
});
