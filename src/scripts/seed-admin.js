import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { loadConfig } from '../config.js';
import { connectDatabase, disconnectDatabase } from '../database.js';
import { Member } from '../models.js';
import { hashPassword } from '../lib/credentials.js';
import { event, text } from '../lib/http.js';
import { companyEmail } from '../services/accounts.js';

async function main() {
  const config = loadConfig();
  const email = companyEmail(process.argv[2] ?? 'admin@pg.example', config.auth);
  const name = text(process.argv[3] ?? 'System Administrator', 'Name', 100);
  if (!process.stdin.isTTY) throw new Error('Run this command in an interactive terminal.');
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  output.isTTY = true;
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  let passwordHash;
  try {
    process.stdout.write(`Password (${config.auth.passwordMinimum}–128 characters, hidden): `);
    muted = true;
    const password = await rl.question('');
    process.stdout.write('\nConfirm password: ');
    const confirmation = await rl.question('');
    process.stdout.write('\n');
    if (password !== confirmation) throw new Error('Passwords do not match.');
    passwordHash = await hashPassword(password, config.auth.passwordMinimum);
  } finally {
    rl.close();
  }

  await connectDatabase(config.mongoUri);
  const history = event('local-provisioning', 'superadmin-seeded');
  const existing = await Member.findOne({ email }).select('+credentials');
  if (existing) {
    // Only the untouched demo admin can be activated; never promote or reset another account.
    if (existing._id !== 'admin' || existing.role !== 'superadmin' ||
        existing.verifiedAt || existing.credentials?.passwordHash ||
        !['active', 'invited'].includes(existing.status)) {
      throw new Error('Account already exists. No changes made. Use password recovery if needed.');
    }
    const result = await Member.updateOne({
      _id: existing._id, version: existing.version, role: 'superadmin',
      verifiedAt: { $exists: false }, 'credentials.passwordHash': { $exists: false },
      status: { $in: ['active', 'invited'] },
    }, {
      $set: { name, plants: ['*'], status: 'active', verifiedAt: new Date(), 'credentials.passwordHash': passwordHash },
      $unset: { 'credentials.tokenDigest': '', 'credentials.tokenIssuedAt': '', 'credentials.tokenExpiresAt': '' },
      $inc: { version: 1, authVersion: 1 },
      $push: { history },
    });
    if (!result.modifiedCount) throw new Error('Account changed concurrently. No changes made.');
  } else {
    await Member.create({ _id: randomUUID(), email, name, role: 'superadmin', plants: ['*'],
      status: 'active', verifiedAt: new Date(), credentials: { passwordHash }, history: [history] });
  }
  console.log('Superadmin ready: ' + email);
}
try {
  await main();
} catch (error) {
  console.error('Admin seed failed:', error.code === 11000 ? 'Account already exists. No changes made.' : error.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
