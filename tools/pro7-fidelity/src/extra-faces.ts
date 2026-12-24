/**
 * `--extra-faces`: faces to try under the name of a family this machine lacks, to measure what a font match would do
 * (README "Trying a font"). They are the user's own choice and never part of what the import is judged by: without the
 * option nothing here runs.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Slide } from '@ordo/domain';
import { type FontPlan, facesNeeded, fontFile, type HostFont } from './fonts.ts';

export type ExtraFace = Pick<HostFont, 'family' | 'weight' | 'style' | 'file' | 'unicodeRange'>;

const key = (s: string) => s.trim().toLowerCase();

/** Whether a plain sfnt has variation axes: a page draws such a file at the weight it is registered with, not its own. */
function isVariable(bytes: Buffer): boolean {
  const count = bytes.length >= 12 ? bytes.readUInt16BE(4) : 0;
  for (let i = 0, o = 12; i < count && o + 16 <= bytes.length; i++, o += 16)
    if (bytes.toString('latin1', o, o + 4) === 'fvar') return true;
  return false;
}

/** Read and check the list; a relative `file` is beside it. A mistake stops the run instead of changing its scores. */
export function readExtraFaces(path: string): ExtraFace[] {
  const list: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(list) || !list.length) throw new Error(`${path}: not a list of faces`);
  const seen = new Set<string>();
  return list.map((raw: unknown, i) => {
    const bad = (why: string) => new Error(`${path}: face ${i + 1}: ${why}`);
    const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const { family, weight, style, file, unicodeRange } = f;
    if (typeof family !== 'string' || !family.trim()) throw bad('no family');
    if (typeof weight !== 'number' || !(weight >= 1 && weight <= 1000)) throw bad('weight is 1 to 1000');
    if (style !== 'normal' && style !== 'italic') throw bad('style is "normal" or "italic"');
    if (unicodeRange !== undefined && typeof unicodeRange !== 'string') throw bad('unicodeRange is a string');
    if (typeof file !== 'string' || !/\.(ttf|otf)$/i.test(file)) throw bad('file is a .ttf or .otf');
    const at = resolve(dirname(path), file);
    if (!existsSync(at)) throw bad(`no file ${at}`);
    if (isVariable(fontFile(at).bytes))
      throw bad(`${at} is a variable font; use a static file of the weight`);
    const id = `${key(family)}|${weight}|${style}|${unicodeRange ?? ''}`;
    if (seen.has(id)) throw bad(`${family} ${weight} ${style} is there twice`);
    seen.add(id);
    return { family: family.trim(), weight, style, file: at, ...(unicodeRange ? { unicodeRange } : {}) };
  });
}

/** `plan` with the extra faces of the families `slides` ask for. Without any it is the same plan. */
export function withExtraFaces(
  plan: FontPlan,
  slides: readonly Slide[],
  extra: readonly ExtraFace[] = [],
): FontPlan {
  const asked = new Set(facesNeeded(slides).map((n) => key(n.family)));
  const used = extra.filter((f) => asked.has(key(f.family)));
  if (!used.length) return plan;
  const fonts = used.map((f): HostFont => ({ ...f, hash: fontFile(f.file).hash, substitute: true }));
  const facts = used.map(
    (f) => `${key(f.family)}|${f.weight}|${f.style}|${f.unicodeRange ?? ''}#${fontFile(f.file).glyphs}=extra`,
  );
  const fingerprint = createHash('sha256')
    .update([plan.fingerprint, ...facts.sort()].join('\n'))
    .digest('hex')
    .slice(0, 8);
  return { ...plan, fonts: [...plan.fonts, ...fonts], fingerprint };
}
