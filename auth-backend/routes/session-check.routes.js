import express from 'express';

const router = express.Router();

// The session check behind NGINX's auth_request, in front of ethicapp,
// ethicapp-student and the management console. It lets a request through
// only with a signed-in user. A sign-in waiting at the legal text acceptance
// step (#1250) has no signed-in user yet, so it is answered 401 like no
// session at all (services/sign-in-session.js).
router.get('/auth/session/check', function sessionCheckHandler(req, res) {
  if (!req.isAuthenticated || !req.isAuthenticated()) {
    return res.status(401).end();
  }

  res.set('X-User-Id', String(req.user.id));
  res.set('X-User-Role', String(req.user.role || 'user'));
  res.set('X-User-Email', String(req.user.email || ''));

  return res.status(200).end();
});

export default router;
