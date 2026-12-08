import { ApiError } from '../lib/http.js';
import { findSession } from '../services/accounts.js';

export async function requireSession(request, response, next) {
  const member = await findSession(request);
  if (!member?.verifiedAt) throw new ApiError(401, 'Sign in to continue.');
  request.member = member;
  request.identity = { id: member._id, email: member.email };
  next();
}

export function limitRequests(max, period = 60_000) {
  let resetAt = 0;
  const attempts = new Map();
  return (request, response, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      attempts.clear();
      resetAt = now + period;
    }
    const key = request.ip;
    const count = attempts.get(key) ?? 0;
    if (count >= max) {
      response.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      return next(new ApiError(429, 'Too many attempts. Try again shortly.'));
    }
    attempts.set(key, count + 1);
    next();
  };
}
