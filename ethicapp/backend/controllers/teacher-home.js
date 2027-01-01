// GET /home, the old address of the teacher app, which bookmarks and e-mails
// still name (#1622, epic #1506). A teacher is redirected to the teacher app
// under /teacher/.
// The Location has no fragment, so the browser keeps the request's own: an
// old `/home#!/cases/7?tab=x` link arrives as `/teacher/#!/cases/7?tab=x`,
// and the React app replaces it with the route it names before its router
// starts (teacher-app/src/router/legacyHashRoutes.js). A redirect adds no
// history entry, so "Back" never returns to /home.
//
// Mounted behind requireLegacyAuth, which sends a request without a session
// to sign-in. Other roles are redirected to ".", which the browser resolves
// against /home to the site root.
import express from "express";
import { TEACHER_APP_BASE_PATH } from "./teacher-app.js";

export const TEACHER_APP_HOME_URL = `${TEACHER_APP_BASE_PATH}/`;

const TEACHER_ROLE = "P";

const router = express.Router();

router.get("/home", (req, res) => {
    if (req.session.role !== TEACHER_ROLE) {
        return res.redirect(".");
    }
    return res.redirect(TEACHER_APP_HOME_URL);
});

export default router;
