// The session flags of the teacher shell (#1511, epic #1501). The AngularJS
// shell reads them from the server-rendered page (home.ejs, through
// res.locals of middleware/exposeLegacySession.js); the React teacher app
// under /teacher/ is a static build, so it reads them here, next to
// GET /users/profile. It is not under /teacher/, which the teacher app's
// router serves entirely.
import express from "express";
import { isAdministratorImpersonation, requireRole } from "../../helpers/auth-helper.js";

const router = express.Router();

// `{ role, impersonating }`: `impersonating` is true while an administrator
// impersonates the teacher, the condition of home.ejs's "back to management
// console" form.
router.get("/users/session", (req, res) => {
    if (!requireRole(req, res, "P")) return;

    res.set("Cache-Control", "no-store, private");
    return res.status(200).json({
        success: true,
        data:    {
            role:          req.session.role,
            impersonating: isAdministratorImpersonation(req.session),
        },
    });
});

export default router;
