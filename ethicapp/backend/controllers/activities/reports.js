import express from "express";
import crypto from "crypto";
import * as config from "../../config/database.config.js";
import * as rpg2 from "../../db/rest-pg-2.js";
import { requireRole } from "../../helpers/auth-helper.js";
import {
    createActivityReportExportLog,
    markActivityReportExportCompleted,
    markActivityReportExportFailed,
} from "../../helpers/activity-report-audit-helper.js";
import externalServicesRegistry from "../../services/external-services.service.js";
import { getItemTypeRegistry } from "../../services/item-types/index.js";
import {
    buildChatTranscriptSql,
    buildExternalServiceAgentsSql,
    buildResponsesReportSql,
    buildSessionGroupsSql,
    buildSessionItemTypesSql,
    buildSessionPhaseItemsSql,
    buildSessionRoomsSql,
    chatTranscriptColumns,
} from "./report-query-builders.js";
import { responsesReportColumns, responsesReportRows } from "./report-rows.js";
import { buildCsv } from "./csv-builder.js";
import {
    buildReportWithContributions,
    buildSessionChatScope,
    CONTRIBUTION_REPORT_TYPES,
} from "./report-contributions.js";

/**
 * The activity reports (#1375, epic #1364, roadmap #1294 decision 7), for the
 * activity's teacher (role P, creator of the session; 404 otherwise):
 *
 * - `GET /activity/:session_id/reports`: `{ sessionId, itemTypes }`, the item
 *   types of the activity's item instances, one responses report each;
 * - `GET /activity/:session_id/full_report?item_type=<type>`: the responses
 *   CSV of one item type, every iteration of every response, superseded item
 *   instances left out unless `include_superseded=true`, which adds the
 *   `superseded` column. Each row's `item_text` and the type's columns are
 *   those of the item revision the response answered (#1421). A type that
 *   is not registered and available answers 400;
 * - `GET /activity/:session_id/chat_transcript`: the chat transcript CSV of
 *   the activity's open rooms; with `include_superseded=true`, also of the
 *   rooms a phase restart closed (#1421), with the `room_closed_at` column.
 *
 * `include_superseded` is on only when it is exactly `true`; any other value
 * leaves superseded data out.
 *
 * Each export writes an audit row (activity-report-audit-helper.js), with
 * the item type of a responses report, and takes the contributions of the
 * external services that worked in the session (report-building, #945).
 */

const ITEM_TYPE_PARAMETER = "item_type";
const INCLUDE_SUPERSEDED_PARAMETER = "include_superseded";

function parseSessionId(rawSessionId) {
    const sessionId = Number(rawSessionId);
    return Number.isInteger(sessionId) && sessionId > 0 ? sessionId : null;
}

function padDatePart(value) {
    return String(value).padStart(2, "0");
}

function buildTimestampForFilename(date = new Date()) {
    return [
        date.getFullYear(),
        padDatePart(date.getMonth() + 1),
        padDatePart(date.getDate()),
        "-",
        padDatePart(date.getHours()),
        padDatePart(date.getMinutes()),
        padDatePart(date.getSeconds()),
    ].join("");
}

function hashContent(content) {
    return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

// $1 session id, $2 teacher id: the session's activity when the teacher
// created the session.
const TEACHER_ACTIVITY_SQL = `
    SELECT
        activity.id AS activity_id,
        activity.session AS session_id,
        activity.design AS design_id,
        sessions.creator,
        sessions.name,
        sessions.descr AS description
    FROM activity
    INNER JOIN sessions
        ON activity.session = sessions.id
    WHERE activity.session = $1
      AND sessions.creator = $2
`;

async function rpgQuery(sql, params) {
    return rpg2.execSQL({ dbcon: config.dbconnString, sql, sqlParams: params });
}

/**
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.query] - `(sql, params)` resolving to rows.
 * @param {Object} [dependencies.registry] - The external services registry
 *     (its collectReportContributions).
 * @param {Object} [dependencies.itemTypes] - The item type registry; the
 *     default one, read on first use.
 * @param {Object} [dependencies.audit] - The audit helpers.
 */
export function createActivityReportsRouter({
    query = rpgQuery,
    registry = externalServicesRegistry,
    itemTypes = null,
    audit = {
        createActivityReportExportLog,
        markActivityReportExportCompleted,
        markActivityReportExportFailed,
    },
} = {}) {
    const router = express.Router();
    const itemTypeRegistry = () => itemTypes ?? getItemTypeRegistry();

    async function loadReportContext(req, res) {
        if (!requireRole(req, res, "P")) {
            return null;
        }

        const sessionId = parseSessionId(req.params.session_id);
        if (!sessionId) {
            res.status(400).json({
                status: "err", error: "Invalid or missing required parameter: session_id.",
            });
            return null;
        }

        const [activity] = await query(TEACHER_ACTIVITY_SQL, [sessionId, req.session.uid]);
        if (!activity) {
            res.status(404).json({
                status: "err", error: "No activity found for the given session.",
            });
            return null;
        }
        return { activity, sessionId };
    }

    async function loadSessionChatScope(sessionId) {
        const [phaseItemRows, groupRows, roomRows] = await Promise.all([
            query(buildSessionPhaseItemsSql(), [sessionId]),
            query(buildSessionGroupsSql(), [sessionId]),
            query(buildSessionRoomsSql(), [sessionId]),
        ]);
        return buildSessionChatScope(phaseItemRows, groupRows, roomRows);
    }

    async function loadServiceAgents(serviceIds) {
        return query(buildExternalServiceAgentsSql(), [serviceIds]);
    }

    // A report's CSV with the contributions of the services that worked in
    // its session (report-building, #945). Without contributions, the CSV is
    // the report's own.
    async function buildReport(context, {
        reportType, itemType = null, columns, rows, filenamePrefix,
    }) {
        const report = await buildReportWithContributions({
            reportType:       CONTRIBUTION_REPORT_TYPES[reportType],
            sessionId:        context.sessionId,
            itemType,
            columns,
            rows,
            collect:          (...args) => registry.collectReportContributions(...args),
            loadSessionScope: loadSessionChatScope,
            loadServiceAgents,
        });

        const content = buildCsv(report.columns, report.rows);
        const timestamp = buildTimestampForFilename();
        const filename = `${filenamePrefix}_${context.sessionId}-${timestamp}.csv`;

        return {
            content,
            filename,
            rowCount:      report.rows.length,
            byteCount:     Buffer.byteLength(content, "utf8"),
            contentSha256: hashContent(content),
            metadata:      {
                contributions: report.contributions,
                ...(report.collectionFailed ? { contributionsCollection: "failed" } : {}),
            },
        };
    }

    async function buildResponsesReport(context, { itemType, includeSuperseded }) {
        const columns = responsesReportColumns(itemType, {
            includeSuperseded, registry: itemTypeRegistry(),
        });
        const sqlRows = await query(buildResponsesReportSql({ includeSuperseded }),
            [context.sessionId, itemType]);
        return buildReport(context, {
            reportType:     "full_report",
            itemType,
            columns,
            rows:           responsesReportRows(sqlRows, { registry: itemTypeRegistry() }),
            filenamePrefix: `responses_${itemType}`,
        });
    }

    async function buildChatTranscript(context, { includeSuperseded }) {
        const sql = buildChatTranscriptSql({ includeSuperseded });
        const rows = await query(sql, [context.sessionId]);
        return buildReport(context, {
            reportType:     "chat_transcript",
            columns:        chatTranscriptColumns({ includeSuperseded }),
            rows,
            filenamePrefix: "chat",
        });
    }

    // `parse(req)` reads the report's own parameters once the teacher's
    // access is checked: `{ itemType?, metadata?, build }`, or null after
    // answering 400.
    async function processReportRequest(req, res, { reportType, parse }) {
        const context = await loadReportContext(req, res);
        if (!context) {
            return;
        }
        const parsed = parse(req, res);
        if (!parsed) {
            return;
        }
        const { itemType = null, metadata = {}, build } = parsed;

        const exportLog = await audit.createActivityReportExportLog({
            req,
            activity:     context.activity,
            itemType,
            reportType,
            exportFormat: "csv",
            metadata:     {
                route:        req.originalUrl,
                activityName: context.activity.name,
                ...metadata,
            },
        });

        let reportResult;
        try {
            reportResult = await build(context);
        } catch (error) {
            await audit.markActivityReportExportFailed(exportLog.id, {
                errorMessage: error.message,
                metadata:     {
                    failureCode: error.code || "REPORT_EXPORT_FAILED",
                },
            });
            throw error;
        }

        const report = await audit.markActivityReportExportCompleted(exportLog.id, {
            rowCount:      reportResult.rowCount,
            byteCount:     reportResult.byteCount,
            contentSha256: reportResult.contentSha256,
            metadata:      reportResult.metadata,
        });

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${reportResult.filename}"`);
        res.setHeader("X-Activity-Report-Export-Id", String(report?.id || exportLog.id));
        return res.status(200).send(reportResult.content);
    }

    router.get("/activity/:session_id/reports", async (req, res) => {
        try {
            const context = await loadReportContext(req, res);
            if (!context) {
                return;
            }
            const rows = await query(buildSessionItemTypesSql(), [context.sessionId]);
            return res.status(200).json({
                sessionId: context.sessionId,
                itemTypes: rows.map(row => row.item_type),
            });
        } catch (error) {
            console.error("Error in GET /activity/:session_id/reports:", error);
            return res.status(500).json({ status: "err", error: "Internal server error." });
        }
    });

    function includeSupersededOf(req) {
        return req.query[INCLUDE_SUPERSEDED_PARAMETER] === "true";
    }

    function parseChatTranscript(req) {
        const includeSuperseded = includeSupersededOf(req);
        return {
            metadata: { includeSuperseded },
            build:    context => buildChatTranscript(context, { includeSuperseded }),
        };
    }

    // The item type must be registered and available: the registry has the
    // columns and rows of those only.
    function parseResponsesReport(req, res) {
        const itemType = req.query[ITEM_TYPE_PARAMETER];
        if (typeof itemType !== "string" || !itemTypeRegistry().isAvailable(itemType)) {
            res.status(400).json({
                status: "err",
                error:  `Invalid or missing required parameter: ${ITEM_TYPE_PARAMETER}.`,
            });
            return null;
        }
        const includeSuperseded = includeSupersededOf(req);
        return {
            itemType,
            metadata: { includeSuperseded },
            build:    context => buildResponsesReport(context, { itemType, includeSuperseded }),
        };
    }

    router.get("/activity/:session_id/full_report", async (req, res) => {
        try {
            return await processReportRequest(req, res, {
                reportType: "full_report",
                parse:      parseResponsesReport,
            });
        } catch (error) {
            console.error("Error in GET /activity/:session_id/full_report:", error);
            return res.status(500).json({ status: "err", error: "Internal server error." });
        }
    });

    router.get("/activity/:session_id/chat_transcript", async (req, res) => {
        try {
            return await processReportRequest(req, res, {
                reportType: "chat_transcript",
                parse:      parseChatTranscript,
            });
        } catch (error) {
            console.error("Error in GET /activity/:session_id/chat_transcript:", error);
            return res.status(500).json({ status: "err", error: "Internal server error." });
        }
    });

    return router;
}

export default createActivityReportsRouter();
