"use strict";

import express from "express";
import * as ViewsHelper from "../helpers/views-helper.js";
import { isAdministratorImpersonation } from "../helpers/auth-helper.js";

const router = express.Router();

// The sidebar's link to the React teacher shell under /teacher/ (#1511, epic
// #1501), shown outside production only: the React app is not a finished
// product, and teachers must not reach it until a section is ported.
export function showsReactShellLink(nodeEnv = process.env.NODE_ENV) {
    return nodeEnv !== "production";
}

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
        recaptchaEnabled:  String(process.env.RECAPTCHA_ENABLED || "false").toLowerCase() === "true",
        recaptchaSiteKey:  process.env.VITE_RECAPTCHA_SITE_KEY || "",
        // The "back to management console" form; GET /users/session gives the
        // React shell the same flag.
        administratorImpersonation: isAdministratorImpersonation(req.session),
        showReactShellLink:         showsReactShellLink(),
    });
});

export default router;
