import { randomUUID } from 'node:crypto';
import { Member, Plant, Session } from '../models.js';
import { requestableRoles } from '../middleware/access.js';
import { ApiError, code, event, object, text } from '../lib/http.js';
import { checkPassword, digest, hashPassword, isToken, token } from '../lib/credentials.js';

const sessionLifetime = 8 * 60 * 60 * 1000;
const tokenLifetime = 30 * 60 * 1000;
const resendDelay = 60 * 1000;
export const sessionCookie = 'pg_qc_session';
export const cookieOptions = config => ({ httpOnly: true, sameSite: 'strict', secure: config.origin.startsWith('https:'), path: '/api/v1' });

export function companyEmail(input, config) {
  const email = text(input, 'Work email', 254).toLowerCase();
  const [local, domain] = email.split('@');
  if (!/^[a-z0-9][a-z0-9._%+\-]{0,63}@[a-z0-9.-]+$/.test(email) || local.endsWith('.') || local.includes('..') || !(config.domains.includes(domain) || (config.allowTestCom && config.localTest && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+com$/.test(domain)))) {
    throw new ApiError(400, 'Enter an email address on an approved company domain.');
  }
  return email;
}

export function profile(member) {
  return { id: member._id, email: member.email, name: member.name || member.email, role: member.role, plants: member.plants, status: member.status };
}

function issue() {
  const code = token();
  return { code, issuedAt: new Date(), expiresAt: new Date(Date.now() + tokenLifetime) };
}

function challengeFields(challenge) {
  return {
    'credentials.tokenDigest': digest(challenge.code),
    'credentials.tokenIssuedAt': challenge.issuedAt,
    'credentials.tokenExpiresAt': challenge.expiresAt,
  };
}

async function deliverChallenge(deliver, memberId, email, challenge, purpose) {
  try {
    await deliver({ email, code: challenge.code, purpose });
  } catch {
    await Member.updateOne({ _id: memberId, 'credentials.tokenDigest': digest(challenge.code) }, {
      $unset: { 'credentials.tokenIssuedAt': '', 'credentials.tokenDigest': '', 'credentials.tokenExpiresAt': '' },
    });
    throw new ApiError(503, 'Email delivery is temporarily unavailable. Try again shortly.');
  }
}

export async function requestSignup(input, config, deliver) {
  const body = object(input);
  const email = companyEmail(body.email, config);
  const name = text(body.name, 'Full name', 100);
  if (!requestableRoles.includes(body.role)) throw new ApiError(400, 'Select an employee role.');
  const plantId = code(body.plantId, 'Plant code');
  if (!await Plant.exists({ _id: plantId })) throw new ApiError(400, 'Enter a valid plant code.');

  const current = await Member.findOne({ email }).lean();
  const challenge = issue();
  const fields = { name, role: body.role, plants: [plantId] };
  if (current) {
    if (current.status !== 'unverified') return;
    const result = await Member.updateOne({ _id: current._id, status: 'unverified', $or: [
      { 'credentials.tokenIssuedAt': { $exists: false } },
      { 'credentials.tokenIssuedAt': { $lte: new Date(Date.now() - resendDelay) } },
    ] }, { $set: { ...fields, ...challengeFields(challenge) }, $inc: { version: 1 } });
    if (result.modifiedCount) await deliverChallenge(deliver, current._id, email, challenge);
    return;
  }

  const id = randomUUID();
  try {
    await Member.create({ ...fields, _id: id, email, status: 'unverified', credentials: {
      tokenDigest: digest(challenge.code), tokenIssuedAt: challenge.issuedAt, tokenExpiresAt: challenge.expiresAt,
    }, history: [event(id, 'access-requested', { plantId, role: body.role })] });
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
  await deliverChallenge(deliver, id, email, challenge);
}

export async function invitePrivileged(input, role, actor, config, deliver) {
  if (!['technical-owner', 'superadmin'].includes(role)) throw new ApiError(400, 'Select a privileged role.');
  const body = object(input);
  const email = companyEmail(body.email, config);
  const name = text(body.name, 'Full name', 100);
  const current = await Member.findOne({ email }).lean();
  const challenge = issue();
  if (current) {
    if (current.role !== role || current.status !== 'invited') throw new ApiError(409, 'This address already has an account.');
    const result = await Member.updateOne({ _id: current._id, status: 'invited', $or: [
      { 'credentials.tokenIssuedAt': { $exists: false } },
      { 'credentials.tokenIssuedAt': { $lte: new Date(Date.now() - resendDelay) } },
    ] }, { $set: { name, ...challengeFields(challenge) }, $inc: { version: 1 } });
    if (!result.modifiedCount) throw new ApiError(429, 'Wait a minute before sending another invitation.');
    await deliverChallenge(deliver, current._id, email, challenge);
    return;
  }
  const id = randomUUID();
  await Member.create({ _id: id, email, name, role, status: 'invited', plants: ['*'], credentials: {
    tokenDigest: digest(challenge.code), tokenIssuedAt: challenge.issuedAt, tokenExpiresAt: challenge.expiresAt,
  }, history: [event(actor, 'privileged-account-invited', { role })] });
  await deliverChallenge(deliver, id, email, challenge);
}

export async function inviteDemoAccount(id, config, deliver) {
  if (!config.localTest) throw new ApiError(403, 'Demo activation is available only with local email delivery.');
  const allowedIds = ['owner', 'admin', 'qc', 'supervisor', 'operator', 'qa', 'process', 'production', 'tooling', 'supa-operator'];
  if (!allowedIds.includes(id)) throw new ApiError(400, 'Choose a seeded account such as owner, admin, qc, supervisor or operator.');
  const email = `${id}@pg.example`;
  const challenge = issue();
  const member = await Member.findOneAndUpdate({ _id: id, email, verifiedAt: { $exists: false }, status: { $in: ['active', 'invited'] } }, {
    $set: { status: 'invited', ...challengeFields(challenge) }, $inc: { version: 1 },
  }, { returnDocument: 'after' });
  if (!member) throw new ApiError(409, 'The demo account is already activated or has not been seeded.');
  await deliverChallenge(deliver, member._id, member.email, challenge);
}

export async function activateAccount(input, config) {
  const body = object(input);
  if (!isToken(body.code)) throw new ApiError(400, 'Enter a valid activation code.');
  const valid = { 'credentials.tokenDigest': digest(body.code), 'credentials.tokenExpiresAt': { $gt: new Date() },
    status: { $in: ['unverified', 'invited'] } };
  const existing = await Member.findOne(valid).lean();
  if (!existing) throw new ApiError(400, 'This activation link is invalid or expired.');

  const invited = existing.status === 'invited';
  const passwordHash = await hashPassword(body.password, config?.passwordMinimum ?? 15);
  const record = await Member.findOneAndUpdate({ ...valid, _id: existing._id, version: existing.version,
    'credentials.tokenExpiresAt': { $gt: new Date() },
  }, {
    $set: { 'credentials.passwordHash': passwordHash, verifiedAt: new Date(), status: invited ? 'active' : 'pending' },
    $unset: { 'credentials.tokenDigest': '', 'credentials.tokenIssuedAt': '', 'credentials.tokenExpiresAt': '' },
    $push: { history: event(existing._id, 'email-verified') }, $inc: { version: 1 },
  }, { returnDocument: 'after', runValidators: true });
  if (!record) throw new ApiError(400, 'This activation link is invalid or expired.');
  return profile(record);
}

const resettable = { status: { $in: ['active', 'pending'] }, verifiedAt: { $exists: true } };

export async function requestReset(input, config, deliver) {
  const { email: address } = object(input);
  const email = companyEmail(address, config);
  const challenge = issue();
  const member = await Member.findOneAndUpdate({ ...resettable, email, $or: [
    { 'credentials.tokenIssuedAt': { $exists: false } },
    { 'credentials.tokenIssuedAt': { $lte: new Date(Date.now() - resendDelay) } },
  ] }, { $set: challengeFields(challenge), $inc: { version: 1 } }, { returnDocument: 'after' });
  if (member) await deliverChallenge(deliver, member._id, email, challenge, 'reset');
}

export async function resetPassword(input, config) {
  const body = object(input);
  if (!isToken(body.code)) throw new ApiError(400, 'Enter a valid password reset code.');
  const valid = { ...resettable, 'credentials.tokenDigest': digest(body.code) };
  if (!await Member.exists({ ...valid, 'credentials.tokenExpiresAt': { $gt: new Date() } })) {
    throw new ApiError(400, 'This password reset link is invalid or expired.');
  }
  const passwordHash = await hashPassword(body.password, config?.passwordMinimum ?? 15);
  const result = await Member.updateOne({ ...valid, 'credentials.tokenExpiresAt': { $gt: new Date() } }, {
    $set: { 'credentials.passwordHash': passwordHash },
    $unset: { 'credentials.tokenDigest': '', 'credentials.tokenIssuedAt': '', 'credentials.tokenExpiresAt': '' },
    $inc: { version: 1, authVersion: 1 },
  });
  if (!result.modifiedCount) throw new ApiError(400, 'This password reset link is invalid or expired.');
}

export async function signIn(input, config) {
  const body = object(input);
  const email = companyEmail(body.email, config);
  const member = await Member.findOne({ email }).select('+credentials').lean();
  if (!await checkPassword(body.password, member?.credentials?.passwordHash) || !member?.verifiedAt) {
    throw new ApiError(401, 'The email or password is incorrect, or activation is incomplete.');
  }
  const rawToken = token();
  await Session.create({ _id: digest(rawToken), memberId: member._id, authVersion: member.authVersion ?? 0, expiresAt: new Date(Date.now() + sessionLifetime) });
  return { rawToken, maxAge: sessionLifetime, member: profile(member) };
}

export function readSessionCookie(request) {
  const entry = (request.get('Cookie') ?? '').split(';').map(value => value.trim()).find(value => value.startsWith(`${sessionCookie}=`));
  const value = entry?.slice(sessionCookie.length + 1);
  return isToken(value) ? value : null;
}

export async function findSession(request) {
  const raw = readSessionCookie(request);
  if (!raw) return null;
  const session = await Session.findOne({ _id: digest(raw), expiresAt: { $gt: new Date() } }).lean();
  if (!session) return null;
  const member = await Member.findById(session.memberId).lean();
  return member && (member.authVersion ?? 0) === session.authVersion ? member : null;
}

export async function signOut(request) {
  const raw = readSessionCookie(request);
  if (raw) await Session.deleteOne({ _id: digest(raw) });
}
