import { mergePlans, type Plan } from '@ordo/domain';
import { keyLetter } from '../views/editor/editorKeys.ts';
import { same } from './jsonEqual.ts';

type Step = { before: Plan; after: Plan; key?: string; at: number };

const LIMIT = 100;
/** Changes of one field (typing, a stepper) this close together are one step. */
const TOGETHER_MS = 800;

const content = ({ rev: _r, ...p }: Plan & { updatedAt?: unknown }) => ({ ...p, updatedAt: undefined });

/**
 * What was done to a plan on this page, to take back and do again. A step is taken back out of the plan as it
 * is now, so that what another computer changed since then stays.
 */
export class PlanUndo {
  private past: Step[] = [];
  private future: Step[] = [];

  /** `key`: the field that was changed; a change without one is always a step of its own. */
  push(before: Plan, after: Plan, key?: string, at = Date.now()): void {
    if (same(content(before), content(after))) return;
    const last = this.past.at(-1);
    if (key && last?.key === key && !this.future.length && at - last.at < TOGETHER_MS) {
      this.past[this.past.length - 1] = { ...last, after, at };
      return;
    }
    this.past = [...this.past, { before, after, key, at }].slice(-LIMIT);
    this.future = [];
  }

  /** The plan without the last step; undefined when there is none. */
  undo(now: Plan): Plan | undefined {
    const step = this.past.pop();
    if (!step) return undefined;
    this.future.push(step);
    return mergePlans(step.after, step.before, now).merged;
  }

  redo(now: Plan): Plan | undefined {
    const step = this.future.pop();
    if (!step) return undefined;
    this.past.push({ ...step, key: undefined });
    return mergePlans(step.before, step.after, now).merged;
  }
}

/** Ctrl+Z or ⌘Z; with Shift, or Ctrl+Y, again. */
export function undoKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
): 'undo' | 'redo' | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return undefined;
  const k = keyLetter(e);
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  return k === 'y' && !e.shiftKey ? 'redo' : undefined;
}
