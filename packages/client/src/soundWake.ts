let shared: AudioContext | undefined;

/**
 * Where a page's pair codes are said and heard (`soundTalk.ts`). To be called in the press itself: a browser lets no page
 * make a sound that was not asked for, and the rest is only loaded then.
 */
export function wakeSound(): AudioContext {
  shared ??= new AudioContext();
  void shared.resume().catch(() => undefined);
  return shared;
}
