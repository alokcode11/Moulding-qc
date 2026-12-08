import { Router } from 'express';
import { limitRequests } from '../middleware/session.js';
import { activateAccount, cookieOptions, findSession, profile, requestReset, requestSignup, resetPassword, sessionCookie, signIn, signOut } from '../services/accounts.js';

export function authRoutes(config, deliver) {
  const router = Router();
  router.get('/options', (request, response) => {
    response.json({ domains: config.domains, allowTestCom: config.allowTestCom, localTest: config.localTest, passwordMinimum: config.passwordMinimum });
  });
  router.post('/signup', limitRequests(8), async (request, response) => {
    await requestSignup(request.body, config, deliver);
    response.status(202).json({ status: 'verification-requested' });
  });
  router.post('/activate', limitRequests(12), async (request, response) => {
    const member = await activateAccount(request.body, config);
    await signOut(request);
    response.clearCookie(sessionCookie, cookieOptions(config));
    response.json({ member });
  });
  router.post('/login', limitRequests(16), async (request, response) => {
    const session = await signIn(request.body, config);
    await signOut(request);
    response.cookie(sessionCookie, session.rawToken, { ...cookieOptions(config), maxAge: session.maxAge });
    response.json({ member: session.member });
  });
  router.post('/forgot-password', limitRequests(8), async (request, response) => {
    await requestReset(request.body, config, deliver);
    response.status(202).json({ status: 'reset-requested' });
  });
  router.post('/reset-password', limitRequests(12), async (request, response) => {
    await resetPassword(request.body, config);
    await signOut(request);
    response.clearCookie(sessionCookie, cookieOptions(config));
    response.json({ status: 'password-updated' });
  });
  router.get('/session', async (request, response) => {
    const member = await findSession(request);
    response.json({ member: member?.verifiedAt ? profile(member) : null });
  });
  router.post('/logout', async (request, response) => {
    await signOut(request);
    response.clearCookie(sessionCookie, cookieOptions(config));
    response.json({ member: null });
  });
  return router;
}
