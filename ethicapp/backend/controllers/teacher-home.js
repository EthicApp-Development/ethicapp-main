"use strict";

import express from "express";
import * as ViewsHelper from "../helpers/views-helper.js";
import { isAdministratorImpersonation } from "../helpers/auth-helper.js";

const router = express.Router();

router.get("/home", (req, res) => {
    if (req.session.role !== "P") {
        return res.redirect(".");
    }

    return res.render("home", {
        layout: "./layouts/teacher-app",
        ngApp:  "TeacherApp",
        scripts: [
            ["js/dist/teacher-admin.js", "js/dist/teacher-admin.min.js"],
        ],
        renderScripts:     (scripts) => ViewsHelper.renderScripts(scripts, res),
        // The "back to management console" form; GET /users/session gives the
        // React shell the same flag.
        administratorImpersonation: isAdministratorImpersonation(req.session),
    });
});

export default router;
