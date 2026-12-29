"use strict";

/**
 * Validates if the request has an authenticated user and one of the allowed roles.
 * Sends the HTTP error response when validation fails.
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {string|string[]} allowedRoles - Single role or list of roles.
 * @returns {boolean} true when access is allowed, false otherwise.
 */
export function requireRole(req, res, allowedRoles) {
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];

    if (!req.session?.uid) {
        res.status(401).json({ status: "err", message: "Unauthorized" });
        return false;
    }

    if (!roles.includes(req.session.role)) {
        res.status(403).json({ status: "err", message: "Forbidden" });
        return false;
    }

    return true;
}

/**
 * Allows access if the requester owns the user resource or has one of the allowed roles.
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {number|string} targetUserId - Target user id from route parameter.
 * @param {string|string[]} allowedRoles - Roles that bypass ownership check.
 * @returns {boolean} true when access is allowed, false otherwise.
 */
export function requireOwnershipOrRole(req, res, targetUserId, allowedRoles) {
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];

    if (!req.session?.uid) {
        res.status(401).json({ status: "err", message: "Unauthorized" });
        return false;
    }

    const sameUser = Number(req.session.uid) === Number(targetUserId);
    const hasRole = roles.includes(req.session.role);

    if (!sameUser && !hasRole) {
        res.status(403).json({ status: "err", message: "Forbidden" });
        return false;
    }

    return true;
}

/**
 * Whether the session belongs to a super-admin (role `S`). The canonical role
 * (`authRole`) counts first, so a super-admin keeps it while impersonating a
 * teacher.
 *
 * @param {Object} req - Express request.
 * @returns {boolean}
 */
export function isSuperAdminSession(req) {
    const canonicalRole = req.session?.authRole || req.session?.role;
    return canonicalRole === "S";
}

/**
 * Whether an administrator (role "S") impersonates the session's teacher.
 * Both teacher shells then show the "back to management console" form, which
 * posts to /api/admin/impersonation/stop: the AngularJS one from home.ejs,
 * the React one from GET /users/session (#1511).
 *
 * @param {Object|undefined} session - The legacy Express session.
 * @returns {boolean}
 */
export function isAdministratorImpersonation(session) {
    return Boolean(session?.impersonating) && session?.authRole === "S";
}

/**
 * Express middleware for the internal `/api/admin/` JSON endpoints that the
 * management console calls: 401 without a session user, 403 unless the
 * session belongs to a super-admin.
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {Function} next
 */
export function requireSuperAdminJson(req, res, next) {
    if (!req.session?.uid) {
        return res.status(401).json({ ok: false, error: "unauthenticated" });
    }
    if (!isSuperAdminSession(req)) {
        return res.status(403).json({ ok: false, error: "forbidden" });
    }
    return next();
}
