// Integration tests for what GET /activities/:id/users/:user_id/external_service_results
// returns after a phase restart (#1443, epic #1414), against a real
// PostgreSQL database with migrations V1 to V60 applied.
//
// The fixture is a team phase in progress, built with the response fixtures,
// whose design snapshot enables a test service and whose session is pinned
// to a policy version that allows it. The service published to a participant
// a result about the phase's item instance, one about the group's chat room,
// one whose stored row names no item instance but whose entry names the
// phase's instance, and one with neither reference. The teacher then restarts
// the phase with the real restartPhaseInTransaction()
// (helpers/phase-restart-helper.js), which supersedes the instance, closes
// the room and opens a new one; the service publishes a result about the new
// instance and one about the new room.
//
// The route, its access check, the registry's choice of services and the
// reader bound to the participant run their real SQL. Only the adapter is a
// stub: a `student-results-reading` handler that rebuilds one entry per
// stored result its reader returns.
//
// Covered:
// - by default, no result of the superseded instance or the closed room, the
//   new run's results and the result with neither reference;
// - with `include_superseded=true`, every result, each with `superseded`.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, a policy version,
// designs, sessions, phases, groups, items, rooms, jobs, results and a
// restart, and do not remove them.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { createFixtures } from "./item-response-fixtures.mjs";
import { requestStudentResults } from "./student-results-request.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const SERVICE_ID = "integration-superseded-results-service";

let pool = null;
let app = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
const fixtures = createFixtures(query);

async function loadApplication() {
    // The application's database settings are read when its modules are
    // imported, so DATABASE_URL must be set first.
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { createStudentExternalResultsRouter },
        { restartPhaseInTransaction },
        { ExternalServicesRegistry },
        { ExternalServiceReportResultsService },
        { STUDENT_RESULTS_READING_HOOK },
        { createAiServicePolicyStore },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../student-external-results.js"),
        import("../../../helpers/phase-restart-helper.js"),
        import("../../../services/external-services.service.js"),
        import("../../../services/external-service-report-results.service.js"),
        import("../../../external-services/catalog.js"),
        import("../../../helpers/ai-service-policy.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    // Nothing here reads Redis: the restart is not announced.
    redisClient.disconnect();

    const noJobs = new Proxy({}, {
        get: (target, name) => async () => assert.fail(`no job is written (${String(name)})`),
    });
    const registry = new ExternalServicesRegistry({
        jobsService:             noJobs,
        reportResultsStore:      new ExternalServiceReportResultsService({ dbQuery: query }),
        aiServicePolicy:         createAiServicePolicyStore({ getDb: async () => pool }),
        isAiAdditionsConfigured: async () => assert.fail("the connection is not read"),
        developmentAdapters:     false,
    });
    registry.initialized = true;
    registry.services.set(SERVICE_ID, {
        id:          SERVICE_ID,
        development: false,
        requires:    ["argumentation-tutor"],
        hooks:       [STUDENT_RESULTS_READING_HOOK],
        globalHooks: [],
        scopes:      ["response"],
        report:      null,
    });
    // An adapter rebuilding what it published: one entry per stored result.
    // A result stored without an item instance takes the one its payload
    // names, as an adapter reading its callback could.
    registry.subscribe(SERVICE_ID, STUDENT_RESULTS_READING_HOOK, async (context, { results }) =>
        (await results.list()).map(result => ({
            resultId:       result.id,
            phaseId:        result.phaseId,
            itemInstanceId: result.itemInstanceId ?? result.rawPayload.itemInstanceId ?? null,
            component:      { componentId: "integration-component" },
            payload:        { text: result.rawPayload.text },
            message:        null,
            status:         "completed",
            publishedAt:    result.receivedAt,
        })));

    async function restartPhase({ sessionId, phaseId, userId }) {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const outcome = await restartPhaseInTransaction(client, {
                sessionId, phaseId, userId, reason: "Integration test #1443",
            });
            await client.query(outcome.status === "restarted" ? "COMMIT" : "ROLLBACK");
            return outcome;
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }

    return {
        router: createStudentExternalResultsRouter({ registry }),
        restartPhase,
        async close() {
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

// Enables the test service in the activity's first phase, turns the
// session's AI services on (the fixtures launch with them off, #970) and
// pins it to a policy version that allows its AI service.
async function enableService(activity) {
    const [version] = await query(`
        INSERT INTO ai_service_policy_versions (allowed_service_ids, note)
        VALUES ('{argumentation-tutor}', 'Integration test #1443')
        RETURNING id;
    `);
    await query(`
        UPDATE sessions
        SET ai_service_policy_version_id = $1, ai_services_enabled = true
        WHERE id = $2;
    `, [version.id, activity.sessionId]);
    activity.snapshot.phases[0].externalServices = { enabledServiceIds: [SERVICE_ID] };
    await query("UPDATE activity SET design_snapshot = $1::jsonb WHERE session = $2;",
        [JSON.stringify(activity.snapshot), activity.sessionId]);
}

// A completed callback of the test service for `user`, through a job as a
// dispatched hook creates it, with the job's references copied to the
// result, received at 10:`minute` on 2026-12-24. `claimedItemInstanceId` is
// an item instance its payload names.
async function storeResult(activity, phaseId, user, text, minute, {
    itemInstanceId = null,
    chatRoomId = null,
    claimedItemInstanceId = null,
} = {}) {
    const [job] = await query(`
        INSERT INTO external_service_jobs
            (service_id, hook_name, status, session_id, phase_id, user_id,
             item_instance_id, chat_room_id)
        VALUES ($1, 'student-response-submitted', 'completed', $2, $3, $4, $5, $6)
        RETURNING id;
    `, [SERVICE_ID, activity.sessionId, phaseId, user.uid, itemInstanceId, chatRoomId]);
    const [result] = await query(`
        INSERT INTO external_service_results
            (job_id, correlation_id, service_id, status, session_id, phase_id,
             user_id, raw_payload, received_at, item_instance_id, chat_room_id)
        VALUES ($1, $2, $3, 'completed', $4, $5, $6, $7::jsonb, $8, $9, $10)
        RETURNING id;
    `, [
        job.id, String(job.id), SERVICE_ID, activity.sessionId, phaseId, user.uid,
        JSON.stringify({ text, itemInstanceId: claimedItemInstanceId }),
        `2026-12-24T10:${String(minute).padStart(2, "0")}:00Z`,
        itemInstanceId, chatRoomId,
    ]);
    return result.id;
}

describe("student results after a phase restart (#1443)", { skip: SKIP_REASON }, () => {
    let ana = null;
    let activity = null;
    const ids = {};

    before(async () => {
        app = await loadApplication();

        const teacher = await fixtures.createUser("P");
        ana = await fixtures.createUser("A");
        const beto = await fixtures.createUser("A");
        activity = await fixtures.createActivity(teacher, [ana, beto], [{ mode: "team" }]);
        await enableService(activity);
        const phase = await fixtures.startPhase(activity, "teacher", { groupMembers: [ana, beto] });
        // Phase start opens a room per group (#1371); the fixtures leave it out.
        const [{ id: oldRoomId }] = await query(
            "INSERT INTO chat_rooms (session_id, phase_id, group_id) VALUES ($1, $2, $3) RETURNING id;",
            [activity.sessionId, phase.id, phase.groupId]
        );

        ids.oldItem = await storeResult(activity, phase.id, ana, "Old item", 0, {
            itemInstanceId: phase.itemInstanceId,
        });
        ids.oldRoom = await storeResult(activity, phase.id, ana, "Old room", 1, {
            chatRoomId: oldRoomId,
        });
        ids.claimedOldItem = await storeResult(activity, phase.id, ana, "Claimed old item", 2, {
            claimedItemInstanceId: phase.itemInstanceId,
        });
        ids.phaseOnly = await storeResult(activity, phase.id, ana, "Phase only", 3);

        const outcome = await app.restartPhase({
            sessionId: activity.sessionId,
            phaseId:   phase.id,
            userId:    teacher.uid,
        });
        assert.equal(outcome.status, "restarted");
        assert.deepEqual(outcome.restart.supersededInstanceIds.map(Number), [phase.itemInstanceId]);
        assert.deepEqual(outcome.restart.closedRoomIds.map(Number), [Number(oldRoomId)]);

        const [{ id: newItemInstanceId }] = await query(
            "SELECT id FROM item_instances WHERE phase_id = $1 AND superseded_at IS NULL;",
            [phase.id]
        );
        const [{ id: newRoomId }] = await query(
            "SELECT id FROM chat_rooms WHERE phase_id = $1 AND closed_at IS NULL;",
            [phase.id]
        );
        ids.newItem = await storeResult(activity, phase.id, ana, "New item", 4, {
            itemInstanceId: newItemInstanceId,
        });
        ids.newRoom = await storeResult(activity, phase.id, ana, "New room", 5, {
            chatRoomId: newRoomId,
        });
    });

    after(async () => {
        await app?.close();
    });

    function results(options = {}) {
        return requestStudentResults(app.router, {
            session:   ana,
            sessionId: activity.sessionId,
            ...options,
        });
    }

    it("leaves out the results of the superseded instance and the closed room", async () => {
        const response = await results();

        assert.equal(response.status, 200);
        assert.deepEqual(
            response.body.results.map(({ resultId }) => resultId),
            [ids.phaseOnly, ids.newItem, ids.newRoom]
        );
        assert.ok(response.body.results.every(result => !Object.hasOwn(result, "superseded")));
    });

    it("returns every result, each marked, with include_superseded=true", async () => {
        const response = await results({ query: { include_superseded: "true" } });

        assert.equal(response.status, 200);
        assert.deepEqual(
            response.body.results.map(({ resultId, superseded }) => [resultId, superseded]),
            [
                [ids.oldItem, true],
                [ids.oldRoom, true],
                [ids.claimedOldItem, true],
                [ids.phaseOnly, false],
                [ids.newItem, false],
                [ids.newRoom, false],
            ]
        );
    });
});
