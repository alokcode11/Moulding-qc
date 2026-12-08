import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError } from './http.js';

const derive = promisify(scrypt);
const parameters = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const placeholder = 'scrypt-v1:' + '0'.repeat(32) + ':' + '0'.repeat(64);

export function validatePassword(value, minimum = 15) {
  const normalized = typeof value === 'string' ? value.normalize('NFC') : '';
  if (normalized.length > 256 || [...normalized].length < minimum || [...normalized].length > 128) {
    throw new ApiError(400, minimum > 1 ? `Use a password between ${minimum} and 128 characters.` : 'Enter a valid password.');
  }
  return normalized;
}

export async function hashPassword(value, minimum = 15) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(validatePassword(value, minimum), salt, 32, parameters);
  return `scrypt-v1:${salt}:${hash.toString('hex')}`;
}

export async function checkPassword(value, stored) {
  const password = validatePassword(value, 1);
  const [, salt, expected] = (stored ?? placeholder).split(':');
  const hash = await derive(password, salt, 32, parameters);
  return timingSafeEqual(hash, Buffer.from(expected, 'hex')) && Boolean(stored);
}

export const digest = value => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const isToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
