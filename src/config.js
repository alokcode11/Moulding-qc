export function loadConfig(env = process.env) {
  const port = Number(env.PORT ?? 4000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT.');
  if (env.NODE_ENV === 'production') {
    throw new Error('This build requires local deployment.');
  }
  const mongoUri = env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/pg_moulding_qc_dev';
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/pg_moulding_qc_[a-z0-9_]+(?:\?.*)?$/.test(mongoUri)) {
    throw new Error('Use a local MongoDB database named pg_moulding_qc_<environment>.');
  }
  return { port, mongoUri, auth: loadAuthConfig(env) };
}

export function loadAuthConfig(env = process.env) {
  const domains = (env.COMPANY_EMAIL_DOMAINS ?? 'pg.example').split(',').map(domain => domain.trim().toLowerCase());
  if (domains.some(domain => !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain))) throw new Error('Invalid COMPANY_EMAIL_DOMAINS.');
  const origin = new URL(env.CLIENT_ORIGIN ?? 'http://127.0.0.1:5173');
  if (!['http:', 'https:'].includes(origin.protocol) || !['127.0.0.1', 'localhost'].includes(origin.hostname)) {
    throw new Error('CLIENT_ORIGIN must be a local HTTP or HTTPS origin.');
  }
  const smtpUrl = env.SMTP_URL;
  const mailFrom = env.MAIL_FROM;
  if (smtpUrl && (!['smtp:', 'smtps:'].includes(new URL(smtpUrl).protocol) || !mailFrom)) {
    throw new Error('SMTP requires an smtp or smtps URL and MAIL_FROM.');
  }
  const allowTestCom = env.ALLOW_TEST_COM_EMAILS === 'true';
  if (allowTestCom && (smtpUrl || env.NODE_ENV === 'production')) {
    throw new Error('ALLOW_TEST_COM_EMAILS is only supported in local console-email mode.');
  }
  if (!smtpUrl && domains.some(domain => domain !== 'pg.example' && !(allowTestCom && domain.endsWith('.com')))) throw new Error('Configure SMTP before using a real company domain.');
  return { domains, allowTestCom, passwordMinimum: smtpUrl ? 15 : 6, origin: origin.origin, smtpUrl, mailFrom, localTest: !smtpUrl };
}
