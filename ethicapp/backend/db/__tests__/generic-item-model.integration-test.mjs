// Integration test for the tables of the generic item, response and chat
// model (V56, epic #1364, sub-issue #1365), against a real PostgreSQL
// database with migrations V1 to V56 or later applied: the unique keys (one
// current instance per phase and item key, one response per instance,
// participant and iteration, one open room per phase and group, the decision
// message links), the foreign keys, the checks (JSON objects, schema id
// formats, authors, roles and topics, the design snapshot), the ON DELETE
// rule of every new foreign key, what deleting a group, a phase, a message,
// an item instance, a callback result, a decision, an activity or an account
// does, and a replay of V56 on a database that already holds activities.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Every test runs inside a transaction that it
// rolls back, so it leaves no rows. The replay briefly locks the tables V56
// changes while doing so.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import pg from "pg";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const MIGRATION_URL = new URL(
    "../../../../database/migrations/V56__generic_item_response_chat_model.sql",
    import.meta.url
);

// An id no row has.
const MISSING_ID = 2147483000;

const SEMANTIC_DIFFERENTIAL_DEFINITION = {
    q_text:                                "Is it fair?",
    l_pole:                                "Unfair",
    r_pole:                                "Fair",
    points:                                7,
    just_required:                         false,
    justification_minimum_length_required: false,
    min_just_length:                       0,
};

const DESIGN_SNAPSHOT = { schemaVersion: "ethicapp-design/v2", title: "Snapshot", phases: [] };

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
    return pool;
}

test.after(async () => {
    await pool?.end();
});

// Runs fn with a client inside a transaction that is always rolled back.
async function inRolledBackTransaction(fn) {
    const client = await getPool().connect();
    try {
        await client.query("BEGIN;");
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
    return (await one(client, sql, params)).count;
}

// Two accounts that answer, a teacher, an activity with two phases, the
// first with two groups, and an external agent with a callback result. The
// activity has its design snapshot (required since V57), unless
// `withSnapshot` is false, for a schema before V56, which has no snapshot.
async function insertFixture(client, { withSnapshot = true } = {}) {
    const suffix = randomUUID();
    const insertUser = (name, role) => one(client, `
        INSERT INTO users (name, mail, role)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [name, `${name}-${suffix}@integration.test`, role]);

    const teacher = await insertUser("teacher", "P");
    const student = await insertUser("student", "A");
    const otherStudent = await insertUser("other-student", "A");
    const session = await one(client, `
        INSERT INTO sessions (name, descr, time, status, type, creator)
        VALUES ('Generic model session', '', now(), 2, 'T', $1)
        RETURNING id;
    `, [teacher.id]);
    const insertPhase = number => one(client, `
        INSERT INTO stages (number, type, sesid)
        VALUES ($1, 'team', $2)
        RETURNING id;
    `, [number, session.id]);
    const phase = await insertPhase(1);
    const otherPhase = await insertPhase(2);
    const insertGroup = phaseId => one(client, `
        INSERT INTO teams (sesid, stageid)
        VALUES ($1, $2)
        RETURNING id;
    `, [session.id, phaseId]);
    const group = await insertGroup(phase.id);
    const otherGroup = await insertGroup(phase.id);
    const design = await one(client, `
        INSERT INTO designs (creator, design)
        VALUES ($1, $2::jsonb)
        RETURNING id;
    `, [teacher.id, JSON.stringify(DESIGN_SNAPSHOT)]);
    const activity = withSnapshot
        ? await one(client, `
            INSERT INTO activity (design, session, design_snapshot, design_schema_version)
            VALUES ($1, $2, $3::jsonb, $4)
            RETURNING id;
        `, [design.id, session.id, JSON.stringify(DESIGN_SNAPSHOT), DESIGN_SNAPSHOT.schemaVersion])
        : await one(client, `
            INSERT INTO activity (design, session)
            VALUES ($1, $2)
            RETURNING id;
        `, [design.id, session.id]);
    const serviceId = `generic-model-${suffix}`;
    const agent = await one(client, `
        INSERT INTO external_service_agents (service_id, display_name)
        VALUES ($1, 'Agent')
        RETURNING id;
    `, [serviceId]);
    const result = await one(client, `
        INSERT INTO external_service_results (service_id, session_id)
        VALUES ($1, $2)
        RETURNING id;
    `, [serviceId, session.id]);

    return {
        serviceId,
        teacherId:      teacher.id,
        studentId:      student.id,
        otherStudentId: otherStudent.id,
        sessionId:      session.id,
        phaseId:        phase.id,
        otherPhaseId:   otherPhase.id,
        groupId:        group.id,
        otherGroupId:   otherGroup.id,
        activityId:     activity.id,
        agentId:        agent.id,
        resultId:       result.id,
    };
}

const INSERT_ITEM_SQL = `
    INSERT INTO item_instances (
        session_id, phase_id, item_key, position, item_type, definition_schema, definition
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    RETURNING id, revision, superseded_at, created_at;
`;

function itemParams(fixture, overrides = {}) {
    const item = {
        sessionId:        fixture.sessionId,
        phaseId:          fixture.phaseId,
        itemKey:          randomUUID(),
        position:         0,
        itemType:         "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       SEMANTIC_DIFFERENTIAL_DEFINITION,
        ...overrides,
    };
    return [
        item.sessionId,
        item.phaseId,
        item.itemKey,
        item.position,
        item.itemType,
        item.definitionSchema,
        JSON.stringify(item.definition),
    ];
}

async function insertItem(client, fixture, overrides) {
    return one(client, INSERT_ITEM_SQL, itemParams(fixture, overrides));
}

const INSERT_RESPONSE_SQL = `
    INSERT INTO responses (
        item_instance_id, user_id, group_id, response_schema, body, item_revision, iteration
    )
    VALUES ($1, $2, $3, $4, $5::jsonb, $6, COALESCE($7, 1))
    RETURNING id, iteration, submitted_at;
`;

function responseParams(itemId, userId, overrides = {}) {
    const response = {
        groupId:        null,
        responseSchema: "semantic-differential-response/v1",
        body:           { value: 4, justification: "Because." },
        itemRevision:   1,
        iteration:      null,
        ...overrides,
    };
    return [
        itemId,
        userId,
        response.groupId,
        response.responseSchema,
        JSON.stringify(response.body),
        response.itemRevision,
        response.iteration,
    ];
}

async function insertResponse(client, itemId, userId, overrides) {
    return one(client, INSERT_RESPONSE_SQL, responseParams(itemId, userId, overrides));
}

const INSERT_ROOM_SQL = `
    INSERT INTO chat_rooms (session_id, phase_id, group_id)
    VALUES ($1, $2, $3)
    RETURNING id, opened_at, closed_at;
`;

async function insertRoom(client, fixture, groupId = fixture.groupId) {
    return one(client, INSERT_ROOM_SQL, [fixture.sessionId, fixture.phaseId, groupId]);
}

const INSERT_MESSAGE_SQL = `
    INSERT INTO chat_messages (
        chat_room_id, item_instance_id, user_id, external_agent_id,
        external_service_result_id, parent_id, content
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING id, content_type, created_at;
`;

function messageParams(roomId, overrides = {}) {
    const message = {
        itemInstanceId:          null,
        userId:                  null,
        externalAgentId:         null,
        externalServiceResultId: null,
        parentId:                null,
        content:                 "Hello",
        ...overrides,
    };
    return [
        roomId,
        message.itemInstanceId,
        message.userId,
        message.externalAgentId,
        message.externalServiceResultId,
        message.parentId,
        message.content,
    ];
}

async function insertMessage(client, roomId, overrides) {
    return one(client, INSERT_MESSAGE_SQL, messageParams(roomId, overrides));
}

async function insertDecision(client, fixture, overrides = {}) {
    const decisionId = randomUUID();
    return one(client, `
        INSERT INTO external_service_mediation_decisions (
            service_id, decision_id, session_id, phase_id, group_id, result_id,
            decided_at, record, chat_room_id, item_instance_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, now(), $7::jsonb, $8, $9)
        RETURNING id;
    `, [
        fixture.serviceId,
        decisionId,
        fixture.sessionId,
        fixture.phaseId,
        fixture.groupId,
        fixture.resultId,
        JSON.stringify({ decisionId }),
        overrides.chatRoomId ?? null,
        overrides.itemInstanceId ?? null,
    ]);
}

const INSERT_LINK_SQL = `
    INSERT INTO external_service_mediation_decision_messages
        (decision_id, chat_message_id, role, topic_id)
    VALUES ($1, $2, $3, $4);
`;

const DECISION_LINK_KEY = "external_service_mediation_decision_messages_key";

// A hook job of the fixture's service, with the new references.
async function insertJob(client, fixture, references) {
    return one(client, `
        INSERT INTO external_service_jobs (
            service_id, hook_name, session_id, phase_id,
            item_instance_id, response_id, chat_message_id, chat_room_id
        )
        VALUES ($1, 'student-response-submitted', $2, $3, $4, $5, $6, $7)
        RETURNING id;
    `, [
        fixture.serviceId,
        fixture.sessionId,
        fixture.phaseId,
        references.itemInstanceId ?? null,
        references.responseId ?? null,
        references.chatMessageId ?? null,
        references.chatRoomId ?? null,
    ]);
}

async function setResultReferences(client, fixture, references) {
    await client.query(`
        UPDATE external_service_results
        SET item_instance_id = $2,
            response_id = $3,
            chat_message_id = $4,
            chat_room_id = $5
        WHERE id = $1;
    `, [
        fixture.resultId,
        references.itemInstanceId ?? null,
        references.responseId ?? null,
        references.chatMessageId ?? null,
        references.chatRoomId ?? null,
    ]);
}

async function jobReferences(client, table, id) {
    return one(client, `
        SELECT item_instance_id, response_id, chat_message_id, chat_room_id
        FROM ${table}
        WHERE id = $1;
    `, [id]);
}

// Every foreign key V56 adds, as "table.column -> referenced table ON DELETE rule".
const EXPECTED_FOREIGN_KEYS = [
    "activity_design_analyses.activity_id -> activity CASCADE",
    "chat_messages.chat_room_id -> chat_rooms CASCADE",
    "chat_messages.external_agent_id -> external_service_agents NO ACTION",
    "chat_messages.external_service_result_id -> external_service_results SET NULL",
    "chat_messages.item_instance_id -> item_instances SET NULL",
    "chat_messages.parent_id -> chat_messages SET NULL",
    "chat_messages.user_id -> users NO ACTION",
    "chat_rooms.group_id -> teams CASCADE",
    "chat_rooms.phase_id -> stages CASCADE",
    "chat_rooms.session_id -> sessions CASCADE",
    "external_service_jobs.chat_message_id -> chat_messages SET NULL",
    "external_service_jobs.chat_room_id -> chat_rooms SET NULL",
    "external_service_jobs.item_instance_id -> item_instances SET NULL",
    "external_service_jobs.response_id -> responses SET NULL",
    "external_service_mediation_decision_messages.chat_message_id -> chat_messages CASCADE",
    "external_service_mediation_decision_messages.decision_id"
        + " -> external_service_mediation_decisions CASCADE",
    "external_service_mediation_decisions.chat_room_id -> chat_rooms SET NULL",
    "external_service_mediation_decisions.item_instance_id -> item_instances SET NULL",
    "external_service_results.chat_message_id -> chat_messages SET NULL",
    "external_service_results.chat_room_id -> chat_rooms SET NULL",
    "external_service_results.item_instance_id -> item_instances SET NULL",
    "external_service_results.response_id -> responses SET NULL",
    "item_instances.phase_id -> stages CASCADE",
    "item_instances.session_id -> sessions CASCADE",
    "responses.group_id -> teams SET NULL",
    "responses.item_instance_id -> item_instances CASCADE",
    "responses.user_id -> users NO ACTION",
];

const NEW_TABLES = [
    "activity_design_analyses",
    "chat_messages",
    "chat_rooms",
    "external_service_mediation_decision_messages",
    "item_instances",
    "responses",
];

const NEW_REFERENCE_COLUMNS = new Set([
    "external_service_jobs.chat_message_id",
    "external_service_jobs.chat_room_id",
    "external_service_jobs.item_instance_id",
    "external_service_jobs.response_id",
    "external_service_results.chat_message_id",
    "external_service_results.chat_room_id",
    "external_service_results.item_instance_id",
    "external_service_results.response_id",
    "external_service_mediation_decisions.chat_room_id",
    "external_service_mediation_decisions.item_instance_id",
]);

test("every new foreign key has the ON DELETE rule the migration documents", {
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
          AND source.relname = ANY($1::text[]);
    `, [[
        ...NEW_TABLES,
        "external_service_jobs",
        "external_service_results",
        "external_service_mediation_decisions",
    ]]);

    const found = rows
        .filter(row => NEW_TABLES.includes(row.table_name)
            || NEW_REFERENCE_COLUMNS.has(`${row.table_name}.${row.column_name}`))
        .map(row => `${row.table_name}.${row.column_name} -> ${row.target_name} ${row.delete_rule}`)
        .sort();

    assert.deepEqual(found, [...EXPECTED_FOREIGN_KEYS].sort());
});

test("a phase holds one current instance per item key, and a superseded one frees the key", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const itemKey = randomUUID();
        const first = await insertItem(client, fixture, { itemKey });

        assert.equal(first.revision, 1, "revision defaults to 1");
        assert.equal(first.superseded_at, null);

        await assertRefused(
            client,
            INSERT_ITEM_SQL,
            itemParams(fixture, { itemKey, position: 1 }),
            "23505",
            "item_instances_phase_item_key_current"
        );

        // The same key in another phase.
        await insertItem(client, fixture, { itemKey, phaseId: fixture.otherPhaseId });

        // A restart supersedes the instance and materializes the item again.
        await client.query(
            "UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
            [first.id]
        );
        const second = await insertItem(client, fixture, { itemKey });
        await client.query(
            "UPDATE item_instances SET superseded_at = now() WHERE id = $1;",
            [second.id]
        );
        await insertItem(client, fixture, { itemKey });

        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM item_instances
            WHERE phase_id = $1 AND item_key = $2;
        `, [fixture.phaseId, itemKey]), 3);

        // An instance cannot become current again while another one is.
        await assertRefused(
            client,
            "UPDATE item_instances SET superseded_at = NULL WHERE id = $1;",
            [first.id],
            "23505",
            "item_instances_phase_item_key_current"
        );
    });
});

test("an item instance's definition is a JSON object and its schema ids are well formed", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);

        for (const [itemType, definitionSchema] of [
            ["semantic-differential", "semantic-differential/v1"],
            ["semantic-differential", "semantic-differential/v12"],
            ["rankable-list", "rankable-list/v1"],
            ["open", "open/v3"],
        ]) {
            await insertItem(client, fixture, { itemType, definitionSchema });
        }

        for (const definitionSchema of [
            "semantic-differential",
            "semantic-differential/v0",
            "semantic-differential/v01",
            "semantic-differential/1",
            "semantic-differential/v1/extra",
            "Semantic-differential/v1",
            "semantic-differential-response/v1",
            "rankable-list/v1",
            "",
        ]) {
            await assertRefused(
                client,
                INSERT_ITEM_SQL,
                itemParams(fixture, { definitionSchema }),
                "23514",
                "item_instances_definition_schema_check"
            );
        }

        // The definition schema's format implies the item type's.
        for (const itemType of ["Semantic-differential", "semantic_differential", "-open", ""]) {
            await assertRefused(
                client,
                INSERT_ITEM_SQL,
                itemParams(fixture, { itemType, definitionSchema: `${itemType}/v1` }),
                "23514",
                "item_instances_definition_schema_check"
            );
        }

        for (const definition of [[], "text", 7, true, null]) {
            await assertRefused(
                client,
                INSERT_ITEM_SQL,
                itemParams(fixture, { definition }),
                "23514",
                "item_instances_definition_check"
            );
        }
        await insertItem(client, fixture, { definition: {} });

        await assertRefused(
            client,
            INSERT_ITEM_SQL,
            itemParams(fixture, { position: -1 }),
            "23514",
            "item_instances_position_check"
        );
        const item = await insertItem(client, fixture);
        await assertRefused(
            client,
            "UPDATE item_instances SET revision = 0 WHERE id = $1;",
            [item.id],
            "23514",
            "item_instances_revision_check"
        );
        await assertRefused(
            client,
            "UPDATE item_instances SET definition = NULL WHERE id = $1;",
            [item.id],
            "23502"
        );
    });
});

test("responses keep one row per submission, keyed by instance, participant and iteration", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        const first = await insertResponse(client, item.id, fixture.studentId);

        assert.equal(first.iteration, 1, "iteration defaults to 1");
        assert.ok(first.submitted_at instanceof Date);

        await assertRefused(
            client,
            INSERT_RESPONSE_SQL,
            responseParams(item.id, fixture.studentId, { iteration: 1 }),
            "23505",
            "responses_item_instance_user_iteration_key"
        );
        await insertResponse(client, item.id, fixture.studentId, { iteration: 2 });
        await insertResponse(client, item.id, fixture.otherStudentId, {
            groupId: fixture.groupId,
        });
        const otherItem = await insertItem(client, fixture);
        await insertResponse(client, otherItem.id, fixture.studentId);

        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM responses
            WHERE item_instance_id = $1;
        `, [item.id]), 3);
    });
});

test("a response has a participant, a JSON object body and well-formed ids and counters", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        let iteration = 1;

        for (const responseSchema of [
            "semantic-differential-response/v1",
            "rankable-list-response/v2",
            "open-response/v10",
        ]) {
            await insertResponse(client, item.id, fixture.studentId, {
                responseSchema,
                iteration,
            });
            iteration += 1;
        }

        for (const responseSchema of [
            "semantic-differential/v1",
            "semantic-differential-response",
            "semantic-differential-response/v0",
            "semantic-differential-response/1",
            "Semantic-differential-response/v1",
            "-response/v1",
            "response/v1",
            "",
        ]) {
            await assertRefused(
                client,
                INSERT_RESPONSE_SQL,
                responseParams(item.id, fixture.studentId, { responseSchema, iteration }),
                "23514",
                "responses_response_schema_check"
            );
        }

        for (const body of [[], "4", 4, false, null]) {
            await assertRefused(
                client,
                INSERT_RESPONSE_SQL,
                responseParams(item.id, fixture.studentId, { body, iteration }),
                "23514",
                "responses_body_check"
            );
        }

        await assertRefused(
            client,
            INSERT_RESPONSE_SQL,
            responseParams(item.id, null, { iteration }),
            "23502"
        );
        await assertRefused(
            client,
            INSERT_RESPONSE_SQL,
            responseParams(item.id, fixture.studentId, { iteration: 0 }),
            "23514",
            "responses_iteration_check"
        );
        await assertRefused(
            client,
            INSERT_RESPONSE_SQL,
            responseParams(item.id, fixture.studentId, { iteration, itemRevision: 0 }),
            "23514",
            "responses_item_revision_check"
        );
        await assertRefused(
            client,
            INSERT_RESPONSE_SQL,
            responseParams(item.id, fixture.studentId, { iteration, itemRevision: null }),
            "23502"
        );
    });
});

test("a phase and group have one open room; another opens once it is closed", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const room = await insertRoom(client, fixture);

        assert.ok(room.opened_at instanceof Date);
        assert.equal(room.closed_at, null);

        await assertRefused(
            client,
            INSERT_ROOM_SQL,
            [fixture.sessionId, fixture.phaseId, fixture.groupId],
            "23505",
            "chat_rooms_phase_group_open"
        );
        // Another group of the same phase.
        await insertRoom(client, fixture, fixture.otherGroupId);

        await client.query("UPDATE chat_rooms SET closed_at = now() WHERE id = $1;", [room.id]);
        const reopened = await insertRoom(client, fixture);
        await client.query(
            "UPDATE chat_rooms SET closed_at = now() WHERE id = $1;",
            [reopened.id]
        );
        await insertRoom(client, fixture);

        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM chat_rooms
            WHERE phase_id = $1 AND group_id = $2;
        `, [fixture.phaseId, fixture.groupId]), 3);

        await assertRefused(
            client,
            "UPDATE chat_rooms SET closed_at = NULL WHERE id = $1;",
            [room.id],
            "23505",
            "chat_rooms_phase_group_open"
        );
        await assertRefused(
            client,
            INSERT_ROOM_SQL,
            [fixture.sessionId, fixture.phaseId, null],
            "23502"
        );
    });
});

test("a chat message has an author, links a result only from an agent, and a known content type", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const room = await insertRoom(client, fixture);
        const item = await insertItem(client, fixture);

        const participant = await insertMessage(client, room.id, {
            userId:         fixture.studentId,
            itemInstanceId: item.id,
        });
        assert.equal(participant.content_type, "text/plain", "content_type defaults to text/plain");
        await insertMessage(client, room.id, {
            userId:   fixture.teacherId,
            parentId: participant.id,
        });
        await insertMessage(client, room.id, {
            externalAgentId:         fixture.agentId,
            externalServiceResultId: fixture.resultId,
        });
        await insertMessage(client, room.id, { externalAgentId: fixture.agentId });

        await assertRefused(
            client,
            INSERT_MESSAGE_SQL,
            messageParams(room.id),
            "23514",
            "chat_messages_author_check"
        );
        await assertRefused(
            client,
            INSERT_MESSAGE_SQL,
            messageParams(room.id, {
                userId:                  fixture.studentId,
                externalServiceResultId: fixture.resultId,
            }),
            "23514",
            "chat_messages_external_service_result_check"
        );
        await assertRefused(
            client,
            INSERT_MESSAGE_SQL,
            messageParams(room.id, { userId: fixture.studentId, content: null }),
            "23502"
        );

        await client.query(
            "UPDATE chat_messages SET content_type = 'text/markdown' WHERE id = $1;",
            [participant.id]
        );
        for (const contentType of ["text/html", "TEXT/PLAIN", ""]) {
            await assertRefused(
                client,
                "UPDATE chat_messages SET content_type = $2 WHERE id = $1;",
                [participant.id, contentType],
                "23514",
                "chat_messages_content_type_check"
            );
        }
    });
});

test("every new reference refuses a row that does not exist", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        const response = await insertResponse(client, item.id, fixture.studentId);
        const room = await insertRoom(client, fixture);
        const message = await insertMessage(client, room.id, { userId: fixture.studentId });
        const decision = await insertDecision(client, fixture);
        const job = await insertJob(client, fixture, {});
        const missingUuid = randomUUID();

        const cases = [
            [INSERT_ITEM_SQL, itemParams(fixture, { sessionId: MISSING_ID })],
            [INSERT_ITEM_SQL, itemParams(fixture, { phaseId: MISSING_ID })],
            [INSERT_RESPONSE_SQL, responseParams(MISSING_ID, fixture.studentId)],
            [INSERT_RESPONSE_SQL, responseParams(item.id, MISSING_ID)],
            [INSERT_RESPONSE_SQL, responseParams(item.id, fixture.otherStudentId, {
                groupId: MISSING_ID,
            })],
            [INSERT_ROOM_SQL, [MISSING_ID, fixture.phaseId, fixture.otherGroupId]],
            [INSERT_ROOM_SQL, [fixture.sessionId, MISSING_ID, fixture.otherGroupId]],
            [INSERT_ROOM_SQL, [fixture.sessionId, fixture.phaseId, MISSING_ID]],
            [INSERT_MESSAGE_SQL, messageParams(MISSING_ID, { userId: fixture.studentId })],
            [INSERT_MESSAGE_SQL, messageParams(room.id, {
                userId:         fixture.studentId,
                itemInstanceId: MISSING_ID,
            })],
            [INSERT_MESSAGE_SQL, messageParams(room.id, { userId: MISSING_ID })],
            [INSERT_MESSAGE_SQL, messageParams(room.id, { externalAgentId: MISSING_ID })],
            [INSERT_MESSAGE_SQL, messageParams(room.id, {
                externalAgentId:         fixture.agentId,
                externalServiceResultId: missingUuid,
            })],
            [INSERT_MESSAGE_SQL, messageParams(room.id, {
                userId:   fixture.studentId,
                parentId: MISSING_ID,
            })],
            [INSERT_LINK_SQL, [MISSING_ID, message.id, "window", null]],
            [INSERT_LINK_SQL, [decision.id, MISSING_ID, "window", null]],
            [`
                INSERT INTO activity_design_analyses
                    (activity_id, service_id, document_schema, document, source)
                VALUES ($1, 'svc', 'claim-typology/v1', '{}'::jsonb, 'launch');
            `, [MISSING_ID]],
        ];
        const referenceColumns = [
            "item_instance_id",
            "response_id",
            "chat_message_id",
            "chat_room_id",
        ];
        for (const column of referenceColumns) {
            for (const [table, id] of [
                ["external_service_jobs", job.id],
                ["external_service_results", fixture.resultId],
            ]) {
                cases.push([`UPDATE ${table} SET ${column} = $2 WHERE id = $1;`, [id, MISSING_ID]]);
            }
        }
        for (const column of ["chat_room_id", "item_instance_id"]) {
            cases.push([
                `UPDATE external_service_mediation_decisions SET ${column} = $2 WHERE id = $1;`,
                [decision.id, MISSING_ID],
            ]);
        }

        for (const [sql, params] of cases) {
            await assertRefused(client, sql, params, "23503");
        }

        // The existing rows are accepted.
        await client.query(
            `UPDATE external_service_jobs
             SET item_instance_id = $2, response_id = $3, chat_message_id = $4, chat_room_id = $5
             WHERE id = $1;`,
            [job.id, item.id, response.id, message.id, room.id]
        );
        await setResultReferences(client, fixture, {
            itemInstanceId: item.id,
            responseId:     response.id,
            chatMessageId:  message.id,
            chatRoomId:     room.id,
        });
        await client.query(
            `UPDATE external_service_mediation_decisions
             SET chat_room_id = $2, item_instance_id = $3
             WHERE id = $1;`,
            [decision.id, room.id, item.id]
        );
    });
});

test("a decision links a message once per role and topic: window, intervention or topic evidence", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const room = await insertRoom(client, fixture);
        const message = await insertMessage(client, room.id, { userId: fixture.studentId });
        const reply = await insertMessage(client, room.id, { externalAgentId: fixture.agentId });
        const decision = await insertDecision(client, fixture, { chatRoomId: room.id });
        const otherDecision = await insertDecision(client, fixture, { chatRoomId: room.id });

        // The same message in the window and as evidence of two topics.
        for (const [role, topicId] of [
            ["window", null],
            ["evidence", "T1"],
            ["evidence", "T2"],
            ["evidence", "T12345"],
        ]) {
            await client.query(INSERT_LINK_SQL, [decision.id, message.id, role, topicId]);
        }
        await client.query(INSERT_LINK_SQL, [decision.id, reply.id, "intervention", null]);
        // The same message in another decision's window.
        await client.query(INSERT_LINK_SQL, [otherDecision.id, message.id, "window", null]);

        for (const [role, topicId] of [["window", null], ["evidence", "T1"]]) {
            await assertRefused(
                client,
                INSERT_LINK_SQL,
                [decision.id, message.id, role, topicId],
                "23505",
                DECISION_LINK_KEY
            );
        }
        await assertRefused(
            client,
            INSERT_LINK_SQL,
            [decision.id, reply.id, "intervention", null],
            "23505",
            DECISION_LINK_KEY
        );

        for (const role of ["Window", "reason", ""]) {
            await assertRefused(
                client,
                INSERT_LINK_SQL,
                [decision.id, reply.id, role, null],
                "23514",
                "external_service_mediation_decision_messages_role_check"
            );
        }
        await assertRefused(
            client,
            INSERT_LINK_SQL,
            [decision.id, reply.id, null, null],
            "23502"
        );

        for (const [role, topicId] of [
            ["evidence", null],
            ["evidence", "T0"],
            ["evidence", "t1"],
            ["evidence", "T01"],
            ["evidence", "1"],
            ["evidence", "T123456"],
            ["evidence", ""],
            ["window", "T1"],
            ["intervention", "T1"],
        ]) {
            await assertRefused(
                client,
                INSERT_LINK_SQL,
                [decision.id, reply.id, role, topicId],
                "23514",
                "external_service_mediation_decision_messages_topic_check"
            );
        }

        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM external_service_mediation_decision_messages
            WHERE decision_id = $1;
        `, [decision.id]), 5);
    });
});

test("an activity's design snapshot and its schema version are required and agree (V57)", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        assert.deepEqual(await one(client, `
            SELECT design_snapshot, design_schema_version
            FROM activity
            WHERE id = $1;
        `, [fixture.activityId]), {
            design_snapshot:       DESIGN_SNAPSHOT,
            design_schema_version: "ethicapp-design/v2",
        });

        const update = `
            UPDATE activity
            SET design_snapshot = $2::jsonb, design_schema_version = $3
            WHERE id = $1;
        `;
        for (const [snapshot, version] of [
            [DESIGN_SNAPSHOT, null],
            [null, "ethicapp-design/v2"],
            [null, null],
        ]) {
            await assertRefused(
                client,
                update,
                [fixture.activityId, snapshot === null ? null : JSON.stringify(snapshot), version],
                "23502"
            );
        }
        for (const [snapshot, version] of [
            [[DESIGN_SNAPSHOT], "ethicapp-design/v2"],
            [{ title: "No schema version", phases: [] }, "ethicapp-design/v2"],
            [DESIGN_SNAPSHOT, "ethicapp-design/v3"],
            [{ ...DESIGN_SNAPSHOT, schemaVersion: "ethicapp-v1" }, "ethicapp-v1"],
        ]) {
            await assertRefused(
                client,
                update,
                [fixture.activityId, JSON.stringify(snapshot), version],
                "23514",
                "activity_design_snapshot_check"
            );
        }
    });
});

test("a session has one activity (V57)", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const design = await one(client, "SELECT design FROM activity WHERE id = $1;",
            [fixture.activityId]);
        await assertRefused(
            client,
            `INSERT INTO activity (design, session, design_snapshot, design_schema_version)
             VALUES ($1, $2, $3::jsonb, $4);`,
            [design.design, fixture.sessionId, JSON.stringify(DESIGN_SNAPSHOT),
                DESIGN_SNAPSHOT.schemaVersion],
            "23505",
            "uidx_activity_session"
        );
    });
});

test("an activity keeps one copied analysis per service, from launch or adopted", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const insert = `
            INSERT INTO activity_design_analyses
                (activity_id, service_id, document_schema, document, input_hash, source)
            VALUES ($1, $2, 'claim-typology/v1', $3::jsonb, $4, $5)
            RETURNING copied_at;
        `;
        const copied = await one(client, insert, [
            fixture.activityId, "claim-typology", "{\"questions\":[]}", "hash", "launch",
        ]);
        assert.ok(copied.copied_at instanceof Date);
        await client.query(insert, [fixture.activityId, "other-service", "{}", null, "adopted"]);

        await assertRefused(
            client,
            insert,
            [fixture.activityId, "claim-typology", "{}", "hash", "adopted"],
            "23505",
            "activity_design_analyses_pkey"
        );
        for (const source of ["manual", "Launch", ""]) {
            await assertRefused(
                client,
                insert,
                [fixture.activityId, `service-${source}`, "{}", null, source],
                "23514",
                "activity_design_analyses_source_check"
            );
        }
        await assertRefused(
            client,
            insert,
            [fixture.activityId, "no-document", null, null, "launch"],
            "23502"
        );

        // The copies go with their activity.
        await client.query("DELETE FROM activity WHERE id = $1;", [fixture.activityId]);
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM activity_design_analyses
            WHERE activity_id = $1;
        `, [fixture.activityId]), 0);
    });
});

test("deleting a group takes its rooms, messages and decision links, and keeps the rest", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        const response = await insertResponse(client, item.id, fixture.studentId, {
            groupId: fixture.groupId,
        });
        const room = await insertRoom(client, fixture);
        const otherRoom = await insertRoom(client, fixture, fixture.otherGroupId);
        const message = await insertMessage(client, room.id, { userId: fixture.studentId });
        await insertMessage(client, otherRoom.id, { userId: fixture.otherStudentId });
        const decision = await insertDecision(client, fixture, { chatRoomId: room.id });
        await client.query(INSERT_LINK_SQL, [decision.id, message.id, "window", null]);
        const job = await insertJob(client, fixture, {
            chatMessageId: message.id,
            chatRoomId:    room.id,
        });
        await setResultReferences(client, fixture, {
            chatMessageId: message.id,
            chatRoomId:    room.id,
        });

        await client.query("DELETE FROM teams WHERE id = $1;", [fixture.groupId]);

        assert.equal(await count(client, `
            SELECT count(*)::int AS count FROM chat_rooms WHERE group_id = $1;
        `, [fixture.groupId]), 0);
        assert.equal(await count(client, `
            SELECT count(*)::int AS count FROM chat_messages WHERE chat_room_id = $1;
        `, [room.id]), 0);
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM external_service_mediation_decision_messages
            WHERE decision_id = $1;
        `, [decision.id]), 0);
        assert.equal(await count(client, `
            SELECT count(*)::int AS count FROM chat_messages WHERE chat_room_id = $1;
        `, [otherRoom.id]), 1, "the other group's room keeps its messages");

        const kept = await one(
            client,
            "SELECT group_id FROM responses WHERE id = $1;",
            [response.id]
        );
        assert.deepEqual(kept, { group_id: null }, "the response stays without its group");
        const keptDecision = await one(client, `
            SELECT chat_room_id FROM external_service_mediation_decisions WHERE id = $1;
        `, [decision.id]);
        assert.deepEqual(keptDecision, { chat_room_id: null });
        const nothing = {
            item_instance_id: null,
            response_id:      null,
            chat_message_id:  null,
            chat_room_id:     null,
        };
        assert.deepEqual(await jobReferences(client, "external_service_jobs", job.id), nothing);
        assert.deepEqual(
            await jobReferences(client, "external_service_results", fixture.resultId),
            nothing
        );
    });
});

test("deleting a phase takes its item instances, responses, rooms and messages", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        const response = await insertResponse(client, item.id, fixture.studentId);
        const room = await insertRoom(client, fixture);
        const message = await insertMessage(client, room.id, {
            userId:         fixture.studentId,
            itemInstanceId: item.id,
        });
        const otherItem = await insertItem(client, fixture, { phaseId: fixture.otherPhaseId });
        await insertResponse(client, otherItem.id, fixture.studentId);
        const decision = await insertDecision(client, fixture, {
            chatRoomId:     room.id,
            itemInstanceId: item.id,
        });
        const job = await insertJob(client, fixture, {
            itemInstanceId: item.id,
            responseId:     response.id,
            chatMessageId:  message.id,
            chatRoomId:     room.id,
        });

        // As the removal of a phase that never started does: its groups first.
        await client.query("DELETE FROM teams WHERE stageid = $1;", [fixture.phaseId]);
        await client.query("DELETE FROM stages WHERE id = $1;", [fixture.phaseId]);

        for (const [sql, params] of [
            [
                "SELECT count(*)::int AS count FROM item_instances WHERE phase_id = $1;",
                [fixture.phaseId],
            ],
            ["SELECT count(*)::int AS count FROM responses WHERE id = $1;", [response.id]],
            [
                "SELECT count(*)::int AS count FROM chat_rooms WHERE phase_id = $1;",
                [fixture.phaseId],
            ],
            ["SELECT count(*)::int AS count FROM chat_messages WHERE id = $1;", [message.id]],
        ]) {
            assert.equal(await count(client, sql, params), 0, sql);
        }
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM responses AS r
            INNER JOIN item_instances AS i ON r.item_instance_id = i.id
            WHERE i.phase_id = $1;
        `, [fixture.otherPhaseId]), 1, "the other phase keeps its items and responses");
        assert.deepEqual(await jobReferences(client, "external_service_jobs", job.id), {
            item_instance_id: null,
            response_id:      null,
            chat_message_id:  null,
            chat_room_id:     null,
        });
        assert.deepEqual(await one(client, `
            SELECT chat_room_id, item_instance_id
            FROM external_service_mediation_decisions
            WHERE id = $1;
        `, [decision.id]), { chat_room_id: null, item_instance_id: null });
    });
});

test("deleting a message, an item instance or a callback result only unlinks what refers to it", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        const response = await insertResponse(client, item.id, fixture.studentId);
        const room = await insertRoom(client, fixture);
        const parent = await insertMessage(client, room.id, {
            userId:         fixture.studentId,
            itemInstanceId: item.id,
        });
        const reply = await insertMessage(client, room.id, {
            userId:   fixture.otherStudentId,
            parentId: parent.id,
        });
        const agentMessage = await insertMessage(client, room.id, {
            externalAgentId:         fixture.agentId,
            externalServiceResultId: fixture.resultId,
        });
        const decision = await insertDecision(client, fixture, { chatRoomId: room.id });
        await client.query(INSERT_LINK_SQL, [decision.id, parent.id, "window", null]);
        await client.query(INSERT_LINK_SQL, [decision.id, reply.id, "window", null]);
        const job = await insertJob(client, fixture, {
            itemInstanceId: item.id,
            responseId:     response.id,
            chatMessageId:  parent.id,
        });

        await client.query("DELETE FROM chat_messages WHERE id = $1;", [parent.id]);

        assert.deepEqual(
            await one(client, "SELECT parent_id FROM chat_messages WHERE id = $1;", [reply.id]),
            { parent_id: null },
            "a reply stays without its parent"
        );
        assert.deepEqual((await client.query(`
            SELECT chat_message_id
            FROM external_service_mediation_decision_messages
            WHERE decision_id = $1;
        `, [decision.id])).rows, [{ chat_message_id: reply.id }]);
        assert.equal(
            (await jobReferences(client, "external_service_jobs", job.id)).chat_message_id,
            null
        );

        await client.query(INSERT_MESSAGE_SQL, messageParams(room.id, {
            userId:         fixture.studentId,
            itemInstanceId: item.id,
            content:        "About the item",
        }));
        await client.query("DELETE FROM item_instances WHERE id = $1;", [item.id]);

        assert.equal(await count(client, `
            SELECT count(*)::int AS count FROM responses WHERE item_instance_id = $1;
        `, [item.id]), 0, "the instance's responses go with it");
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM chat_messages
            WHERE chat_room_id = $1 AND content = 'About the item' AND item_instance_id IS NULL;
        `, [room.id]), 1, "a message about the item stays without it");
        assert.deepEqual(await jobReferences(client, "external_service_jobs", job.id), {
            item_instance_id: null,
            response_id:      null,
            chat_message_id:  null,
            chat_room_id:     null,
        });

        await client.query(
            "DELETE FROM external_service_results WHERE id = $1;",
            [fixture.resultId]
        );
        assert.deepEqual(await one(client, `
            SELECT external_service_result_id, external_agent_id
            FROM chat_messages
            WHERE id = $1;
        `, [agentMessage.id]), {
            external_service_result_id: null,
            external_agent_id:          fixture.agentId,
        });

        await client.query(
            "DELETE FROM external_service_mediation_decisions WHERE id = $1;",
            [decision.id]
        );
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM external_service_mediation_decision_messages
            WHERE decision_id = $1;
        `, [decision.id]), 0, "a decision's links go with it");
    });
});

test("an account with responses or chat messages cannot be deleted", {
    skip: SKIP_REASON,
}, async () => {
    await inRolledBackTransaction(async client => {
        const fixture = await insertFixture(client);
        const item = await insertItem(client, fixture);
        await insertResponse(client, item.id, fixture.studentId);
        const room = await insertRoom(client, fixture);
        await insertMessage(client, room.id, { userId: fixture.otherStudentId });
        const deleteUser = "DELETE FROM users WHERE id = $1;";

        await assertRefused(
            client,
            deleteUser,
            [fixture.studentId],
            "23503",
            "responses_user_id_fkey"
        );
        await assertRefused(
            client,
            deleteUser,
            [fixture.otherStudentId],
            "23503",
            "chat_messages_user_id_fkey"
        );
    });
});

test("V56 applies on a database at V55 that holds activities", {
    skip: SKIP_REASON,
}, async () => {
    const migrationSql = await readFile(MIGRATION_URL, "utf8");

    await inRolledBackTransaction(async client => {
        await client.query("SET LOCAL lock_timeout = '10s';");
        // Go back to the schema before V56, inside this transaction only.
        await client.query(`
            DROP TABLE
                external_service_mediation_decision_messages,
                activity_design_analyses,
                chat_messages,
                chat_rooms,
                responses,
                item_instances
            CASCADE;
        `);
        await client.query(`
            ALTER TABLE activity
            DROP COLUMN design_snapshot,
            DROP COLUMN design_schema_version;
        `);
        for (const table of ["external_service_jobs", "external_service_results"]) {
            await client.query(`
                ALTER TABLE ${table}
                DROP COLUMN item_instance_id,
                DROP COLUMN response_id,
                DROP COLUMN chat_message_id,
                DROP COLUMN chat_room_id;
            `);
        }
        await client.query(`
            ALTER TABLE external_service_mediation_decisions
            DROP COLUMN chat_room_id,
            DROP COLUMN item_instance_id;
        `);

        const fixture = await insertFixture(client, { withSnapshot: false });
        await client.query(`
            INSERT INTO external_service_jobs (service_id, hook_name, session_id, phase_id)
            VALUES ($1, 'phase-started', $2, $3);
        `, [fixture.serviceId, fixture.sessionId, fixture.phaseId]);
        const decisionId = randomUUID();
        await client.query(`
            INSERT INTO external_service_mediation_decisions
                (service_id, decision_id, session_id, phase_id, decided_at, record)
            VALUES ($1, $2, $3, $4, now(), $5::jsonb);
        `, [
            fixture.serviceId,
            decisionId,
            fixture.sessionId,
            fixture.phaseId,
            JSON.stringify({ decisionId }),
        ]);

        await client.query(migrationSql);

        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM activity
            WHERE design_snapshot IS NOT NULL OR design_schema_version IS NOT NULL;
        `), 0, "no existing activity has a snapshot");
        assert.deepEqual(await one(client, `
            SELECT session FROM activity WHERE id = $1;
        `, [fixture.activityId]), { session: fixture.sessionId }, "the activity is kept");
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM external_service_jobs
            WHERE item_instance_id IS NOT NULL
               OR response_id IS NOT NULL
               OR chat_message_id IS NOT NULL
               OR chat_room_id IS NOT NULL;
        `), 0, "no existing job has a new reference");
        assert.equal(await count(client, `
            SELECT count(*)::int AS count
            FROM external_service_mediation_decisions
            WHERE chat_room_id IS NOT NULL OR item_instance_id IS NOT NULL;
        `), 0, "no existing decision has a new reference");

        // The new tables work on the replayed schema.
        const item = await insertItem(client, fixture);
        await insertResponse(client, item.id, fixture.studentId);
        const room = await insertRoom(client, fixture);
        await insertMessage(client, room.id, { userId: fixture.studentId });
    });
});
