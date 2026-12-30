import type { CoreToMain } from './protocol.ts';

/*
 * How the parts of the core speak: `engine.ts` gives each part what it needs to know and to do, and these are what most of
 * them are given.
 */

export type Post = (m: CoreToMain, transfer?: Transferable[]) => void;
export type Log = (level: 'info' | 'warn' | 'error', text: string) => void;
export type Toast = (text: string, kind: 'info' | 'warn' | 'error' | 'ok', ms?: number) => void;
