/** What waits for the hub and people are told of: the end of a service and its record go by themselves. */
export const isWork = (w: { kind: string }): boolean => w.kind !== 'ended' && w.kind !== 'record';
