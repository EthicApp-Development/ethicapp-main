// Integration test for V57 (epic #1364, sub-issue #1380): the removal of the
// legacy activity tables and the wipe of every activity.
//
// V57 cannot be replayed inside a transaction of the shared database, which
// is already at V57 or later: its legacy tables are gone. So the test builds
// a database of its own on the same server, applies V1 to V56 there as
// Flyway would (each file in a transaction, in version order), seeds it with
// legacy and generic activities, applies V57 and checks the result. The
// database is dropped at the end, also when a check fails.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database whose role may create databases (the postgres
// superuser of the TESTING.md container). The test is skipped, with a
// message, when the role may not.

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import pg from "pg";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const MIGRATIONS_URL = new URL("../../../../database/migrations/", import.meta.url);

const LEGACY_TABLES = Object.freeze([
    "differential", "differential_selection", "differential_chat",
    "actors", "actor_selection", "chat", "jigsaw_role", "jigsaw_users",
]);

const DROPPED_COLUMNS = Object.freeze([
    ["external_service_jobs", "question_id"],
    ["external_service_jobs", "source_kind"],
    ["external_service_jobs", "source_id"],
    ["external_service_results", "question_id"],
    ["external_service_mediation_decisions", "question_id"],
    ["external_service_mediation_decisions", "window_chat_message_ids"],
    ["external_service_mediation_decisions", "intervention_chat_message_id"],
    ["external_service_mediation_decisions", "coverage_evidence_chat_message_ids"],
    ["activity_report_exports", "design_type"],
    ["designs", "locked"],
]);

// Every table whose rows belong to an activity: after V57 none has a row.
const ACTIVITY_TABLES = Object.freeze([
    "sessions", "stages", "teams", "teamusers", "sesusers", "activity",
    "activity_design_analyses", "activity_report_exports", "activity_finalizations",
    "activity_participant_pseudonyms", "item_instances", "responses", "chat_rooms",
    "chat_messages", "external_service_mediation_decisions",
    "external_service_mediation_decision_messages",
]);

const SNAPSHOT = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Generic design",
    phases:        [],
});

let admin = null;
let client = null;
let databaseName = null;
let skipReason = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

// The versioned migrations, in version order (V1, V2, ..., V10, ...).
async function migrationFiles() {
    const names = (await readdir(MIGRATIONS_URL))
        .map(name => ({ name, match: /^V(\d+)__.+\.sql$/u.exec(name) }))
        .filter(({ match }) => match)
        .map(({ name, match }) => ({ name, version: Number(match[1]) }));
    return names.sort((left, right) => left.version - right.version);
}

async function applyMigration(name) {
    const sql = await readFile(new URL(name, MIGRATIONS_URL), "utf8");
    await client.query("BEGIN");
    try {
        await client.query(sql);
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`${name} failed: ${error.message}`, { cause: error });
    }
}

async function one(sql, params = []) {
    const { rows } = await client.query(sql, params);
    return rows[0];
}

async function id(sql, params = []) {
    return (await one(sql, params)).id;
}

async function count(table) {
    return Number((await one(`SELECT count(*) AS n FROM ${table}`)).n);
}

// What V57 must keep, as rows ordered by key, to compare before and after.
async function keptRows() {
    const read = async sql => (await client.query(sql)).rows;
    return {
        users:          await read("SELECT id, mail FROM users ORDER BY id"),
        cases:          await read("SELECT id, title, case_uuid FROM ethical_cases ORDER BY id"),
        designs:        await read("SELECT id, design_uuid, design, case_id FROM designs ORDER BY id"),
        designAnalyses: await read(
            "SELECT design_id, service_id, status, job_id FROM design_analyses ORDER BY design_id, service_id"),
        caseAnalyses: await read(
            "SELECT case_id, service_id, status, job_id FROM case_analyses ORDER BY case_id, service_id"),
        takeoutRequests: await read("SELECT id, user_id, status FROM takeout_requests ORDER BY id"),
    };
}

// Two finished and unfinished legacy activities and a generic one, with
// everything that hangs from them, and the rows V57 keeps.
async function seedAtV56() {
    const user = async (name, role) => id(
        "INSERT INTO users (name, mail, role) VALUES ($1, $2, $3) RETURNING id;",
        [name, `it-1380-${randomUUID()}@integration.test`, role]);
    const teacher = await user("Teacher", "P");
    const ana = await user("Ana", "A");
    const beto = await user("Beto", "A");

    const caseId = await id(`
        INSERT INTO ethical_cases (title, pdf_path, creator)
        VALUES ('Case', 'cases/1/case.pdf', $1) RETURNING id;`, [teacher]);
    const legacyDesign = await id(`
        INSERT INTO designs (creator, design, case_id, locked)
        VALUES ($1, $2, $3, true) RETURNING id;`,
    [teacher, { type: "semantic_differential", phases: [] }, caseId]);
    const genericDesign = await id(`
        INSERT INTO designs (creator, design, case_id, locked)
        VALUES ($1, $2, $3, true) RETURNING id;`, [teacher, SNAPSHOT, caseId]);

    // A design analysis and a case analysis, each with its job and result,
    // which no activity references.
    const analysisJob = await one(`
        INSERT INTO external_service_jobs (service_id, hook_name, status)
        VALUES ('case-analyst', 'design-analysis-requested', 'completed') RETURNING id;`);
    await client.query(`
        INSERT INTO external_service_results (job_id, service_id, hook_name, status)
        VALUES ($1, 'case-analyst', 'design-analysis-requested', 'completed');`, [analysisJob.id]);
    await client.query(`
        INSERT INTO design_analyses (design_id, service_id, status, job_id)
        VALUES ($1, 'case-analyst', 'ready', $2);`, [genericDesign, analysisJob.id]);
    const caseJob = await one(`
        INSERT INTO external_service_jobs (service_id, hook_name, status)
        VALUES ('case-analyst', 'case-analysis-requested', 'completed') RETURNING id;`);
    await client.query(`
        INSERT INTO case_analyses (case_id, service_id, status, job_id)
        VALUES ($1, 'case-analyst', 'ready', $2);`, [caseId, caseJob.id]);
    // An account's erasure at a service, which belongs to no activity.
    const erasureJob = await one(`
        INSERT INTO external_service_jobs (service_id, hook_name, status, user_id)
        VALUES ('ats', 'user-forgotten', 'completed', $1) RETURNING id;`, [beto]);
    await client.query(
        "INSERT INTO takeout_requests (id, user_id) VALUES ($1, $2);", [randomUUID(), teacher]);
    // A callback that matched no job and names no session.
    await client.query(`
        INSERT INTO external_service_results (service_id, hook_name, status, raw_payload)
        VALUES ('polyadic', 'unknown', 'unknown-correlation', '{"caseId": 4}');`);
    // A tutor's callback that matched no job, whose payload names its
    // activity in the client context: it goes with the activities.
    await client.query(`
        INSERT INTO external_service_results (service_id, hook_name, status, raw_payload)
        VALUES ('ats', 'callback-received', 'failed', $1);`,
    [{ client_context: { sessionId: 1, phaseId: 2 }, feedback: "text" }]);
    await client.query(`
        INSERT INTO external_service_results (service_id, hook_name, status, raw_payload)
        VALUES ('ats', 'callback-received', 'failed', '{"session_id": 3}');`);

    const agent = await id(`
        INSERT INTO external_service_agents (service_id, display_name)
        VALUES ('polyadic', 'Mediator') RETURNING id;`);

    const session = async (name, finished) => {
        const sessionId = await id(`
            INSERT INTO sessions (name, creator, status, finished_at)
            VALUES ($1, $2, $3, $4) RETURNING id;`,
        [name, teacher, finished ? 4 : 2, finished ? new Date() : null]);
        await client.query(
            "INSERT INTO sesusers (sesid, uid) VALUES ($1, $2), ($1, $3), ($1, $4);",
            [sessionId, teacher, ana, beto]);
        const phaseId = await id(`
            INSERT INTO stages (sesid, number, type, chat)
            VALUES ($1, 1, 'team', true) RETURNING id;`, [sessionId]);
        await client.query("UPDATE sessions SET current_stage = $2 WHERE id = $1;",
            [sessionId, phaseId]);
        const groupId = await id(
            "INSERT INTO teams (sesid, stageid) VALUES ($1, $2) RETURNING id;", [sessionId, phaseId]);
        await client.query(
            "INSERT INTO teamusers (tmid, uid) VALUES ($1, $2), ($1, $3);", [groupId, ana, beto]);
        await client.query(`
            INSERT INTO activity_participant_pseudonyms (session_id, user_id, number)
            VALUES ($1, $2, 1), ($1, $3, 2);`, [sessionId, ana, beto]);
        if (finished) {
            await client.query(
                "INSERT INTO activity_finalizations (session_id, ended_phase_id) VALUES ($1, $2);",
                [sessionId, phaseId]);
        }
        return { sessionId, phaseId, groupId };
    };

    // A finished semantic differential activity of the legacy tables,
    // launched twice (two activity rows), with a job, a result and a decision.
    const differential = await session("Legacy differential", true);
    for (let launch = 0; launch < 2; launch += 1) {
        await client.query("INSERT INTO activity (design, session) VALUES ($1, $2);",
            [legacyDesign, differential.sessionId]);
    }
    const questionId = await id(`
        INSERT INTO differential (tleft, tright, orden, sesid, stageid, creator)
        VALUES ('No', 'Yes', 1, $1, $2, $3) RETURNING id;`,
    [differential.sessionId, differential.phaseId, teacher]);
    await client.query(`
        INSERT INTO differential_selection (sel, uid, did, comment)
        VALUES (3, $1, $2, 'Because');`, [ana, questionId]);
    const legacyJob = await one(`
        INSERT INTO external_service_jobs
            (service_id, hook_name, status, session_id, phase_id, question_id, group_id, user_id,
             source_kind, source_id)
        VALUES ('ats', 'student-response-submitted', 'completed', $1, $2, $3, $4, $5,
                'response', 1) RETURNING id;`,
    [differential.sessionId, differential.phaseId, questionId, differential.groupId, ana]);
    const legacyResult = await one(`
        INSERT INTO external_service_results
            (job_id, service_id, hook_name, status, session_id, phase_id, question_id)
        VALUES ($1, 'ats', 'student-response-submitted', 'completed', $2, $3, $4) RETURNING id;`,
    [legacyJob.id, differential.sessionId, differential.phaseId, questionId]);
    const legacyMessage = await id(`
        INSERT INTO differential_chat (uid, did, tmid, content, external_agent_id)
        VALUES ($1, $2, $3, 'Hello', NULL) RETURNING id;`,
    [ana, questionId, differential.groupId]);
    await client.query(`
        INSERT INTO differential_chat (did, tmid, content, external_agent_id, external_service_result_id)
        VALUES ($1, $2, 'Agent', $3, $4);`,
    [questionId, differential.groupId, agent, legacyResult.id]);
    const decisionId = randomUUID();
    await client.query(`
        INSERT INTO external_service_mediation_decisions
            (service_id, decision_id, session_id, phase_id, question_id, group_id, job_id,
             result_id, decided_at, record, window_chat_message_ids)
        VALUES ('polyadic', $1, $2, $3, $4, $5, $6, $7, now(), $8, ARRAY[$9::bigint]);`,
    [decisionId, differential.sessionId, differential.phaseId, questionId, differential.groupId,
        legacyJob.id, legacyResult.id, { decisionId }, legacyMessage]);
    await client.query(`
        INSERT INTO activity_report_exports (session_id, design_id, report_type, design_type)
        VALUES ($1, $2, 'full_report', 'semantic_differential');`,
    [differential.sessionId, legacyDesign]);

    // An unfinished ranking activity with the jigsaw tables.
    const ranking = await session("Legacy ranking", false);
    await client.query("INSERT INTO activity (design, session) VALUES ($1, $2);",
        [legacyDesign, ranking.sessionId]);
    const actor = await id(`
        INSERT INTO actors (name, jorder, stageid) VALUES ('Actor', true, $1) RETURNING id;`,
    [ranking.phaseId]);
    await client.query(`
        INSERT INTO actor_selection (description, uid, actorid, stageid, orden)
        VALUES ('Why', $1, $2, $3, 1);`, [beto, actor, ranking.phaseId]);
    await client.query(`
        INSERT INTO chat (uid, sesid, stageid, tmid, content)
        VALUES ($1, $2, $3, $4, 'Hi');`, [beto, ranking.sessionId, ranking.phaseId, ranking.groupId]);
    const role = await id(
        "INSERT INTO jigsaw_role (name, sesid) VALUES ('Role', $1) RETURNING id;", [ranking.sessionId]);
    await client.query(
        "INSERT INTO jigsaw_users (stageid, userid, roleid) VALUES ($1, $2, $3);",
        [ranking.phaseId, beto, role]);

    // An unfinished activity of the generic model.
    const generic = await session("Generic", false);
    const activityId = await id(`
        INSERT INTO activity (design, session, design_snapshot, design_schema_version)
        VALUES ($1, $2, $3, 'ethicapp-design/v2') RETURNING id;`,
    [genericDesign, generic.sessionId, SNAPSHOT]);
    await client.query(`
        INSERT INTO activity_design_analyses (activity_id, service_id, document_schema, document, source)
        VALUES ($1, 'case-analyst', 'claim-typology/v1', '{}', 'launch');`, [activityId]);
    const itemInstance = await id(`
        INSERT INTO item_instances
            (session_id, phase_id, item_key, position, item_type, definition_schema, definition)
        VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', '{}')
        RETURNING id;`, [generic.sessionId, generic.phaseId, randomUUID()]);
    const responseId = await id(`
        INSERT INTO responses
            (item_instance_id, user_id, group_id, response_schema, body, item_revision)
        VALUES ($1, $2, $3, 'semantic-differential-response/v1', '{"value": 2}', 1) RETURNING id;`,
    [itemInstance, ana, generic.groupId]);
    const room = await id(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id;`,
    [generic.sessionId, generic.phaseId, generic.groupId]);
    const message = await id(`
        INSERT INTO chat_messages (chat_room_id, user_id, content) VALUES ($1, $2, 'Hi') RETURNING id;`,
    [room, beto]);
    const genericJob = await one(`
        INSERT INTO external_service_jobs
            (service_id, hook_name, status, kind, session_id, phase_id, group_id,
             chat_room_id, chat_message_id)
        VALUES ('polyadic', 'chat-message-received', 'completed', 'hook', $1, $2, $3, $4, $5)
        RETURNING id;`, [generic.sessionId, generic.phaseId, generic.groupId, room, message]);
    const genericResult = await one(`
        INSERT INTO external_service_results
            (job_id, service_id, hook_name, status, session_id, response_id)
        VALUES ($1, 'polyadic', 'chat-message-received', 'completed', $2, $3) RETURNING id;`,
    [genericJob.id, generic.sessionId, responseId]);
    await client.query(`
        INSERT INTO chat_messages
            (chat_room_id, external_agent_id, external_service_result_id, content, content_type)
        VALUES ($1, $2, $3, '**Idea**', 'text/markdown');`, [room, agent, genericResult.id]);
    // A result of the activity whose job is gone and that names only its job.
    const orphanJob = await one(`
        INSERT INTO external_service_jobs (service_id, hook_name, status, item_instance_id)
        VALUES ('ats', 'student-response-submitted', 'completed', $1) RETURNING id;`,
    [itemInstance]);
    await client.query(`
        INSERT INTO external_service_results (job_id, service_id, hook_name, status)
        VALUES ($1, 'ats', 'student-response-submitted', 'completed');`, [orphanJob.id]);
    const genericDecisionId = randomUUID();
    const decision = await id(`
        INSERT INTO external_service_mediation_decisions
            (service_id, decision_id, session_id, phase_id, group_id, job_id, decided_at, record,
             chat_room_id)
        VALUES ('polyadic', $1, $2, $3, $4, $5, now(), $6, $7) RETURNING id;`,
    [genericDecisionId, generic.sessionId, generic.phaseId, generic.groupId, genericJob.id,
        { decisionId: genericDecisionId }, room]);
    await client.query(`
        INSERT INTO external_service_mediation_decision_messages (decision_id, chat_message_id, role)
        VALUES ($1, $2, 'window');`, [decision, message]);
    await client.query(`
        INSERT INTO activity_report_exports (activity_id, session_id, design_id, report_type)
        VALUES ($1, $2, $3, 'chat_transcript');`, [activityId, generic.sessionId, genericDesign]);

    return { analysisJob, caseJob, erasureJob };
}

async function columnExists(table, column) {
    return (await one(`
        SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2
        ) AS present;`, [table, column])).present;
}

async function tableExists(table) {
    return (await one("SELECT to_regclass($1) IS NOT NULL AS present;", [table])).present;
}

describe("V57: the legacy activity tables are dropped and every activity is wiped (#1380)", () => {
    let kept = null;
    let preserved = null;

    before(async () => {
        if (skipReason) {
            return;
        }
        admin = new pg.Client({ connectionString: DATABASE_URL });
        await admin.connect();
        const { rows: [role] } = await admin.query(
            "SELECT rolcreatedb OR rolsuper AS allowed FROM pg_roles WHERE rolname = current_user;");
        if (!role?.allowed) {
            skipReason = "The integration role may not create databases; the V57 test is skipped.";
            return;
        }
        databaseName = `it1380_v57_${randomBytes(6).toString("hex")}`;
        await admin.query(`CREATE DATABASE ${databaseName};`);
        const url = new URL(DATABASE_URL);
        url.pathname = `/${databaseName}`;
        client = new pg.Client({ connectionString: url.toString() });
        await client.connect();

        const files = await migrationFiles();
        for (const { name } of files.filter(file => file.version <= 56)) {
            await applyMigration(name);
        }
        preserved = await seedAtV56();
        kept = await keptRows();
        assert.ok(await count("sessions") === 3 && await count("differential") === 1,
            "the database at V56 holds the seeded activities");
        const v57 = files.find(file => file.version === 57);
        assert.ok(v57, "V57 exists");
        await applyMigration(v57.name);
    });

    after(async () => {
        await client?.end();
        if (databaseName) {
            await admin.query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE);`);
        }
        await admin?.end();
    });

    it("drops the legacy tables", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        for (const table of LEGACY_TABLES) {
            assert.equal(await tableExists(table), false, table);
        }
    });

    it("deletes every session and every row of an activity", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        for (const table of ACTIVITY_TABLES) {
            assert.equal(await count(table), 0, table);
        }
    });

    it("keeps the jobs and results of no activity, and deletes the others", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        const { rows: jobs } = await client.query("SELECT id FROM external_service_jobs ORDER BY id;");
        assert.deepEqual(jobs.map(job => job.id).sort(),
            [preserved.analysisJob.id, preserved.caseJob.id, preserved.erasureJob.id].sort());
        const { rows: results } = await client.query(
            "SELECT job_id, status FROM external_service_results ORDER BY status;");
        assert.deepEqual(results, [
            { job_id: preserved.analysisJob.id, status: "completed" },
            { job_id: null, status: "unknown-correlation" },
        ]);
        assert.equal(await count("external_service_agents"), 1, "the agents stay");
    });

    it("keeps accounts, cases, designs, design analyses and takeout requests unchanged", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        assert.deepEqual(await keptRows(), kept);
        assert.equal(kept.designs.length, 2);
        assert.equal(kept.users.length, 3);
    });

    it("drops the replaced columns", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        for (const [table, column] of DROPPED_COLUMNS) {
            assert.equal(await columnExists(table, column), false, `${table}.${column}`);
        }
        assert.equal(await tableExists("idx_external_service_jobs_source"), false);
    });

    it("requires the activity's snapshot and session, one activity per session", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        const { rows: columns } = await client.query(`
            SELECT column_name, is_nullable
            FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'activity'
              AND column_name IN ('design_snapshot', 'design_schema_version', 'session')
            ORDER BY column_name;`);
        assert.deepEqual(columns.map(column => [column.column_name, column.is_nullable]), [
            ["design_schema_version", "NO"], ["design_snapshot", "NO"], ["session", "NO"],
        ]);
        const { rows: [index] } = await client.query(`
            SELECT indexdef FROM pg_indexes
            WHERE schemaname = current_schema() AND indexname = 'uidx_activity_session';`);
        assert.match(index.indexdef, /CREATE UNIQUE INDEX uidx_activity_session ON \S*activity USING btree \(session\)/u);
        assert.equal(await tableExists("idx_activity_session"), false);

        // A new session takes one activity, with its snapshot, and no second.
        const teacher = kept.users[0].id;
        const design = kept.designs[1].id;
        const sessionId = await id(
            "INSERT INTO sessions (name, creator) VALUES ('After V57', $1) RETURNING id;", [teacher]);
        assert.ok(sessionId > 0);
        await client.query("BEGIN;");
        await client.query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3, 'ethicapp-design/v2');`, [design, sessionId, SNAPSHOT]);
        await assert.rejects(client.query(`
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3, 'ethicapp-design/v2');`, [design, sessionId, SNAPSHOT]),
        { code: "23505", constraint: "uidx_activity_session" });
        await client.query("ROLLBACK;");
        await assert.rejects(client.query(
            "INSERT INTO activity (design, session) VALUES ($1, $2);", [design, sessionId]),
        { code: "23502" }, "an activity without a snapshot is refused");
    });
});
