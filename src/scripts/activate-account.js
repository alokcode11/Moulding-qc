import { loadConfig } from '../config.js';
import { connectDatabase, disconnectDatabase } from '../database.js';
import { inviteDemoAccount, invitePrivileged } from '../services/accounts.js';
import { verificationDelivery } from '../services/mail.js';

try {
  const [mode, roleOrId, email, ...names] = process.argv.slice(2);
  const config = loadConfig();
  await connectDatabase(config.mongoUri);
  const deliver = verificationDelivery(config.auth);
  if (mode === 'demo') await inviteDemoAccount(roleOrId, config.auth, deliver);
  else await invitePrivileged({ email, name: names.join(' ') }, roleOrId, 'local-provisioning', config.auth, deliver);
} catch (error) {
  console.error('Account invitation failed:', error.status ? error.message : error.name);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
