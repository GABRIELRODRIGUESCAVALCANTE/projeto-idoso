import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const KEY_LENGTH = 64;

/**
 * Gera hash de senha seguro usando scrypt (nativo do Node.js) com salt aleatório de 16 bytes.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

/**
 * Compara senha em tempo constante (proteção contra timing attacks).
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !parts[1] || !parts[2]) {
    return false;
  }

  const salt = parts[1];
  const expected = Buffer.from(parts[2], 'hex');
  const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;

  if (expected.length !== derived.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, derived);
}

/**
 * Gera token opaco de sessão de 256 bits e seu hash SHA-256 (apenas o hash é persistido).
 */
export function generateSessionToken(): { rawToken: string; tokenHash: string; csrfToken: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  return { rawToken, tokenHash, csrfToken };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
