"use strict";

import dotenv from "dotenv";
dotenv.config({ path: "../.env" });

import express from "express";
import logger from "morgan";
import cookieParser from "cookie-parser";

import assetVersions from "express-asset-versions";

import { getLegacySessionMiddleware } from "./config/session.config.js";

import teacherHome from "./controllers/teacher-home.js";
import teacherApp, { TEACHER_APP_LOCALES_DIR } from "./controllers/teacher-app.js";
import user_profile from "./controllers/users/user-profile.js";
// The teacher shell's session flags (#1511): GET /users/session.
import teacherSession from "./controllers/users/teacher-session.js";
import impersonation from "./controllers/users/impersonation.js";
import aiServicesAdmin from "./controllers/admin/ai-services.js";
import userErasureAdmin from "./controllers/admin/user-erasure.js";
import teacherActivitiesAdmin from "./controllers/admin/teacher-activities.js";
import activitiesCommon from "./controllers/activities/activities-common.js";
import activitiesTeacher from "./controllers/activities/activities-teacher.js";
import phaseStart from "./controllers/activities/phase-start.js";
import phaseClock from "./controllers/activities/phase-clock.js";
import corrections from "./controllers/activities/corrections.js";
import correctionHistory from "./controllers/activities/correction-history.js";
import participantPseudonyms from "./controllers/activities/participant-pseudonyms.js";
import launchNotice from "./controllers/activities/launch-notice.js";
import activitiesStudent from "./controllers/activities/activities-student.js";
import responseHistory from "./controllers/activities/response-history.js";
import studentExternalResults from "./controllers/activities/student-external-results.js";
import activityReports from "./controllers/activities/reports.js";
import activityTutorModes from "./controllers/activity-tutor-modes.js";
import phases from "./controllers/phases.js";
import designs from "./controllers/designs.js";
import designAnalyses from "./controllers/design-analyses.js";
import externalServices from "./controllers/external-services.js";
import groups from "./controllers/groups.js";
import group_messages from "./controllers/group-messages.js";
import cases from "./controllers/cases.js";
import caseAnalyses from "./controllers/case-analyses.js";
import caseVideos from "./controllers/case-videos.js";
import caseDocuments from "./controllers/case-documents.js";
import externalServicesRegistry from "./services/external-services.service.js";
import tags from "./controllers/tags.js";
import institutionBranding from "./controllers/institution-branding.js";
import protectedUploads from "./controllers/protected-uploads.js";
import takeout from "./controllers/takeout.js";
import takeoutImports from "./controllers/takeout-imports.js";

import fs from "fs";

import path from "path";
import { fileURLToPath } from "url";
import expressLayouts from "express-ejs-layouts";
import { mountStaticAssets } from "./config/static-assets.js";
import { renderScripts } from "./helpers/views-helper.js";
import redisClient from "./db/redis.js"; // Importar el módulo centralizado
import { ErrorReply } from "redis";
import {
    hydrateLegacySession,
    exposeLegacySession,
    requireLegacyAuth,
    requireSameOriginWrites,
} from "./middleware/index.js";

let app = express();
app.set("trust proxy", true); // i.e., trust headers from a reverse proxy

app.set("trust proxy", 1);

// Configure assets 
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// No CORS headers: the pages that call this backend are served from its own
// origin, behind the NGINX edge, so no other origin is given access.

// Asset handling: only the public asset directories are served (#706). The
// catalogs under /assets/locales are the teacher app's files (#1621).
const assetPath = path.join(__dirname, "../frontend/assets");
mountStaticAssets(app, assetPath, { directoryRoots: { locales: TEACHER_APP_LOCALES_DIR } });
app.use(assetVersions("/assets", assetPath));

// view engine setup
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "ejs");
app.use(expressLayouts); // Usar express-ejs-layouts
app.set("layout", "./layouts/teacher-app");

// JSON handling for requests
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Writes that a browser sends from another site are refused before the
// session is read (see middleware/requireSameOriginWrites.js).
app.use(requireSameOriginWrites);

// Initialize the logger
// Get UTC date and time
logger.token("utc-date", function () {
    return new Date().toISOString();
});

// request_id matches the X-Request-Id that NGINX logs for the same request.
app.use(logger(
    "[:utc-date | EthicApp] :method :url :status - :response-time ms request_id=:req[x-request-id]"
));

// Set up cookies and session management
app.use(cookieParser());
app.use(getLegacySessionMiddleware());

app.use(hydrateLegacySession);
app.use(exposeLegacySession);

app.use("/", externalServices);
app.use("/", requireLegacyAuth, protectedUploads);

// Middleware for handling redis errors
app.use((req, res, next) => {
    if (!redisClient.status || redisClient.status !== "ready") {
        return res.status(500).json({ error: "Redis is not connected" });
    }
    next();
});

// Load build_hash.json
const buildHashPath = path.join(__dirname, "build_hash.json");
let ETHICAPP_BUILD_HASH = "";

try {
    const buildData = JSON.parse(fs.readFileSync(buildHashPath, "utf8"));
    ETHICAPP_BUILD_HASH = buildData.build_hash;
} catch (error) {
    console.error("Error loading build_hash.json:", error);
}

// Make ETHICAPP_BUILD_HASH available in the entire application
app.locals.ETHICAPP_BUILD_HASH = ETHICAPP_BUILD_HASH;

await externalServicesRegistry.initialize();

app.use("/", requireLegacyAuth, teacherHome);
// The React teacher app under /teacher/, for role "P" as /home (#1507).
app.use("/", requireLegacyAuth, teacherApp);
app.use("/", requireLegacyAuth, user_profile);
app.use("/", requireLegacyAuth, teacherSession);
app.use("/", requireLegacyAuth, impersonation);
app.use("/", requireLegacyAuth, aiServicesAdmin);
app.use("/", requireLegacyAuth, userErasureAdmin);
app.use("/", requireLegacyAuth, teacherActivitiesAdmin);
app.use("/", requireLegacyAuth, activitiesCommon);
app.use("/", requireLegacyAuth, activitiesTeacher);
app.use("/", requireLegacyAuth, phaseStart);
app.use("/", requireLegacyAuth, phaseClock);
app.use("/", requireLegacyAuth, corrections);
app.use("/", requireLegacyAuth, correctionHistory);
app.use("/", requireLegacyAuth, participantPseudonyms);
app.use("/", requireLegacyAuth, launchNotice);
app.use("/", requireLegacyAuth, activitiesStudent);
app.use("/", requireLegacyAuth, responseHistory);
app.use("/", requireLegacyAuth, studentExternalResults);
app.use("/", requireLegacyAuth, activityReports);
app.use("/", requireLegacyAuth, activityTutorModes);
app.use("/", requireLegacyAuth, phases);
app.use("/", requireLegacyAuth, groups);
app.use("/", requireLegacyAuth, designs);
app.use("/", requireLegacyAuth, designAnalyses);
app.use("/", requireLegacyAuth, group_messages);
// Before cases, whose /cases/:id would otherwise take /cases/videos/... and
// /cases/documents/...
app.use("/", requireLegacyAuth, caseVideos);
app.use("/", requireLegacyAuth, caseDocuments);
app.use("/", requireLegacyAuth, cases);
app.use("/", requireLegacyAuth, caseAnalyses);
app.use("/", requireLegacyAuth, tags);
app.use("/", requireLegacyAuth, institutionBranding);
app.use("/", requireLegacyAuth, takeout);
app.use("/", requireLegacyAuth, takeoutImports);

// Catch 404 and forward to error handler
app.use((req, res, next) => {
    console.log(`[404 error] Request path: '${req.path}'`);
    const err = new Error("Not Found");
    err.status = 404;
    next(err);
});

// Error handler
app.use((err, req, res, next) => {
    if (!err || typeof err !== "object") {
        err = new Error("Unknown error occurred");
        err.status = 500; // Establece un estado predeterminado si no existe
    }

    console.error(`GENERIC ERROR HANDLER: Status ${err.status || 500}, Message: ${err.message || "No message available"}`);
    
    const env = req.app.get("NODE_ENV") || "production";

    // Log the error for debugging (if not production)
    if (env === "development" || env === "test") {
        console.error(`[${err.status || 500}] ${err.message}`);
    }

    // Determine error message key based on status
    const statusCode = err.status || 500;
    const messageKeys = {
        400: "400_bad_request",
        401: "401_unauthorized",
        403: "403_forbidden",
        404: "404_not_found",
        500: "500_internal_server_error",
    };
    const messageKey = messageKeys[statusCode] || "xxx_unknown_error";

    // Set locals for error rendering
    res.locals.error = env === "production" ? {} : err;
    res.locals.message = err.message;
    
    // Render the error page
    res.status(statusCode).render("error", {
        message_key: messageKey,
        error:       res.locals.error,
    });
});

export default app;
