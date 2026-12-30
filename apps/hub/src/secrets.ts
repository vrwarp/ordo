import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** A new secret for a link, a cookie or a code. Only its digest is kept. */
export const newSecret = (bytes = 32): string => randomBytes(bytes).toString('base64url');

export const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** The digest as text, for the columns that keep it so. */
export const sha256 = (s: string): string => digest(s).toString('hex');

/**
 * Whether this is the secret whose digest was kept, in the same time however much of it is right. A kept value of
 * another length is a damaged row, on which `timingSafeEqual` would throw: nothing opens it.
 */
export function isSecret(given: string, kept: Uint8Array): boolean {
  const got = digest(given);
  return got.length === kept.length && timingSafeEqual(got, kept);
}
