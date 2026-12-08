import { Router } from 'express';
import { Member } from '../models.js';
import { allow } from '../middleware/access.js';
import { limitRequests } from '../middleware/session.js';
import { ApiError, event, object, text, version } from '../lib/http.js';
import { invitePrivileged, profile } from '../services/accounts.js';

export const accessRoutes = Router();

accessRoutes.get('/me', (request, response) => {
  response.json({ identity: request.identity, membership: request.member });
});

accessRoutes.get('/requests', allow('superadmin'), async (request, response) => {
  response.json(await Member.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(100).lean());
});

export function inviteRoutes(config, deliver) {
  const router = Router();
  router.post('/invitations', allow('technical-owner'), limitRequests(10), async (request, response) => {
    await invitePrivileged(request.body, 'superadmin', request.identity.id, config, deliver);
    response.status(202).json({ status: 'invitation-sent' });
  });
  return router;
}

accessRoutes.get('/members', allow('superadmin'), async (request, response) => {
  const filter = {};
  if (request.query.after !== undefined) filter._id = { $gt: text(request.query.after, 'after', 120) };
  const members = await Member.find(filter).sort({ _id: 1 }).limit(101).lean();
  response.json({ members: members.slice(0, 100), next: members.length > 100 ? members[99]._id : null });
});

accessRoutes.patch('/requests/:id', allow('superadmin'), async (request, response) => {
  const body = object(request.body);
  const expectedVersion = version(body);
  const transitions = { approve: ['pending', 'active'], reject: ['pending', 'rejected'], revoke: ['active', 'revoked'] };
  if (typeof body.decision !== 'string' || !Object.hasOwn(transitions, body.decision)) {
    throw new ApiError(400, 'Select approve, reject or revoke.');
  }
  const [from, to] = transitions[body.decision];
  const updated = await Member.findOneAndUpdate({
    _id: request.params.id, status: from, version: expectedVersion, verifiedAt: { $exists: true }, role: { $nin: ['superadmin', 'technical-owner'] },
  }, {
    $set: { status: to }, $inc: { version: 1 }, $push: { history: event(request.identity.id, `access-${to}`) },
  }, { returnDocument: 'after', runValidators: true });
  if (!updated) throw new ApiError(409, 'Request state changed or this membership cannot be modified here.');
  response.json({ ...profile(updated), _id: updated._id, version: updated.version, history: updated.history });
});
