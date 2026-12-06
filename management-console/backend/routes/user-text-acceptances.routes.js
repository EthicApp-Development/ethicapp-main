import express from 'express';

import { pool } from '../config/database.js';
import requireManagementRole from '../middleware/requireManagementRole.js';
import { fetchBundledTextIdentityFromAuthBackend } from '../services/authBackend.service.js';
import {
  TEXT_ACCEPTANCE_ERRORS,
  TextAcceptanceError,
  listUserTextAcceptances
} from '../services/text-acceptance.service.js';

// The legal texts an account accepted (epic #1245, #1250), for its user
// page: GET /mng/api/users/:id/text-acceptances answers
// { locale, acceptances } (see services/text-acceptance.service.js), or
// { error: <code> } with 400 or 404. Read-only, so not audited.

const STATUS_BY_CODE = Object.freeze({
  [TEXT_ACCEPTANCE_ERRORS.invalidUserId]: 400,
  [TEXT_ACCEPTANCE_ERRORS.userNotFound]: 404
});

export function createUserTextAcceptancesRouter({
  requireManagementRoleMiddleware = requireManagementRole,
  listUserTextAcceptancesService = (userId) => listUserTextAcceptances(pool, userId, {
    currentBundledIdentity: fetchBundledTextIdentityFromAuthBackend
  })
} = {}) {
  const router = express.Router();

  router.get('/mng/api/users/:id/text-acceptances', requireManagementRoleMiddleware, async (req, res, next) => {
    try {
      const userId = Number(req.params.id);
      return res.status(200).json(await listUserTextAcceptancesService(userId));
    } catch (error) {
      if (error instanceof TextAcceptanceError && STATUS_BY_CODE[error.code]) {
        return res.status(STATUS_BY_CODE[error.code]).json({ error: error.code });
      }
      return next(error);
    }
  });

  return router;
}

export default createUserTextAcceptancesRouter();
