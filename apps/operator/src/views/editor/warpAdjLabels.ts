import type { TextWarp } from '@ordo/domain';
import { clampWarp } from '@ordo/renderer/clamp/warp.ts';
import { WARP_ADJ, type WarpAdjSpec } from './warpAdj.gen.ts';

/*
 * The bend editor's adjust labels and bounds (design-editor-tools §3.1, track W). Labels are hand-written per
 * adjust (`warpAdj.test.ts` checks that every adjust of the 40 has one); bounds come from `warpAdj.gen.ts`
 * (generated from the XML). Polar angles (Arch up/down, Circle, Button and their Pour forms) read "Angle" in
 * degrees; every other value reads as a percent of its range's unit (100,000ths).
 */

/** The second value of the two-adjust bends, by preset (the first is the Pour forms' angle or the waves' bend). */
const SECOND: Readonly<Record<string, string>> = {
  textArchUpPour: 'Thickness',
  textArchDownPour: 'Thickness',
  textCirclePour: 'Thickness',
  textButtonPour: 'Thickness',
  textWave1: 'Spread',
  textWave2: 'Spread',
  textWave4: 'Spread',
  textDoubleWave1: 'Spread',
};

/** The adjust rows of a preset (empty for a name not among the 40). */
export function warpAdjSpecs(preset: string): readonly WarpAdjSpec[] {
  return Object.hasOwn(WARP_ADJ, preset) ? WARP_ADJ[preset]! : [];
}

/** The human label of a preset's adjust value. */
export function warpAdjLabel(preset: string, name: string): string {
  const spec = warpAdjSpecs(preset).find((a) => a.name === name);
  if (!spec) return 'Bend amount';
  if (spec.unit === 'angle') return 'Angle';
  if (name === 'adj2' && SECOND[preset]) return SECOND[preset]!;
  return 'Bend amount';
}

/** A stored value as the slider shows it: degrees for an angle, else a percent (one decimal at most). */
export function displayValue(spec: WarpAdjSpec, v: number): number {
  return spec.unit === 'angle' ? Math.round(v / 60_000) : Math.round(v / 100) / 10;
}

/** A slider's value back to the stored unit, clamped to the adjust's bounds. */
export function fromDisplay(spec: WarpAdjSpec, d: number): number {
  const v = spec.unit === 'angle' ? Math.round(d * 60_000) : Math.round(d * 1000);
  return clampTo(spec, v);
}

function clampTo(spec: WarpAdjSpec, v: number): number {
  if (!Number.isFinite(v)) return spec.def;
  return Math.max(spec.min, Math.min(spec.max, v));
}

/** A preset's default for adjust `name` (the XML's avLst), or 0 for a name it does not have. */
export function adjDefault(preset: string, name: string): number {
  return warpAdjSpecs(preset).find((a) => a.name === name)?.def ?? 0;
}

/** The value a warp draws with for adjust `name`: its stored value, else the preset's default. */
export function adjOf(w: TextWarp, name: string): number {
  return w.adj?.find(([n]) => n === name)?.[1] ?? adjDefault(w.preset, name);
}

/**
 * A warp as the bend editor writes it: each adjust value kept to its preset's bounds (a value that is not a finite
 * number takes the default), names the preset does not have dropped, then the renderer's `clampWarp` (the schema,
 * ±21,600,000, at most 4 pairs) as the last line. Undefined for anything that is no warp. Never throws.
 */
export function clampWarpAdj(w: TextWarp | undefined): TextWarp | undefined {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return undefined;
  try {
    const raw = (w as { adj?: unknown }).adj;
    if (raw !== undefined && !Array.isArray(raw)) return undefined;
    const specs = warpAdjSpecs(String(w.preset));
    const adj: [string, number][] = [];
    for (const pair of (raw ?? []).slice(0, 8)) {
      if (!Array.isArray(pair)) continue;
      const spec = specs.find((s) => s.name === pair[0]);
      if (!spec || adj.some(([n]) => n === spec.name)) continue;
      adj.push([spec.name, clampTo(spec, Number(pair[1]))]);
    }
    return clampWarp(adj.length ? { preset: w.preset, adj } : { preset: w.preset });
  } catch {
    return undefined;
  }
}

/** `w` with adjust `name` set to `v` (clamped); the warp the slider writes. */
export function withAdjValue(w: TextWarp, name: string, v: number): TextWarp | undefined {
  const rest = (w.adj ?? []).filter(([n]) => n !== name);
  return clampWarpAdj({ ...w, adj: [...rest, [name, v]] });
}
