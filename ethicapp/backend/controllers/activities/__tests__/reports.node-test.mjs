// The activity reports of the generic model (#1375, epic #1364): the SQL of
// the responses report per item type and of the chat transcript by room, the
// responses CSV's columns and rows (position from 1, itemText of the revision
// answered, every iteration, superseded instances on request), the
// transcript's closed rooms on request (#1421), and the routes with fakes for
// the database, the external services registry and the audit.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import express from "express";

import {
    CHAT_TRANSCRIPT_COLUMNS,
    RESPONSES_REPORT_COMMON_COLUMNS,
    ROOM_CLOSED_AT_COLUMN,
    SUPERSEDED_COLUMN,
    buildChatTranscriptSql,
    buildExternalServiceAgentsSql,
    buildResponsesReportSql,
    buildSessionGroupsSql,
    buildSessionItemTypesSql,
    buildSessionPhaseItemsSql,
    buildSessionRoomsSql,
    chatTranscriptColumns,
} from "../report-query-builders.js";
import { responsesReportColumns, responsesReportRows } from "../report-rows.js";
import { buildCsv } from "../csv-builder.js";
import { createActivityReportsRouter } from "../reports.js";
import { chatMessageAuthorSql } from "../../../helpers/chat-helper.js";

const BOM = "﻿";
const ITEM_TYPE = "semantic-differential";
const KEY_A = "0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d";
const KEY_B = "5d2e8a71-3c4f-4b9e-8a1d-2f6c7b0e9d13";
const SD_COLUMNS = ["left_pole", "right_pole", "max_scale_range", "selected_value", "comment"];

function definition(overrides = {}) {
    return {
        q_text:                                "**¿Qué harías?**\\\nPiensa en *Sebastián*.",
        q_text_content_type:                   "text/markdown",
        l_pole:                                "No",
        r_pole:                                "Sí",
        points:                                7,
        just_required:                         false,
        justification_minimum_length_required: false,
        min_just_length:                       0,
        ...overrides,
    };
}

// A `buildResponsesReportSql()` row.
function sqlResponse(id, overrides = {}) {
    return {
        id,
        user_id:          31,
        team_id:          4,
        name:             "Ana",
        gender:           "F",
        phase_number:     1,
        item_key:         KEY_A,
        position:         0,
        iteration:        1,
        item_revision:    1,
        time:             new Date("2026-10-01T10:00:00.000Z"),
        superseded:       false,
        phase_id:         71,
        item_instance_id: 81,
        item_type:        ITEM_TYPE,
        definition:       definition(),
        body:             { value: 5, justification: "Porque sí" },
        ...overrides,
    };
}

// The data lines of a CSV, as arrays of fields (no field holds a quote or a
// newline in these tests, except where a test reads lines itself).
function csvRecords(csv) {
    return csv.slice(BOM.length).trimEnd().split("\n")
        .map(line => line.slice(1, -1).split("\",\""));
}

// ─── SQL ────────────────────────────────────────────────────────────────────

describe("the responses report's SQL (#1375)", () => {
    it("reads every iteration of the session's responses to items of one type", () => {
        const sql = buildResponsesReportSql();
        assert.match(sql, /FROM responses AS r\s+INNER JOIN item_instances AS ii\s+ON ii\.id = r\.item_instance_id/u);
        assert.match(sql, /WHERE ii\.session_id = \$1\s+AND ii\.item_type = \$2/u);
        assert.match(sql, /r\.iteration,\s+r\.item_revision,\s+r\.submitted_at AS time/u);
        assert.match(sql, /ORDER BY st\.number, ii\.position, ii\.id, u\.name, r\.user_id, r\.iteration/u);
        assert.doesNotMatch(sql, /MAX\(|DISTINCT ON|LIMIT/u, "no iteration is left out");
    });

    it("leaves out superseded item instances unless they are asked for", () => {
        assert.match(buildResponsesReportSql(), /AND ii\.superseded_at IS NULL/u);
        assert.doesNotMatch(buildResponsesReportSql({ includeSuperseded: true }),
            /AND ii\.superseded_at IS NULL/u);
        for (const sql of [buildResponsesReportSql(), buildResponsesReportSql({ includeSuperseded: true })]) {
            assert.match(sql, /ii\.superseded_at IS NOT NULL AS superseded/u);
        }
    });

    it("takes the group the response stored and the participant's stored name", () => {
        const sql = buildResponsesReportSql();
        assert.match(sql, /r\.group_id AS team_id/u);
        assert.match(sql, /u\.name,\s+u\.sex AS gender/u);
        assert.doesNotMatch(sql, /\brut\b|differential|teamusers/iu);
    });

    it("selects the keys the rows are built from, which add no CSV column", () => {
        const sql = buildResponsesReportSql();
        assert.match(sql, /st\.id AS phase_id,\s+ii\.id AS item_instance_id,\s+ii\.item_type,\s+COALESCE\(iir\.definition, ii\.definition\) AS definition,\s+r\.body/u);
        const keys = ["phase_id", "item_instance_id", "item_type", "definition", "body"];
        assert.deepEqual(keys.filter(key => responsesReportColumns(ITEM_TYPE, { includeSuperseded: true })
            .includes(key)), []);
    });

    it("reads the definition of the revision each response answered, else the instance's (#1421)", () => {
        for (const sql of [buildResponsesReportSql(), buildResponsesReportSql({ includeSuperseded: true })]) {
            assert.match(sql, /LEFT JOIN item_instance_revisions AS iir\s+ON iir\.item_instance_id = r\.item_instance_id\s+AND iir\.revision = r\.item_revision/u);
            assert.match(sql, /COALESCE\(iir\.definition, ii\.definition\) AS definition/u);
            assert.doesNotMatch(sql, /corrected_by/u, "the corrector is not read");
        }
    });
});

describe("the chat transcript's SQL (#1375)", () => {
    it("reads every message of the session's open rooms", () => {
        const sql = buildChatTranscriptSql();
        assert.match(sql, /FROM chat_messages AS cm\s+INNER JOIN chat_rooms AS cr\s+ON cr\.id = cm\.chat_room_id/u);
        assert.match(sql, /WHERE cr\.session_id = \$1\s+AND cr\.closed_at IS NULL\s+ORDER BY/u);
        assert.match(sql, /ORDER BY st\.number, cr\.group_id, cr\.id, cm\.created_at, cm\.id/u);
        assert.doesNotMatch(sql, /differential_chat|\bchat AS\b|\brut\b/iu);
    });

    it("includes the rooms a phase restart closed on request, with when they closed (#1421)", () => {
        const sql = buildChatTranscriptSql({ includeSuperseded: true });
        assert.match(sql, /WHERE cr\.session_id = \$1\s+ORDER BY/u);
        assert.doesNotMatch(sql, /closed_at IS NULL/u);
        for (const variant of [sql, buildChatTranscriptSql()]) {
            assert.match(variant, /cr\.closed_at AS room_closed_at/u);
        }
    });

    it("attributes a message to its participant or external agent, with the agent's per-room name (#1026)", () => {
        const sql = buildChatTranscriptSql();
        // The room transcript's author columns and joins (helpers/chat-helper.js).
        const author = chatMessageAuthorSql("cm");
        assert.ok(sql.includes(author.columns) && sql.includes(author.joins));
        assert.match(sql, /LEFT JOIN users AS u\s+ON u\.id = cm\.user_id/u);
        assert.match(sql, /LEFT JOIN external_service_agents AS esa\s+ON esa\.id = cm\.external_agent_id/u);
        assert.match(sql, /WHEN esa\.id IS NOT NULL THEN 'external_service'/u);
        assert.match(sql, /COALESCE\([\s\S]*external_service_results AS author_result[\s\S]*\) END, esa\.display_name, u\.name\) AS author_name/u);
        assert.match(sql, /author_result_user\.anonymized_at IS NULL/u);
        assert.match(sql, /esa\.service_id AS external_service_id/u);
    });

    it("names the room, its group, the message it answers and the item it is about", () => {
        const sql = buildChatTranscriptSql();
        assert.match(sql, /cm\.chat_room_id,\s+st\.number AS phase_number,\s+cr\.group_id AS team_id/u);
        assert.match(sql, /cm\.parent_id AS reply_to,\s+ii\.item_key/u);
        assert.match(sql, /LEFT JOIN item_instances AS ii\s+ON ii\.id = cm\.item_instance_id/u);
    });

    it("selects the row keys of report-building, which add no CSV column", () => {
        const sql = buildChatTranscriptSql();
        assert.match(sql, /cr\.phase_id,\s+cm\.item_instance_id,\s+cm\.external_service_result_id,[\s\S]*esa\.display_name AS external_agent_name\s+FROM/u);
        const keys = ["phase_id", "item_instance_id", "external_service_result_id", "external_agent_name"];
        assert.deepEqual(keys.filter(key => CHAT_TRANSCRIPT_COLUMNS.includes(key)), []);
    });

    it("has the room_closed_at column only when closed rooms are included", () => {
        assert.deepEqual(chatTranscriptColumns(), [...CHAT_TRANSCRIPT_COLUMNS]);
        assert.deepEqual(chatTranscriptColumns({ includeSuperseded: true }),
            [...CHAT_TRANSCRIPT_COLUMNS, ROOM_CLOSED_AT_COLUMN]);
        assert.equal(CHAT_TRANSCRIPT_COLUMNS.includes(ROOM_CLOSED_AT_COLUMN), false);
    });
});

describe("the session's item types and contributed rows' scope (#1375)", () => {
    it("lists each item type of the session's item instances once, superseded ones included", () => {
        const sql = buildSessionItemTypesSql();
        assert.match(sql, /FROM item_instances AS ii[\s\S]*WHERE ii\.session_id = \$1\s+GROUP BY ii\.item_type/u);
        assert.doesNotMatch(sql, /superseded_at/u);
    });

    it("reads the session's phases with their item instances, groups and rooms", () => {
        assert.match(buildSessionPhaseItemsSql(),
            /FROM stages AS st\s+LEFT JOIN item_instances AS ii\s+ON ii\.phase_id = st\.id\s+WHERE st\.sesid = \$1/u);
        assert.match(buildSessionGroupsSql(), /FROM teams AS t\s+WHERE t\.sesid = \$1/u);
        assert.match(buildSessionRoomsSql(), /cr\.group_id AS team_id,\s+cr\.closed_at\s+FROM/u);
        assert.match(buildSessionRoomsSql(),
            /FROM chat_rooms AS cr\s+WHERE cr\.session_id = \$1\s+ORDER BY cr\.phase_id, cr\.group_id, cr\.closed_at IS NULL DESC, cr\.id DESC/u);
        assert.match(buildExternalServiceAgentsSql(), /WHERE esa\.service_id = ANY\(\$1::text\[\]\)/u);
    });
});

// ─── Columns and rows ───────────────────────────────────────────────────────

describe("the responses CSV's columns and rows (#1375)", () => {
    it("has the common columns, then the item type's own, without the question twice", () => {
        assert.deepEqual([...RESPONSES_REPORT_COMMON_COLUMNS], [
            "id", "user_id", "team_id", "name", "gender", "phase_number", "item_key", "position",
            "item_text", "iteration", "item_revision", "time",
        ]);
        const columns = responsesReportColumns(ITEM_TYPE);
        assert.deepEqual(columns, [...RESPONSES_REPORT_COMMON_COLUMNS, ...SD_COLUMNS]);
        assert.ok(!columns.includes("question_text") && !columns.includes(SUPERSEDED_COLUMN));
        assert.deepEqual(columns.filter(column => /rut/iu.test(column)), []);
    });

    it("adds the superseded column after the common ones on request", () => {
        assert.deepEqual(responsesReportColumns(ITEM_TYPE, { includeSuperseded: true }),
            [...RESPONSES_REPORT_COMMON_COLUMNS, SUPERSEDED_COLUMN, ...SD_COLUMNS]);
    });

    it("refuses an unavailable or unknown type, and a type whose columns repeat a common one", () => {
        assert.throws(() => responsesReportColumns("rankable-list"), { code: "unavailable-type" });
        assert.throws(() => responsesReportColumns("essay"), { code: "unknown-type" });
        const registry = { reportColumns: () => ["comment", "item_text"] };
        assert.throws(() => responsesReportColumns("custom", { registry }),
            /declares report columns of the common ones: item_text/u);
    });

    it("shows the position from 1 and the item's text as itemText renders it", () => {
        const [first, second] = responsesReportRows([
            sqlResponse(1),
            sqlResponse(2, {
                item_key:         KEY_B,
                position:         3,
                item_instance_id: 82,
                definition:       definition({ q_text: "  Plain **text**  ", q_text_content_type: "text/plain" }),
            }),
        ]);

        assert.equal(first.position, 1);
        assert.equal(first.item_text, "¿Qué harías?\nPiensa en Sebastián.");
        assert.equal(second.position, 4);
        assert.equal(second.item_text, "  Plain **text**  ");
        assert.deepEqual(SD_COLUMNS.map(column => first[column]), ["No", "Sí", 7, 5, "Porque sí"]);
        // The keys stay for report-building; the CSV writes only its columns.
        assert.equal(first.item_instance_id, 81);
    });

    it("keeps every iteration, each with the item revision it answered", () => {
        const rows = responsesReportRows([
            sqlResponse(1),
            sqlResponse(2, { iteration: 2, body: { value: 6 } }),
            sqlResponse(3, { iteration: 3, item_revision: 2, body: { value: 2, justification: "  " } }),
        ]);

        assert.deepEqual(rows.map(row => [row.id, row.iteration, row.item_revision, row.selected_value,
            row.comment]), [[1, 1, 1, 5, "Porque sí"], [2, 2, 1, 6, null], [3, 3, 2, 2, null]]);
    });

    it("gives each revision its own text, a response's revision's (#1421)", () => {
        const rows = responsesReportRows([
            sqlResponse(1, { definition: definition({ q_text: "First wording", q_text_content_type: "text/plain" }) }),
            sqlResponse(2, { item_revision: 2, user_id:       32,
                definition:    definition({ q_text:              "Second wording", q_text_content_type: "text/plain",
                    l_pole:              "Never" }) }),
            sqlResponse(3, { user_id:    33,
                definition: definition({ q_text: "First wording", q_text_content_type: "text/plain" }) }),
        ]);

        assert.deepEqual(rows.map(row => [row.id, row.item_revision, row.item_text, row.left_pole]), [
            [1, 1, "First wording", "No"],
            [2, 2, "Second wording", "Never"],
            [3, 1, "First wording", "No"],
        ]);
    });

    it("writes a superseded instance's responses with the superseded column", () => {
        const columns = responsesReportColumns(ITEM_TYPE, { includeSuperseded: true });
        const csv = buildCsv(columns, responsesReportRows([
            sqlResponse(1, { superseded: true, definition: definition({ q_text: "Old" }) }),
            sqlResponse(2, { item_instance_id: 83, definition: definition({ q_text: "New" }) }),
        ]));
        const [header, ...records] = csvRecords(csv);
        const index = header.indexOf(SUPERSEDED_COLUMN);

        assert.equal(index, RESPONSES_REPORT_COMMON_COLUMNS.length);
        assert.deepEqual(records.map(record => [record[0], record[header.indexOf("item_text")], record[index]]),
            [["1", "Old", "true"], ["2", "New", "false"]]);
    });

    it("writes the CSV with a header and every field quoted", () => {
        const csv = buildCsv(responsesReportColumns(ITEM_TYPE), responsesReportRows([sqlResponse(1)]));
        assert.equal(csv, `${BOM}${[
            "\"id\",\"user_id\",\"team_id\",\"name\",\"gender\",\"phase_number\",\"item_key\",\"position\","
                + "\"item_text\",\"iteration\",\"item_revision\",\"time\",\"left_pole\",\"right_pole\","
                + "\"max_scale_range\",\"selected_value\",\"comment\"",
            `"1","31","4","Ana","F","1","${KEY_A}","1","¿Qué harías?\nPiensa en Sebastián.","1","1",`
                + "\"2026-10-01T10:00:00.000Z\",\"No\",\"Sí\",\"7\",\"5\",\"Porque sí\"",
        ].join("\n")}\n`);
    });
});

// ─── Routes ─────────────────────────────────────────────────────────────────

const TEACHER = { uid: 7, role: "P" };
const ACTIVITY = { activity_id: 3, session_id: 12, design_id: 5, creator: 7, name: "Ethics", description: "" };

function fakeDatabase({ activity = ACTIVITY, itemTypes = [ITEM_TYPE], responses = [], messages = [] } = {}) {
    const calls = [];
    async function query(sql, params) {
        calls.push({ sql, params });
        if (/FROM activity\s+INNER JOIN sessions/u.test(sql)) {
            return activity && params[1] === activity.creator ? [activity] : [];
        }
        if (/SELECT ii\.item_type\s+FROM item_instances/u.test(sql)) {
            return itemTypes.map(itemType => ({ item_type: itemType }));
        }
        if (/FROM responses AS r/u.test(sql)) {
            return responses;
        }
        if (/FROM chat_messages AS cm/u.test(sql)) {
            return messages;
        }
        return [];
    }
    return { query, calls };
}

function fakeAudit() {
    const calls = [];
    return {
        calls,
        async createActivityReportExportLog(args) {
            calls.push(["create", args]);
            return { id: 40 };
        },
        async markActivityReportExportCompleted(id, args) {
            calls.push(["completed", id, args]);
            return { id };
        },
        async markActivityReportExportFailed(id, args) {
            calls.push(["failed", id, args]);
            return { id };
        },
    };
}

async function request(router, path, session = TEACHER) {
    const app = express();
    app.use((req, res, next) => {
        req.session = session ?? undefined;
        next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
        // Keeps the CSV's byte order mark, which text() drops.
        const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());
        return {
            status:      response.status,
            text,
            json:        response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null,
            disposition: response.headers.get("content-disposition"),
            exportId:    response.headers.get("x-activity-report-export-id"),
        };
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
}

function routerWith({ database = fakeDatabase(), audit = fakeAudit(), collect = async () => [] } = {}) {
    const collected = [];
    const router = createActivityReportsRouter({
        query:    database.query,
        registry: {
            async collectReportContributions(reportType, context, options) {
                collected.push({ reportType, context, options });
                return collect(reportType, context, options);
            },
        },
        audit,
    });
    return { router, database, audit, collected };
}

async function quietly(fn) {
    const originalError = console.error;
    console.error = () => {};
    try {
        return await fn();
    } finally {
        console.error = originalError;
    }
}

describe("the report routes (#1375)", () => {
    it("lists the activity's item types for its teacher", async () => {
        const { router } = routerWith({
            database: fakeDatabase({ itemTypes: [ITEM_TYPE, "rankable-list"] }),
        });
        const response = await request(router, "/activity/12/reports");
        assert.equal(response.status, 200);
        assert.deepEqual(response.json, { sessionId: 12, itemTypes: [ITEM_TYPE, "rankable-list"] });
    });

    it("answers 401, 403 and 404 before reading the item type", async () => {
        const { router, audit } = routerWith();
        for (const path of ["/activity/12/reports", "/activity/12/full_report?item_type=essay",
            "/activity/12/chat_transcript"]) {
            assert.equal((await request(router, path, null)).status, 401, path);
            assert.equal((await request(router, path, { uid: 31, role: "A" })).status, 403, path);
            assert.equal((await request(router, path, { uid: 8, role: "P" })).status, 404, path);
        }
        assert.equal((await request(router, "/activity/abc/reports")).status, 400);
        assert.deepEqual(audit.calls, []);
    });

    it("answers 400 without an audit row for a missing, unknown or unavailable item type", async () => {
        const { router, audit } = routerWith();
        for (const query of ["", "?item_type=essay", "?item_type=rankable-list", "?item_type=a&item_type=b"]) {
            const response = await request(router, `/activity/12/full_report${query}`);
            assert.equal(response.status, 400, query);
            assert.equal(response.json.error, "Invalid or missing required parameter: item_type.");
        }
        assert.deepEqual(audit.calls, []);
    });

    it("exports the responses CSV of one item type, audited with the item type", async () => {
        const { router, audit, collected, database } = routerWith({
            database: fakeDatabase({ responses: [sqlResponse(1), sqlResponse(2, { iteration: 2 })] }),
        });
        const response = await request(router, `/activity/12/full_report?item_type=${ITEM_TYPE}`);

        assert.equal(response.status, 200);
        assert.match(response.disposition,
            /^attachment; filename="responses_semantic-differential_12-\d{8}-\d{6}\.csv"$/u);
        assert.equal(response.exportId, "40");
        const [header, first, , second] = response.text.slice(BOM.length).split("\n");
        assert.equal(header, responsesReportColumns(ITEM_TYPE).map(column => `"${column}"`).join(","));
        assert.match(first, /^"1","31","4","Ana","F","1","[^"]+","1","¿Qué harías\?$/u);
        assert.match(second, /^"2",/u);

        const responsesQuery = database.calls.find(call => /FROM responses AS r/u.test(call.sql));
        assert.deepEqual(responsesQuery.params, [12, ITEM_TYPE]);
        assert.match(responsesQuery.sql, /AND ii\.superseded_at IS NULL/u);

        assert.equal(collected.length, 1);
        assert.equal(collected[0].reportType, "responses");
        assert.equal(collected[0].context.itemType, ITEM_TYPE);
        assert.equal(collected[0].context.contextVersion, 2);
        assert.deepEqual(collected[0].context.rows.map(row => row.responseId), [1, 2]);

        const [create, completed] = audit.calls;
        assert.equal(create[0], "create");
        assert.equal(create[1].itemType, ITEM_TYPE);
        assert.equal(create[1].reportType, "full_report");
        assert.ok(!Object.hasOwn(create[1], "designType"));
        assert.deepEqual(create[1].metadata, {
            route:             `/activity/12/full_report?item_type=${ITEM_TYPE}`,
            activityName:      "Ethics",
            includeSuperseded: false,
        });
        assert.equal(completed[0], "completed");
        assert.equal(completed[2].rowCount, 2);
    });

    it("includes superseded item instances on request, with their column", async () => {
        const { router, database, audit } = routerWith({
            database: fakeDatabase({ responses: [sqlResponse(1, { superseded: true })] }),
        });
        const response = await request(router,
            `/activity/12/full_report?item_type=${ITEM_TYPE}&include_superseded=true`);

        assert.equal(response.status, 200);
        const header = response.text.slice(BOM.length).split("\n")[0];
        assert.ok(header.includes("\"time\",\"superseded\",\"left_pole\""));
        const responsesQuery = database.calls.find(call => /FROM responses AS r/u.test(call.sql));
        assert.doesNotMatch(responsesQuery.sql, /AND ii\.superseded_at IS NULL/u);
        assert.equal(audit.calls[0][1].metadata.includeSuperseded, true);
    });

    it("exports the chat transcript without an item type", async () => {
        const message = {
            id:                         501,
            chat_room_id:               91,
            phase_number:               1,
            team_id:                    4,
            user_id:                    31,
            external_agent_id:          null,
            author_role:                "A",
            author_name:                "Ana",
            gender:                     "F",
            external_service_id:        null,
            message:                    "=1+1",
            reply_to:                   null,
            item_key:                   KEY_A,
            time:                       new Date("2026-10-01T10:00:00.000Z"),
            phase_id:                   71,
            item_instance_id:           81,
            external_service_result_id: null,
            external_agent_name:        null,
        };
        const { router, audit, collected } = routerWith({ database: fakeDatabase({ messages: [message] }) });
        const response = await request(router, "/activity/12/chat_transcript");

        assert.equal(response.status, 200);
        assert.match(response.disposition, /filename="chat_12-\d{8}-\d{6}\.csv"/u);
        assert.equal(response.text, `${BOM}${CHAT_TRANSCRIPT_COLUMNS.map(column => `"${column}"`).join(",")}\n`
            + `"501","91","1","4","31","","A","Ana","F","","'=1+1","","${KEY_A}","2026-10-01T10:00:00.000Z"\n`);
        assert.equal(collected[0].reportType, "chat_transcript");
        assert.equal(collected[0].context.itemType, null);
        assert.equal(audit.calls[0][1].itemType, null);
        assert.equal(audit.calls[0][1].reportType, "chat_transcript");
        assert.equal(audit.calls[0][1].metadata.includeSuperseded, false);
    });

    it("includes the closed rooms on request, with the room_closed_at column (#1421)", async () => {
        const row = (id, chatRoomId, roomClosedAt) => ({
            id, chat_room_id:               chatRoomId, phase_number:               1, team_id:                    4, user_id:                    31,
            external_agent_id:          null, author_role:                "A", author_name:                "Ana", gender:                     "F",
            external_service_id:        null, message:                    `Message ${id}`, reply_to:                   null, item_key:                   null,
            time:                       new Date("2026-10-01T10:00:00.000Z"), room_closed_at:             roomClosedAt,
            phase_id:                   71, item_instance_id:           null, external_service_result_id: null,
            external_agent_name:        null,
        });
        const { router, database, audit } = routerWith({ database: fakeDatabase({ messages: [
            row(501, 90, new Date("2026-10-01T09:30:00.000Z")),
            row(502, 91, null),
        ] }) });
        const response = await request(router, "/activity/12/chat_transcript?include_superseded=true");

        assert.equal(response.status, 200);
        const [header, ...records] = csvRecords(response.text);
        assert.deepEqual(header, [...CHAT_TRANSCRIPT_COLUMNS, ROOM_CLOSED_AT_COLUMN]);
        assert.deepEqual(records.map(record => [record[0], record[1], record.at(-1)]),
            [["501", "90", "2026-10-01T09:30:00.000Z"], ["502", "91", ""]]);
        const transcriptQuery = database.calls.find(call => /FROM chat_messages AS cm/u.test(call.sql));
        assert.doesNotMatch(transcriptQuery.sql, /closed_at IS NULL/u);
        assert.equal(audit.calls[0][1].metadata.includeSuperseded, true);

        // Any other value leaves the closed rooms out.
        const other = routerWith();
        await request(other.router, "/activity/12/chat_transcript?include_superseded=1");
        assert.match(other.database.calls.find(call => /FROM chat_messages AS cm/u.test(call.sql)).sql,
            /AND cr\.closed_at IS NULL/u);
    });

    it("marks the audit row failed and answers 500 when the report cannot be built", async () => {
        const { router, audit } = routerWith({
            database: fakeDatabase({ responses: [sqlResponse(1, { definition: { q_text: 3 } })] }),
        });
        const response = await quietly(() => request(router, `/activity/12/full_report?item_type=${ITEM_TYPE}`));

        assert.equal(response.status, 500);
        assert.deepEqual(audit.calls.map(call => call[0]), ["create", "failed"]);
        assert.equal(audit.calls[1][2].metadata.failureCode, "invalid-definition");
    });
});
