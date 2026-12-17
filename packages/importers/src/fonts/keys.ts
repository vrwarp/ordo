/**
 * One embedded face as the hub and the browser compare it (C4, track B): the hub keeps a browser's scene only when the
 * faces it measured with are exactly the ones the hub decoded itself (`apps/hub/src/pptx/clientScene.ts`). One
 * definition for both sides.
 */
export type EmbeddedFaceId = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /** sha256 (hex) of the decoded TrueType. */
  hash: string;
  fsType: number;
  subset: boolean;
};

/** The face's key: every field that makes it the face it is (never its byte count or bytes). */
export function embeddedFaceKey(f: EmbeddedFaceId): string {
  return JSON.stringify([f.family, f.weight, f.style, f.hash, f.fsType, f.subset]);
}

/** Whether two lists of keys name the same faces, each as many times (order does not matter). */
export function sameEmbeddedFaces(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((k, i) => k === y[i]);
}
