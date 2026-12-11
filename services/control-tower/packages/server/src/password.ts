import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Password hashing with Node's built-in scrypt (D4, Step 2 guide section 7.1).
 *
 * Stored format: scrypt$N$r$p$<salt base64>$<hash base64>
 * The cost values are stored with every hash, so they can be raised later
 * without breaking existing passwords (see needsRehash).
 */

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

/** Current cost. N = 2^15, r = 8, p = 3 matches an OWASP minimum for scrypt. */
export const CURRENT_SCRYPT_PARAMS: ScryptParams = { N: 32768, r: 8, p: 3 };

const SALT_BYTES = 16;
const KEY_BYTES = 64;
const MAX_MEMORY_BYTES = 64 * 1024 * 1024;

function deriveKey(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const options: ScryptOptions = { ...params, maxmem: MAX_MEMORY_BYTES };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

interface ParsedHash {
  params: ScryptParams;
  salt: Buffer;
  hash: Buffer;
}

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [, n, r, p, salt, hash] = parts;
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (!Object.values(params).every((value) => Number.isInteger(value) && value > 0)) return null;
  return { params, salt: Buffer.from(salt, 'base64'), hash: Buffer.from(hash, 'base64') };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const { N, r, p } = CURRENT_SCRYPT_PARAMS;
  const hash = await deriveKey(password, salt, CURRENT_SCRYPT_PARAMS);
  return ['scrypt', N, r, p, salt.toString('base64'), hash.toString('base64')].join('$');
}

/** True when the password matches the stored hash. Never throws for a malformed hash. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const candidate = await deriveKey(password, parsed.salt, parsed.params);
  return candidate.length === parsed.hash.length && timingSafeEqual(candidate, parsed.hash);
}

/** True when the hash was made with a lower cost than today's, so it should be re-hashed at the next sign-in. */
export function needsRehash(stored: string): boolean {
  const parsed = parseHash(stored);
  if (!parsed) return true;
  const { N, r, p } = CURRENT_SCRYPT_PARAMS;
  return parsed.params.N < N || parsed.params.r < r || parsed.params.p < p;
}

let dummyHash: Promise<string> | null = null;

/**
 * Spends the same time as a real check when the e-mail is unknown, so the
 * response time does not reveal whether an account exists. Always false.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
  await verifyPassword(password, await dummyHash);
  return false;
}
