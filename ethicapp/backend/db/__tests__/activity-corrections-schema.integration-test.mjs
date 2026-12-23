// Integration test for V59 (epic #1414, sub-issue #1415): the revisions of
// an item instance, the phase restart log and the cancelled job status,
// against a real PostgreSQL database with migrations V1 to V59 or later
// applied. It checks the foreign keys and their ON DELETE rules, the checks
// (revision 1 without an author and every later one with one, a JSON object
// definition, counts that are not negative), the append-only triggers (a
// direct UPDATE, DELETE or TRUNCATE refused, while deleting a session, a
// phase or an item instance cascades), the account that a revision or a
// restart keeps from being deleted, and the job status values.
//
// A second part builds a database of its own on the same server
// (migration-database.mjs), like the V57 and V58 suites: it applies V1 to
// V58, seeds an activity with item instances, responses, a chat room with
// messages and AI service jobs, applies V59 and checks that nothing changed
// and that the new tables and status work on that activity.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database whose role may create databases (the postgres
// superuser of the TESTING.md container); the second part is skipped, with
// a message, when it may not. The first part runs every test inside a
// transaction that it rolls back, so it leaves no rows.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { openMigrationDatabase } from "./migration-database.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

// SQLSTATEs.
const RESTRICT_VIOLATION = "23001";
const FOREIGN_KEY_VIOLATION = "23503";
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const NOT_NULL_VIOLATION = "23502";

const DEFINITION = {
    q_text:                                "Is it fair?",
    l_pole:                                "Unfair",
    r_pole:                                "Fair",
    points:                                7,
    just_required:                         false,
    justification_minimum_length_required: false,
    min_just_length:                       0,
};

const CORRECTED_DEFINITION = { ...DEFINITION, q_text: "Is it fair to everyone?" };

const DESIGN_SNAPSHOT = { schemaVersion: "ethicapp-design/v2", title: "Snapshot", phases: [] };

// Every job status V24 allows, and the one V59 adds.
const V24_JOB_STATUSES = Object.freeze([
    "pending",
    "dispatched",
    "callback-received",
    "completed",
    "failed",
    "skipped",
    "expired",
    "open",
    "closed",
]);

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
    return pool;
}

after(async () => {
    await pool?.end();
});

// Runs fn with a client inside a transaction that is always rolled back.
async function inRolledBackTransaction(fn, begin = "BEGIN;") {
    const client = await getPool().connect();
    try {
        await client.query(begin);
        return await fn(client);
    } finally {
        await client.query("ROLLBACK;");
        client.release();
    }
}

// Runs a statement that must fail with the given SQLSTATE (and constraint,
// when named), inside a savepoint so the caller's transaction goes on.
async function assertRefused(client, sql, params, code, constraint = null) {
    await client.query("SAVEPOINT refused;");
    await assert.rejects(
        client.query(sql, params),
        error => error.code === code && (constraint === null || error.constraint === constraint),
        `${sql} ${JSON.stringify(params)} is refused with ${code} ${constraint ?? ""}`
    );
    await client.query("ROLLBACK TO SAVEPOINT refused;");
}

async function one(client, sql, params = []) {
    const { rows } = await client.query(sql, params);
    return rows[0];
}

async function count(client, sql, params = []) {
    return Number((await one(client, sql, params)).count);
}

// A teacher, a participant, an activity with a phase of one group, an item
// instance, a response and a chat room with a message, as phase start and a
// submission leave them.
async function insertActivity(client) {
    const suffix = randomUUID();
    const insertUser = (name, role) => one(client, `
        INSERT INTO users (name, mail, role)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [name, `${name}-${suffix}@integration.test`, role]);

    const teacher = await insertUser("teacher", "P");
    const student = await insertUser("student", "A");
    const session = await one(client, `
        INSERT INTO sessions (name, descr, time, status, type, creator)
        VALUES ('Corrections session', '', now(), 2, 'T', $1)
        RETURNING id;
    `, [teacher.id]);
    const phase = await one(client, `
        INSERT INTO stages (number, type, sesid)
        VALUES (1, 'team', $1)
        RETURNING id;
    `, [session.id]);
    const group = await one(client, `
        INSERT INTO teams (sesid, stageid)
        VALUES ($1, $2)
        RETURNING id;
    `, [session.id, phase.id]);
    const design = await one(client, `
        INSERT INTO designs (creator, design)
        VALUES ($1, $2::jsonb)
        RETURNING id;
    `, [teacher.id, JSON.stringify(DESIGN_SNAPSHOT)]);
    const activity = await one(client, `
        INSERT INTO activity (design, session, design_snapshot, design_schema_version)
        VALUES ($1, $2, $3::jsonb, $4)
        RETURNING id;
    `, [design.id, session.id, JSON.stringify(DESIGN_SNAPSHOT), DESIGN_SNAPSHOT.schemaVersion]);
    const item = await one(client, `
        INSERT INTO item_instances (
            session_id, phase_id, item_key, position, item_type, definition_schema, definition
        )
        VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', $4::jsonb)
        RETURNING id;
    `, [session.id, phase.id, randomUUID(), JSON.stringify(DEFINITION)]);
    const response = await one(client, `
        INSERT INTO responses (
            item_instance_id, user_id, group_id, response_schema, body, item_revision
        )
        VALUES ($1, $2, $3, 'semantic-differential-response/v1', '{"value": 4}'::jsonb, 1)
        RETURNING id;
    `, [item.id, student.id, group.id]);
    const room = await one(client, `
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [session.id, phase.id, group.id]);
    const message = await one(client, `
        INSERT INTO chat_messages (chat_room_id, item_instance_id, user_id, content)
        VALUES ($1, $2, $3, 'I think it is fair.')
        RETURNING id;
    `, [room.id, item.id, student.id]);

    return {
        teacherId:  teacher.id,
        studentId:  student.id,
        sessionId:  session.id,
        phaseId:    phase.id,
        groupId:    group.id,
        activityId: activity.id,
        itemId:     item.id,
        responseId: response.id,
        roomId:     room.id,
        messageId:  message.id,
    };
}

const INSERT_REVISION_SQL = `
    INSERT INTO item_instance_revisions (
        item_instance_id, revision, definition, corrected_by, reason
    )
    VALUES ($1, $2, $3::jsonb, $4, $5)
    RETURNING item_instance_id, revision, corrected_by, corrected_at, reason;
`;

function revisionParams(itemId, revision, correctedBy, overrides = {}) {
    const values = { definition: DEFINITION, reason: null, ...overrides };
    return [itemId, revision, JSON.stringify(values.definition), correctedBy, values.reason];
}

// Revision 1, the definition at materialization, and revision 2, a
// teacher's correction.
async function insertRevisions(client, fixture) {
    await one(client, INSERT_REVISION_SQL, revisionParams(fixture.itemId, 1, null));
    await one(client, INSERT_REVISION_SQL, revisionParams(
        fixture.itemId, 2, fixture.teacherId,
        { definition: CORRECTED_DEFINITION, reason: "Clearer wording." }));
}

const INSERT_RESTART_SQL = `
    INSERT INTO phase_restarts (
        session_id, phase_id, restarted_by, reason, structural_correction,
        superseded_instances, closed_rooms, cancelled_jobs
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING id, restarted_at;
`;

function restartParams(fixture, overrides = {}) {
    const values = {
        restartedBy:          fixture.teacherId,
        reason:               null,
        structuralCorrection: false,
        supersededInstances:  1,
        closedRooms:          1,
        cancelledJobs:        0,
        ...overrides,
    };
    return [
        fixture.sessionId,
        fixture.phaseId,
        values.restartedBy,
        values.reason,
        values.structuralCorrection,
        values.supersededInstances,
        values.closedRooms,
        values.cancelledJobs,
    ];
}

async function insertRestart(client, fixture, overrides) {
    return one(client, INSERT_RESTART_SQL, restartParams(fixture, overrides));
}

// Deletes the session and the rows that do not cascade from it, in V57's
// order: the activity, the groups and the phases (stages_sesid_fkey is NO
// ACTION). Deleting the phases removes the restarts and, through the item
// instances, the revisions; the session's own cascade is a second path.
async function deleteSession(client, fixture) {
    await client.query("DELETE FROM activity WHERE session = $1;", [fixture.sessionId]);
    await client.query("DELETE FROM teams WHERE sesid = $1;", [fixture.sessionId]);
    await client.query("DELETE FROM stages WHERE sesid = $1;", [fixture.sessionId]);
    await client.query("DELETE FROM sessions WHERE id = $1;", [fixture.sessionId]);
}

async function revisionCount(client, fixture) {
    return count(client,
        "SELECT count(*) FROM item_instance_revisions WHERE item_instance_id = $1;",
        [fixture.itemId]);
}

async function restartCount(client, fixture) {
    return count(client,
        "SELECT count(*) FROM phase_restarts WHERE session_id = $1;",
        [fixture.sessionId]);
}

test("the new foreign keys have the ON DELETE rules the migration documents", {
    skip: SKIP_REASON,
}, async () => {
    const { rows } = await getPool().query(`
        SELECT
            source.relname AS table_name,
            attribute.attname AS column_name,
            target.relname AS target_name,
            CASE constraint_row.confdeltype
                WHEN 'a' THEN 'NO ACTION'
                WHEN 'r' THEN 'RESTRICT'
                WHEN 'c' THEN 'CASCADE'
                WHEN 'n' THEN 'SET NULL'
                WHEN 'd' THEN 'SET DEFAULT'
            END AS delete_rule
        FROM pg_constraint AS constraint_row
        INNER JOIN pg_class AS source ON constraint_row.conrelid = source.oid
        INNER JOIN pg_class AS target ON constraint_row.confrelid = target.oid
        INNER JOIN pg_attribute AS attribute
            ON attribute.attrelid = constraint_row.conrelid
           AND attribute.attnum = constraint_row.conkey[1]
        WHERE constraint_row.contype = 'f'
          AND source.relnamespace = current_schema()::regnamespace
          AND source.relname IN ('item_instance_revisions', 'phase_restarts');
    `);

    assert.deepEqual(
        rows.map(row => `${row.table_name}.${row.column_name} -> ${row.target_name} ${row.delete_rule}`).sort(),
        [
            "item_instance_revisions.corrected_by -> users NO ACTION",
            "item_instance_revisions.item_instance_id -> item_instances CASCADE",
            "phase_restarts.phase_id -> stages CASCADE",
            "phase_restarts.restarted_by -> users NO ACTION",
            "phase_restarts.session_id -> sessions CASCADE",
        ]
    );
});

test("revision 1 has no author, every later revision has one, and each revision is stored once", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertActivity(client);

        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(fixture.itemId, 1, fixture.teacherId),
            CHECK_VIOLATION, "item_instance_revisions_corrected_by_check");

        const first = await one(client, INSERT_REVISION_SQL, revisionParams(fixture.itemId, 1, null));
        assert.equal(first.corrected_by, null);
        assert.ok(first.corrected_at instanceof Date, "corrected_at defaults to now()");
        assert.equal(first.reason, null);

        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(fixture.itemId, 2, null),
            CHECK_VIOLATION, "item_instance_revisions_corrected_by_check");

        const second = await one(client, INSERT_REVISION_SQL, revisionParams(
            fixture.itemId, 2, fixture.teacherId,
            { definition: CORRECTED_DEFINITION, reason: "Clearer wording." }));
        assert.equal(second.corrected_by, fixture.teacherId);
        assert.equal(second.reason, "Clearer wording.");

        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(fixture.itemId, 2, fixture.teacherId),
            UNIQUE_VIOLATION, "item_instance_revisions_pkey");
        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(fixture.itemId, 0, fixture.teacherId),
            CHECK_VIOLATION, "item_instance_revisions_revision_check");
        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(fixture.itemId, 3, fixture.teacherId, { definition: ["not", "an", "object"] }),
            CHECK_VIOLATION, "item_instance_revisions_definition_check");
        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(2147483000, 1, null),
            FOREIGN_KEY_VIOLATION, "item_instance_revisions_item_instance_id_fkey");
        await assertRefused(client, INSERT_REVISION_SQL,
            revisionParams(fixture.itemId, 3, 2147483000),
            FOREIGN_KEY_VIOLATION, "item_instance_revisions_corrected_by_fkey");

        const { rows } = await client.query(`
            SELECT revision, definition ->> 'q_text' AS question
            FROM item_instance_revisions
            WHERE item_instance_id = $1
            ORDER BY revision;
        `, [fixture.itemId]);
        assert.deepEqual(rows, [
            { revision: 1, question: DEFINITION.q_text },
            { revision: 2, question: CORRECTED_DEFINITION.q_text },
        ]);
    });
});

test("a restart names its session, phase and teacher, and its counts are not negative", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertActivity(client);

        const restart = await insertRestart(client, fixture, {
            reason:               "The scale had the wrong number of points.",
            structuralCorrection: true,
            cancelledJobs:        2,
        });
        assert.ok(restart.restarted_at instanceof Date, "restarted_at defaults to now()");
        await insertRestart(client, fixture);
        assert.equal(await restartCount(client, fixture), 2, "a phase can be restarted again");

        for (const counts of [
            { supersededInstances: -1 },
            { closedRooms: -1 },
            { cancelledJobs: -1 },
        ]) {
            await assertRefused(client, INSERT_RESTART_SQL, restartParams(fixture, counts),
                CHECK_VIOLATION, "phase_restarts_counts_check");
        }
        await assertRefused(client, INSERT_RESTART_SQL,
            restartParams(fixture, { restartedBy: null }),
            NOT_NULL_VIOLATION);
        await assertRefused(client, INSERT_RESTART_SQL,
            restartParams(fixture, { structuralCorrection: null }),
            NOT_NULL_VIOLATION);
        await assertRefused(client, INSERT_RESTART_SQL,
            restartParams({ ...fixture, phaseId: 2147483000 }),
            FOREIGN_KEY_VIOLATION, "phase_restarts_phase_id_fkey");
        await assertRefused(client, INSERT_RESTART_SQL,
            restartParams({ ...fixture, sessionId: 2147483000 }),
            FOREIGN_KEY_VIOLATION, "phase_restarts_session_id_fkey");
        await assertRefused(client, INSERT_RESTART_SQL,
            restartParams(fixture, { restartedBy: 2147483000 }),
            FOREIGN_KEY_VIOLATION, "phase_restarts_restarted_by_fkey");
    });
});

test("revisions and restarts refuse UPDATE, DELETE and TRUNCATE", { skip: SKIP_REASON }, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertActivity(client);
        await insertRevisions(client, fixture);
        const restart = await insertRestart(client, fixture);

        const refusedStatements = [
            ["UPDATE item_instance_revisions SET reason = 'Changed.' WHERE item_instance_id = $1;",
                [fixture.itemId]],
            // Not even forgetting may null the author: forgetting keeps the id
            // of the anonymized account.
            ["UPDATE item_instance_revisions SET corrected_by = NULL WHERE item_instance_id = $1;",
                [fixture.itemId]],
            ["DELETE FROM item_instance_revisions WHERE item_instance_id = $1;", [fixture.itemId]],
            ["TRUNCATE item_instance_revisions;", []],
            ["UPDATE phase_restarts SET cancelled_jobs = 5 WHERE id = $1;", [restart.id]],
            ["DELETE FROM phase_restarts WHERE id = $1;", [restart.id]],
            ["TRUNCATE phase_restarts;", []],
        ];
        for (const [sql, params] of refusedStatements) {
            await assertRefused(client, sql, params, RESTRICT_VIOLATION);
        }

        assert.equal(await revisionCount(client, fixture), 2);
        assert.equal(await restartCount(client, fixture), 1);
    });
});

test("deleting the session with its rows removes its revisions and restarts", {
    skip: SKIP_REASON,
}, async () => {
    // Under both isolation levels the application uses: the trigger must see
    // the parent row gone within the same transaction.
    for (const begin of ["BEGIN;", "BEGIN ISOLATION LEVEL REPEATABLE READ;"]) {
        await inRolledBackTransaction(async client => {
            const fixture = await insertActivity(client);
            await insertRevisions(client, fixture);
            await insertRestart(client, fixture);

            await deleteSession(client, fixture);

            assert.equal(await revisionCount(client, fixture), 0, begin);
            assert.equal(await restartCount(client, fixture), 0, begin);
            assert.equal(await count(client,
                "SELECT count(*) FROM item_instances WHERE id = $1;", [fixture.itemId]), 0);
        }, begin);
    }
});

test("deleting a phase or an item instance removes what belongs to it", { skip: SKIP_REASON }, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertActivity(client);
        await insertRevisions(client, fixture);
        await insertRestart(client, fixture);

        // An item instance deleted directly, as V57 wipes them.
        await client.query("DELETE FROM item_instances WHERE id = $1;", [fixture.itemId]);
        assert.equal(await revisionCount(client, fixture), 0);
        assert.equal(await restartCount(client, fixture), 1, "the restart stays with its phase");

        // A phase, as phase-start-helper.js removes leftover phases.
        await client.query("DELETE FROM teams WHERE stageid = $1;", [fixture.phaseId]);
        await client.query("DELETE FROM stages WHERE id = $1;", [fixture.phaseId]);
        assert.equal(await restartCount(client, fixture), 0);
        assert.equal(await count(client,
            "SELECT count(*) FROM sessions WHERE id = $1;", [fixture.sessionId]), 1);
    });
});

test("an account that corrected an item or restarted a phase cannot be deleted", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertActivity(client);
        const corrector = await one(client, `
            INSERT INTO users (name, mail, role) VALUES ('corrector', $1, 'P') RETURNING id;
        `, [`corrector-${randomUUID()}@integration.test`]);
        const restarter = await one(client, `
            INSERT INTO users (name, mail, role) VALUES ('restarter', $1, 'P') RETURNING id;
        `, [`restarter-${randomUUID()}@integration.test`]);
        await one(client, INSERT_REVISION_SQL, revisionParams(fixture.itemId, 1, null));
        await one(client, INSERT_REVISION_SQL, revisionParams(
            fixture.itemId, 2, corrector.id, { definition: CORRECTED_DEFINITION }));
        await insertRestart(client, fixture, { restartedBy: restarter.id });

        await assertRefused(client, "DELETE FROM users WHERE id = $1;", [corrector.id],
            FOREIGN_KEY_VIOLATION, "item_instance_revisions_corrected_by_fkey");
        await assertRefused(client, "DELETE FROM users WHERE id = $1;", [restarter.id],
            FOREIGN_KEY_VIOLATION, "phase_restarts_restarted_by_fkey");
    });
});

test("a job accepts the cancelled status and every earlier one", { skip: SKIP_REASON }, async () => {
    const { rows: [constraint] } = await getPool().query(`
        SELECT pg_get_constraintdef(oid) AS definition
        FROM pg_constraint
        WHERE conrelid = 'external_service_jobs'::regclass
          AND conname = 'external_service_jobs_status_check';
    `);
    assert.ok(constraint, "external_service_jobs_status_check exists");

    await inRolledBackTransaction(async client => {
        const insertJob = status => client.query(`
            INSERT INTO external_service_jobs (service_id, hook_name, status)
            VALUES ('corrections-schema-test', 'response-submitted', $1);
        `, [status]);

        for (const status of [...V24_JOB_STATUSES, "cancelled"]) {
            await insertJob(status);
        }
        assert.equal(await count(client, `
            SELECT count(*) FROM external_service_jobs
            WHERE service_id = 'corrections-schema-test';
        `), V24_JOB_STATUSES.length + 1);

        await assertRefused(client, `
            INSERT INTO external_service_jobs (service_id, hook_name, status)
            VALUES ('corrections-schema-test', 'response-submitted', 'canceled');
        `, [], CHECK_VIOLATION, "external_service_jobs_status_check");
    });
});

describe("V59 on a database at V58 that holds an activity", { skip: SKIP_REASON }, () => {
    let database = null;
    let client = null;
    let skipReason = false;
    let fixture = null;
    let jobIds = null;
    let before59 = null;

    // What V59 must leave as it is: every row of the activity.
    const SNAPSHOT_SQL = `
        SELECT
            (SELECT count(*) FROM sessions WHERE id = $1) AS sessions,
            (SELECT count(*) FROM stages WHERE sesid = $1) AS stages,
            (SELECT count(*) FROM activity WHERE session = $1) AS activities,
            (SELECT count(*) FROM item_instances WHERE session_id = $1) AS item_instances,
            (SELECT count(*) FROM responses WHERE item_instance_id IN (
                SELECT id FROM item_instances WHERE session_id = $1)) AS responses,
            (SELECT count(*) FROM chat_rooms WHERE session_id = $1) AS chat_rooms,
            (SELECT count(*) FROM chat_messages WHERE chat_room_id IN (
                SELECT id FROM chat_rooms WHERE session_id = $1)) AS chat_messages,
            (SELECT json_agg(status ORDER BY status) FROM external_service_jobs
             WHERE session_id = $1) AS job_statuses,
            (SELECT max(revision) FROM item_instances WHERE session_id = $1) AS revision
    `;

    before(async () => {
        database = await openMigrationDatabase(DATABASE_URL, "ethicapp_v59_test");
        skipReason = database.skipReason;
        if (skipReason) {
            console.warn(skipReason);
            return;
        }
        client = database.client;
        await database.migrateTo(58);
        fixture = await insertActivity(client);

        // A hook job of the item and the room job of the room, as a running
        // phase has them.
        const hookJob = await one(client, `
            INSERT INTO external_service_jobs (
                service_id, hook_name, status, session_id, phase_id, group_id, user_id,
                item_instance_id, response_id
            )
            VALUES ('ats', 'response-submitted', 'dispatched', $1, $2, $3, $4, $5, $6)
            RETURNING id;
        `, [fixture.sessionId, fixture.phaseId, fixture.groupId, fixture.studentId,
            fixture.itemId, fixture.responseId]);
        const roomJob = await one(client, `
            INSERT INTO external_service_jobs (
                service_id, hook_name, status, kind, room_bound, session_id, phase_id, group_id,
                chat_room_id
            )
            VALUES ('polyadic', 'phase-started', 'open', 'room', true, $1, $2, $3, $4)
            RETURNING id;
        `, [fixture.sessionId, fixture.phaseId, fixture.groupId, fixture.roomId]);
        jobIds = { hook: hookJob.id, room: roomJob.id };

        before59 = await one(client, SNAPSHOT_SQL, [fixture.sessionId]);
        await database.migrateTo(59);
    });

    after(async () => {
        await database?.close();
    });

    test("applies and leaves the activity's rows as they were", async t => {
        if (skipReason) {
            t.skip(skipReason);
            return;
        }
        assert.deepEqual(await one(client, SNAPSHOT_SQL, [fixture.sessionId]), before59);
        assert.deepEqual(before59.job_statuses, ["dispatched", "open"]);
        assert.equal(await count(client, "SELECT count(*) FROM item_instance_revisions;"), 0);
        assert.equal(await count(client, "SELECT count(*) FROM phase_restarts;"), 0);
    });

    test("records a correction and a restart of the activity and cancels its job", async t => {
        if (skipReason) {
            t.skip(skipReason);
            return;
        }
        await client.query("BEGIN;");
        try {
            await insertRevisions(client, fixture);
            await insertRestart(client, fixture, { cancelledJobs: 1 });
            await client.query(
                "UPDATE external_service_jobs SET status = 'cancelled' WHERE id = $1;",
                [jobIds.hook]);
            await client.query(
                "UPDATE external_service_jobs SET status = 'closed' WHERE id = $1;",
                [jobIds.room]);
            await client.query("COMMIT;");
        } catch (error) {
            await client.query("ROLLBACK;");
            throw error;
        }

        assert.equal(await revisionCount(client, fixture), 2);
        assert.equal(await restartCount(client, fixture), 1);

        await deleteSession(client, fixture);
        assert.equal(await count(client, "SELECT count(*) FROM item_instance_revisions;"), 0);
        assert.equal(await count(client, "SELECT count(*) FROM phase_restarts;"), 0);
    });
});
