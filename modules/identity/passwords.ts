// Argon2id hashing for staff passwords and till PINs, and TOTP two-factor codes (spec section 10).

import { hash, verify } from '@node-rs/argon2';
import { Secret, TOTP } from 'otpauth';

// OWASP's Argon2id baseline: 19 MiB memory, 2 iterations, 1 lane. Algorithm 2 = Argon2id.
const OPTS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashSecret = (plain: string) => hash(plain, OPTS);
export async function verifySecret(stored: string | null | undefined, plain: string): Promise<boolean> {
  if (!stored) return false;
  try {
    return await verify(stored, plain);
  } catch {
    return false;
  }
}

/** Passwords: at least 10 characters (spec section 10, ASVS level 2 allows 8; we ask for a little more). */
export function passwordProblem(p: string): string | null {
  if (p.length < 10) return 'Use at least 10 characters.';
  if (p.length > 200) return 'Use at most 200 characters.';
  return null;
}

export const isPin = (p: string) => /^\d{4}$/.test(p);

export const newTotpSecret = () => new Secret({ size: 20 }).base32;

export function totpFor(secretBase32: string, label: string) {
  return new TOTP({ issuer: 'Mr. Loriku', label, algorithm: 'SHA1', digits: 6, period: 30, secret: Secret.fromBase32(secretBase32) });
}

/** Accepts the current code and one step either side (clock drift). */
export function checkTotp(secretBase32: string, code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  return totpFor(secretBase32, 'check').validate({ token: code, window: 1 }) !== null;
}
