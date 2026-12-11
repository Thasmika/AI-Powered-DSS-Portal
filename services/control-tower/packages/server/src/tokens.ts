import { createHash, randomBytes } from 'node:crypto';

/**
 * One-time codes for invite links, reset links and session keys
 * (Step 2 guide section 7.2). Only the hash is ever stored in the database.
 */

/** 32 random bytes as base64url text (43 characters, safe in URLs and cookies). */
export function createToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * SHA-256 of a token as 64 hexadecimal characters. A fast hash is enough
 * because the tokens are long and random, so they cannot be guessed.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
