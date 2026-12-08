import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAuthConfig } from '../src/config.js';
import { companyEmail } from '../src/services/accounts.js';

test('temporary .com addresses require an explicit local-only flag', () => {
  assert.throws(() => companyEmail('tester@gmail.com', loadAuthConfig({})));
  const config = loadAuthConfig({ ALLOW_TEST_COM_EMAILS: 'true' });
  assert.equal(companyEmail('Tester@GMAIL.COM', config), 'tester@gmail.com');
  assert.equal(companyEmail('admin@pg.example', config), 'admin@pg.example');
  for (const invalid of ['tester@gmail.com.invalid', 'tester@bad..com', 'tester@-bad.com', 'tester@other.net']) {
    assert.throws(() => companyEmail(invalid, config));
  }
  assert.throws(() => loadAuthConfig({ ALLOW_TEST_COM_EMAILS: 'true', NODE_ENV: 'production' }));
  assert.throws(() => loadAuthConfig({ ALLOW_TEST_COM_EMAILS: 'true', SMTP_URL: 'smtp://localhost', MAIL_FROM: 'test@example.com' }));
});
