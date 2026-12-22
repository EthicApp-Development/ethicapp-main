// Integration test for V58 (epic #1364, review of wave 6): the AI service
// callbacks that matched no job and answered an activity, which V57 kept.
//
// Like the V57 suite, it builds a database of its own on the same server
// (migration-database.mjs), since the shared database is already past V58.
// The callback payloads are in the shapes the services send (see V58's
// notes): Polyadic's room callbacks in both room name forms, the tutor's
// with top-level ids only and with client_context, the mock review's, and
// Case Analyst's, which stay.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database whose role may create databases (the postgres
// superuser of the TESTING.md container). The test is skipped, with a
// message, when the role may not.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { openMigrationDatabase } from "./migration-database.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;

let database = null;
let client = null;
let skipReason = false;

// Polyadic's room callback (ethicapp-ai-additions,
// polyadic-agents/.../base_mediator.py, send_ethicapp_callback()).
function polyadicPayload(room) {
    return {
        room,
        evaluations: [{ agent: "devils-advocate", message: "What would the other side say?" }],
        decisions:   [{
            schemaVersion: "mediation-decision/v1",
            decisionId:    randomUUID(),
            reason:        "A participant said the report should leave the data out.",
        }],
    };
}

// The tutor's callback (ethicapp-ai-additions, argumentation-tutor/backend/
// modules/ethicapp_callback.py, build_ats_callback_payload()).
const tutorFeedback = Object.freeze({
    title:           "Argument Tutor Feedback",
    summary:         "The claim is clear; the warrant is missing.",
    mode:            "analysis",
    argumentPreview: "Leaving the data out protects the neighbours",
});

function tutorTopLevelPayload() {
    // A tutor before ethicapp-ai-additions#343: the ids copied to the top
    // level, questionId among them, and no client_context.
    return {
        sessionId:  11, phaseId: 12, groupId: 13, questionId: 14, userId: 15,
        taskId:     "task-top-level",
        feedback:   tutorFeedback,
    };
}

function tutorClientContextPayload(sessionId) {
    const clientContext = {
        service:        "ethicapp",
        contextVersion: 2,
        correlationId:  randomUUID(),
        sessionId,
        phaseId:        12,
        groupId:        13,
        userId:         15,
        responseId:     16,
        itemInstanceId: 17,
        itemKey:        randomUUID(),
    };
    return {
        sessionId, phaseId: 12, groupId: 13, userId: 15,
        taskId:         "task-client-context",
        client_context: clientContext,
        feedback:       tutorFeedback,
    };
}

// Case Analyst's callbacks: a camelCase clientContext with a case or design
// id, and a document whose claim typologies carry the design's phase and
// question ids.
function claimTypologyPayload() {
    return {
        schemaVersion: "claim-typology-result/v1",
        taskId:        "task-typology",
        status:        "completed",
        clientContext: {
            service:            "case-analyst-claim-typology",
            correlationId:      "4242",
            designId:           "7",
            caseId:             "3",
            questionTextHashes: { [randomUUID()]: "sha256:abc" },
        },
        claimTypology: {
            schemaVersion: "claim-typology/v1",
            typologies:    [{ questionId: randomUUID(), phaseId: randomUUID(), types: [] }],
        },
    };
}

function evidenceInventoryPayload() {
    return {
        schemaVersion: "evidence-inventory-result/v1",
        taskId:        "task-inventory",
        status:        "completed",
        caseId:        "3",
        inventory:     { facts: [] },
        error:         null,
        clientContext: {
            service:       "case-analyst-evidence-inventory",
            correlationId: "4243",
            caseId:        "3",
        },
    };
}

async function one(sql, params = []) {
    const { rows } = await client.query(sql, params);
    return rows[0];
}

async function id(sql, params = []) {
    return (await one(sql, params)).id;
}

// A callback that matched no job, as createResult() stores it.
async function joblessResult(serviceId, status, payload) {
    return id(`
        INSERT INTO external_service_results (service_id, hook_name, status, raw_payload)
        VALUES ($1, 'callback-received', $2, $3::jsonb) RETURNING id;`,
    [serviceId, status, JSON.stringify(payload)]);
}

async function existing(ids) {
    const { rows } = await client.query(
        "SELECT id FROM external_service_results WHERE id = ANY($1::uuid[]);",
        [Object.values(ids)]);
    const present = new Set(rows.map(row => String(row.id)));
    return Object.keys(ids).filter(label => present.has(String(ids[label]))).sort();
}

describe("V58: job-less callbacks of activities are deleted, others stay (epic #1364)", () => {
    // Labels of the rows stored before V57, as on a target at the cutover.
    let beforeV57 = null;
    let afterV57 = null;
    // Labels of the rows stored at V57, to check V58's own selection.
    let atV57 = null;
    let afterV58 = null;

    before(async () => {
        database = await openMigrationDatabase(DATABASE_URL, "it1364_v58");
        ({ skipReason, client } = database);
        if (skipReason) {
            return;
        }
        await database.migrateTo(56);
        beforeV57 = {
            polyadicPositional:   await joblessResult("polyadic-devils-advocate", "failed",
                polyadicPayload("ethicapp-s12-p34-g56")),
            polyadicChatRoom:     await joblessResult("polyadic-devils-advocate", "completed",
                polyadicPayload("ethicapp-r7")),
            tutorTopLevel:        await joblessResult("argumentation-tutor-system", "failed",
                tutorTopLevelPayload()),
            tutorClientContext:   await joblessResult("argumentation-tutor-system", "failed",
                tutorClientContextPayload(11)),
            mockReview:           await joblessResult("mock-ai-response-review", "failed",
                { phaseId: 12, itemInstanceId: 17, userId: 15, status: "completed", message: "Reviewed" }),
            caseAnalystTypology:  await joblessResult("case-analyst-claim-typology", "unknown-correlation",
                claimTypologyPayload()),
            caseAnalystInventory: await joblessResult("case-analyst-evidence-inventory", "unknown-correlation",
                evidenceInventoryPayload()),
            otherRoom:            await joblessResult("polyadic-devils-advocate", "failed",
                polyadicPayload("standalone-room")),
        };

        await database.migrateTo(57);
        afterV57 = await existing(beforeV57);

        // A live activity on a database where V57 ran first: a chat room
        // that exists after V57, with a job-less callback of its room.
        const teacher = await id(`
            INSERT INTO users (name, mail, role) VALUES ('Teacher', $1, 'P') RETURNING id;`,
        [`it-1364-v58-${randomUUID()}@integration.test`]);
        const sessionId = await id(
            "INSERT INTO sessions (name, creator) VALUES ('After V57', $1) RETURNING id;", [teacher]);
        const phaseId = await id(`
            INSERT INTO stages (sesid, number, type, chat) VALUES ($1, 1, 'team', true) RETURNING id;`,
        [sessionId]);
        const groupId = await id(
            "INSERT INTO teams (sesid, stageid) VALUES ($1, $2) RETURNING id;", [sessionId, phaseId]);
        const roomId = Number(await id(`
            INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id;`,
        [sessionId, phaseId, groupId]));

        atV57 = {
            polyadicPositional:   await joblessResult("polyadic-devils-advocate", "failed",
                polyadicPayload("ethicapp-s12-p34-g56")),
            polyadicNullIds:      await joblessResult("polyadic-devils-advocate", "failed",
                polyadicPayload("ethicapp-snull-pundefined-g9")),
            polyadicWipedRoom:    await joblessResult("polyadic-devils-advocate", "completed",
                polyadicPayload(`ethicapp-r${roomId + 1000}`)),
            polyadicLiveRoom:     await joblessResult("polyadic-devils-advocate", "completed",
                polyadicPayload(`ethicapp-r${roomId}`)),
            tutorClientContext:   await joblessResult("argumentation-tutor-system", "failed", {
                taskId:         "task-client-context-only",
                client_context: tutorClientContextPayload(11).client_context,
                feedback:       tutorFeedback,
            }),
            tutorTopLevel:        await joblessResult("argumentation-tutor-system", "failed",
                { phaseId: 12, groupId: 13, userId: 15, taskId: "t", feedback: tutorFeedback }),
            mockReview:           await joblessResult("mock-ai-response-review", "failed",
                { itemInstanceId: 17, userId: 15, status: "completed", message: "Reviewed" }),
            chatIds:              await joblessResult("mock-chat-agent", "failed",
                { chatRoomId: roomId + 1000, chatMessageId: 3, message: "Hi" }),
            caseAnalystTypology:  await joblessResult("case-analyst-claim-typology", "unknown-correlation",
                claimTypologyPayload()),
            caseAnalystInventory: await joblessResult("case-analyst-evidence-inventory", "unknown-correlation",
                evidenceInventoryPayload()),
            otherRoom:            await joblessResult("polyadic-devils-advocate", "failed",
                polyadicPayload("ethicapp-room-of-a-test")),
            userOnly:             await joblessResult("argumentation-tutor-system", "failed",
                { userId: 15, taskId: "erasure" }),
            arrayPayload:         await joblessResult("polyadic-devils-advocate", "failed",
                ["room", "sessionId"]),
        };

        await database.migrateTo(58);
        afterV58 = {
            beforeV57: await existing(beforeV57),
            atV57:     await existing(atV57),
        };
    });

    after(async () => {
        await database?.close();
    });

    it("V57 keeps the job-less callbacks that name their activity in a room or without a session key", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        assert.deepEqual(afterV57, [
            "caseAnalystInventory", "caseAnalystTypology", "mockReview", "otherRoom",
            "polyadicChatRoom", "polyadicPositional",
        ]);
    });

    it("deletes Polyadic's callbacks in both room name forms, and the tutor's and the mock review's", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        assert.deepEqual(afterV58.beforeV57, ["caseAnalystInventory", "caseAnalystTypology", "otherRoom"]);
    });

    it("selects by room form, client_context and top-level ids, and keeps a live room's callbacks", async (t) => {
        if (skipReason) {
            return t.skip(skipReason);
        }
        assert.deepEqual(afterV58.atV57, [
            "arrayPayload", "caseAnalystInventory", "caseAnalystTypology", "otherRoom",
            "polyadicLiveRoom", "userOnly",
        ]);
    });
});
