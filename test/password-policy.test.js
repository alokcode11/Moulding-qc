import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAuthConfig } from '../src/config.js';
import { validatePassword, hashPassword, checkPassword } from '../src/lib/credentials.js';

test('local six-character password policy retains hashing and the SMTP minimum', async () => {
  const minimum = loadAuthConfig({}).passwordMinimum;
  assert.equal(minimum, 6);
  assert.throws(() => validatePassword('abc12', minimum));
  const hash = await hashPassword('abc123', minimum);
  assert.equal(await checkPassword('abc123', hash), true);
  assert.equal(await checkPassword('abc124', hash), false);
  assert.equal(loadAuthConfig({ SMTP_URL: 'smtp://localhost', MAIL_FROM: 'test@example.com' }).passwordMinimum, 15);
  assert.throws(() => validatePassword('abc123'));
});
