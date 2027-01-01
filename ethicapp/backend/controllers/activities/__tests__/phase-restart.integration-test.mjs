// Integration tests for restarting the phase in progress (#1417, epic
// #1414), against a real PostgreSQL database with migrations V1 to V59
// applied, through POST /activities/:session_id/phases/:phase_id/restart
// with the real ownership check and transaction
// (helpers/phase-restart-helper.js). Phases are started by the real phase
// starter, and participants answer through POST /activities/:id/response and
// read their state through full_state and current_phase_state.
//
// Covered: a team phase with responses, messages and jobs restarted: its
// instances superseded and new ones at revision 1, its rooms closed and new
// ones opened for the same groups, its pending and dispatched hook jobs
// cancelled and counted (other jobs untouched), the old responses and
// messages kept, the restart logged with its counts, all at the
// transaction's now(); the clock reset (start, deadline from the duration,
// deadline handled again) and, without a duration, no deadline; the students'
// cached state dropped, so full_state and current_phase_state show only the
// new instances and rooms; a participant's next answer stored as iteration 1;
// the announcement (reason "restart") and the hooks in order; a phase that is
// not current, a finished and an archived activity (409) and another
// teacher's phase (404), with nothing written; two concurrent restarts that
// give one restart and one 409; and a stale expected start refused.
//
// The Redis cache client is replaced by an in-memory map with ioredis's key
// prefix behaviour, so the real cache invalidation runs and the suite needs
// PostgreSQL only.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions,
// phases, groups, items, responses, messages and jobs, and do not remove
// them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import pg from "pg";

import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

const FINISHED = 3;

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

// The cache, keyed without the client's prefix, as ioredis's get, set and
// del see keys; scan matches the prefixed keys, as Redis does.
const cache = new Map();

function globToRegExp(pattern) {
    let source = "";
    for (let index = 0; index < pattern.length; index += 1) {
        const character = pattern[index];
        if (character === "\\") {
            index += 1;
            source += RegExp.escape(pattern[index]);
        } else if (character === "*") {
            source += ".*";
        } else if (character === "?") {
            source += ".";
        } else {
            source += RegExp.escape(character);
        }
    }
    return new RegExp(`^${source}$`, "u");
}

let app = null;
// What the restarter and the starter announce, in order.
let effects = [];

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });

    const [
        { default: studentRouter, responseSubmissionEffects },
        { createPhaseStartRouter },
        { createPhaseRestarter },
        { createPhaseStarter },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../activities-student.js"),
        import("../phase-start.js"),
        import("../../../helpers/phase-restart-helper.js"),
        import("../../../helpers/phase-start-helper.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    redisClient.disconnect();
    const prefix = redisClient.options.keyPrefix;
    redisClient.get = async key => cache.get(key) ?? null;
    redisClient.set = async (key, value) => {
        cache.set(key, value);
        return "OK";
    };
    redisClient.del = async (...keys) => keys.filter(key => cache.delete(key)).length;
    redisClient.unlink = async (...keys) => keys.filter(key => cache.delete(key)).length;
    redisClient.scan = async (cursor, match, pattern) => {
        const matcher = globToRegExp(pattern);
        return ["0", [...cache.keys()].map(key => `${prefix}${key}`)
            .filter(key => matcher.test(key))];
    };

    const connect = () => pool.connect();
    const starter = createPhaseStarter({
        connect,
        invalidateStudentPhaseState: async () => {},
        notifyPhaseStarted:          async () => {},
        dispatchPhaseHook:           async () => {},
        logger:                      { warn() {}, error() {} },
    });
    // The default student cache invalidation, on the in-memory cache.
    const restarter = createPhaseRestarter({
        connect,
        notifyPhaseStarted: async (sessionId, transition) => {
            effects.push(["notify", sessionId, transition]);
        },
        dispatchPhaseHook: async (hookName, context) => {
            effects.push([hookName, context]);
        },
        logger: { error: (...args) => effects.push(["error", ...args]) },
    });

    return {
        studentRouter,
        responseSubmissionEffects,
        starter,
        restartRouter: createPhaseStartRouter({ phaseRestarter: restarter }),
        async close() {
            for (const method of ["get", "set", "del", "unlink", "scan"]) {
                delete redisClient[method];
            }
            await (await rpg2.getDBInstance(config.dbconnString)).end();
            await pool.end();
        },
    };
}

async function createUser(role) {
    const [user] = await query(`
        INSERT INTO users (name, mail, role)
        VALUES ('Integration user', $1, $2)
        RETURNING id;
    `, [`${randomUUID()}@integration.test`, role]);
    return { uid: Number(user.id), role };
}

function sdItem(text) {
    return {
        key:              randomUUID(),
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                text,
            l_pole:                                "No",
            r_pole:                                "Yes",
            points:                                7,
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        },
    };
}

// A team phase with chat, two items and ten minutes, then an individual one.
function designSnapshot() {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Integration design",
        phases:        [
            {
                key:                randomUUID(),
                mode:               "team",
                chat:               true,
                anonymous:          false,
                stdntAmount:        2,
                grouping_algorithm: "random",
                instructions:       "Discuss.",
                prevPhasesResponse: [],
                durationMinutes:    10,
                items:              [sdItem("Is it fair?"), sdItem("Is it legal?")],
            },
            {
                key:                randomUUID(),
                mode:               "individual",
                chat:               false,
                anonymous:          false,
                stdntAmount:        1,
                grouping_algorithm: null,
                instructions:       "Answer.",
                prevPhasesResponse: [],
                items:              [sdItem("Again?")],
            },
        ],
    };
}

async function createActivity(teacher, students, { timeMode = "soft" } = {}) {
    const snapshot = designSnapshot();
    const [{ id: sessionId }] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type, time_mode,
                              ai_services_enabled)
        VALUES ('Integration session', '', $1, now(), 1, 'T', $2, false)
        RETURNING id;
    `, [teacher.uid, timeMode]);
    const [{ id: designId }] = await query(
        "INSERT INTO designs (creator, design) VALUES ($1, $2) RETURNING id;",
        [teacher.uid, snapshot]
    );
    await query(`
        INSERT INTO activity (design, session, design_snapshot, design_schema_version)
        VALUES ($1, $2, $3, 'ethicapp-design/v2');
    `, [designId, sessionId, snapshot]);
    await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2);", [sessionId, teacher.uid]);
    for (const student of students) {
        await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2);",
            [sessionId, student.uid]);
    }
    return { sessionId: Number(sessionId), teacher, snapshot };
}

async function startPhase(activity, expectedPhaseNumber) {
    const result = await app.starter.startNextPhase({
        sessionId: activity.sessionId,
        teacherId: activity.teacher.uid,
        expectedPhaseNumber,
    });
    assert.equal(result.status, "started");
    await result.hooks;
    return result.phase;
}

function restart(session, activity, phaseId, body = {}) {
    return requestRouter(app.restartRouter, {
        method: "POST",
        path:   `/activities/${activity.sessionId}/phases/${phaseId}/restart`,
        body,
        session,
    });
}

function submit(student, activity, itemInstanceId, value) {
    return requestRouter(app.studentRouter, {
        method:  "POST",
        path:    `/activities/${activity.sessionId}/response`,
        body:    { itemInstanceId, body: { value } },
        session: student,
    });
}

function fullState(student, activity) {
    return requestRouter(app.studentRouter, {
        path:    `/activities/${activity.sessionId}/users/${student.uid}/full_state`,
        session: student,
    });
}

function currentPhaseState(student, activity) {
    return requestRouter(app.studentRouter, {
        path:    `/activities/${activity.sessionId}/current_phase_state`,
        session: student,
    });
}

async function instancesOf(phaseId) {
    return query(`
        SELECT id, item_key, position, revision, superseded_at
        FROM item_instances
        WHERE phase_id = $1
        ORDER BY id;
    `, [phaseId]);
}

async function roomsOf(phaseId) {
    return query(`
        SELECT id, group_id, opened_at, closed_at
        FROM chat_rooms
        WHERE phase_id = $1
        ORDER BY id;
    `, [phaseId]);
}

async function restartsOf(phaseId) {
    return query(`
        SELECT session_id, phase_id, restarted_by, restarted_at, reason, structural_correction,
               superseded_instances, closed_rooms, cancelled_jobs
        FROM phase_restarts
        WHERE phase_id = $1
        ORDER BY id;
    `, [phaseId]);
}

async function insertJob(activity, phaseId, { kind = "hook", status, itemInstanceId = null,
    chatRoomId = null }) {
    const [job] = await query(`
        INSERT INTO external_service_jobs (service_id, hook_name, status, kind, session_id,
                                           phase_id, item_instance_id, chat_room_id)
        VALUES ('mock-service', $1, $2, $3, $4, $5, $6, $7)
        RETURNING id;
    `, [kind === "room" ? "phase-started" : "student-response-submitted", status, kind,
        activity.sessionId, phaseId, itemInstanceId, chatRoomId]);
    return job.id;
}

async function jobStatuses(ids) {
    const rows = await query(`
        SELECT id, status, completed_at
        FROM external_service_jobs
        WHERE id = ANY($1::uuid[]);
    `, [ids]);
    return new Map(rows.map(row => [row.id, row]));
}

describe("restarting the phase in progress (#1417)", { skip: SKIP_REASON }, () => {
    let teacher;
    let otherTeacher;
    let students;

    before(async () => {
        app = await loadApplication();
        teacher = await createUser("P");
        otherTeacher = await createUser("P");
        students = [];
        for (let index = 0; index < 4; index += 1) {
            students.push(await createUser("A"));
        }
    });

    after(async () => {
        await app?.close();
    });

    beforeEach(() => {
        cache.clear();
        effects = [];
        mock.method(app.responseSubmissionEffects, "notifyTeacher", () => {});
        mock.method(app.responseSubmissionEffects, "dispatchHook", async () => {});
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it("restarts a team phase with responses, messages and jobs, keeping the old rows",
        async () => {
            const activity = await createActivity(teacher, students);
            const phase = await startPhase(activity, 0);
            const oldInstances = await instancesOf(phase.id);
            const oldRooms = await roomsOf(phase.id);
            assert.equal(oldInstances.length, 2);
            assert.equal(oldRooms.length, 2, "two groups of two");

            // Answers, one of them twice, and a message in each room.
            const [first, second] = students;
            assert.equal((await submit(first, activity, oldInstances[0].id, 3)).status, 201);
            assert.equal((await submit(first, activity, oldInstances[0].id, 5)).status, 201);
            assert.equal((await submit(second, activity, oldInstances[1].id, 6)).status, 201);
            for (const room of oldRooms) {
                await query(`
                    INSERT INTO chat_messages (chat_room_id, user_id, content)
                    VALUES ($1, $2, 'Before the restart');
                `, [room.id, teacher.uid]);
            }
            const responsesBefore = await query(`
                SELECT * FROM responses WHERE item_instance_id = ANY($1::integer[]) ORDER BY id;
            `, [oldInstances.map(row => row.id)]);
            const messagesBefore = await query(`
                SELECT * FROM chat_messages WHERE chat_room_id = ANY($1::integer[]) ORDER BY id;
            `, [oldRooms.map(row => row.id)]);

            // Jobs: two to cancel, and four that stay as they are.
            const otherActivity = await createActivity(teacher, []);
            const otherPhase = await startPhase(otherActivity, 0);
            const jobs = {
                pending: await insertJob(activity, phase.id,
                    { status: "pending", itemInstanceId: oldInstances[0].id }),
                dispatched: await insertJob(activity, phase.id,
                    { status: "dispatched", chatRoomId: oldRooms[1].id }),
                completed: await insertJob(activity, phase.id,
                    { status: "completed", itemInstanceId: oldInstances[1].id }),
                room: await insertJob(activity, phase.id,
                    { kind: "room", status: "open", chatRoomId: oldRooms[0].id }),
                roomPending: await insertJob(activity, phase.id,
                    { kind: "room", status: "pending", chatRoomId: oldRooms[1].id }),
                otherPhase: await insertJob(otherActivity, otherPhase.id,
                    { status: "pending" }),
            };

            // A clock that started two minutes ago, whose deadline passed and
            // was handled.
            await query(`
                UPDATE stages
                SET started_at = now() - interval '2 minutes',
                    ends_at = now() - interval '1 minute',
                    deadline_handled_at = now() - interval '1 minute'
                WHERE id = $1;
            `, [phase.id]);

            // The students' cached state, as their apps loaded it.
            assert.equal((await fullState(first, activity)).status, 200);
            assert.equal((await currentPhaseState(first, activity)).status, 200);
            assert.ok([...cache.keys()].some(key => key.startsWith("tasks:")));

            const response = await restart(teacher, activity, phase.id,
                { reason: "  The poles were swapped.  " });

            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.deepEqual(response.body.phase, { id: phase.id, number: 1 });
            assert.deepEqual(
                (({ supersededInstances, createdInstances, closedRooms, openedRooms,
                    cancelledJobs }) => ({ supersededInstances, createdInstances, closedRooms,
                    openedRooms, cancelledJobs }))(response.body.restart),
                { supersededInstances: 2, createdInstances:    2, closedRooms:         2, openedRooms:         2,
                    cancelledJobs:       2 });

            const [logged] = await restartsOf(phase.id);
            assert.deepEqual({ ...logged, restarted_at: undefined }, {
                session_id:            activity.sessionId,
                phase_id:              phase.id,
                restarted_by:          teacher.uid,
                restarted_at:          undefined,
                reason:                "The poles were swapped.",
                structural_correction: false,
                superseded_instances:  2,
                closed_rooms:          2,
                cancelled_jobs:        2,
            });
            const at = logged.restarted_at.getTime();

            // Instances: the old ones superseded, new ones at revision 1 with
            // the same keys and positions.
            const instances = await instancesOf(phase.id);
            const superseded = instances.filter(row => row.superseded_at !== null);
            const current = instances.filter(row => row.superseded_at === null);
            assert.deepEqual(superseded.map(row => row.id), oldInstances.map(row => row.id));
            assert.ok(superseded.every(row => row.superseded_at.getTime() === at),
                "superseded at the transaction's now()");
            assert.deepEqual(current.map(row => [row.item_key, row.position, row.revision]),
                oldInstances.map(row => [row.item_key, row.position, 1]));

            // Rooms: closed, and new ones for the same groups.
            const rooms = await roomsOf(phase.id);
            const closed = rooms.filter(row => row.closed_at !== null);
            const open = rooms.filter(row => row.closed_at === null);
            assert.deepEqual(closed.map(row => row.id), oldRooms.map(row => row.id));
            assert.ok(closed.every(row => row.closed_at.getTime() === at));
            assert.deepEqual(open.map(row => row.group_id).sort(),
                oldRooms.map(row => row.group_id).sort());
            assert.ok(open.every(row => row.opened_at.getTime() === at));

            // The old run's responses and messages are untouched.
            assert.deepEqual(await query(`
                SELECT * FROM responses WHERE item_instance_id = ANY($1::integer[]) ORDER BY id;
            `, [oldInstances.map(row => row.id)]), responsesBefore);
            assert.deepEqual(await query(`
                SELECT * FROM chat_messages WHERE chat_room_id = ANY($1::integer[]) ORDER BY id;
            `, [oldRooms.map(row => row.id)]), messagesBefore);

            // Jobs: pending and dispatched hook jobs cancelled; the others kept.
            const statuses = await jobStatuses(Object.values(jobs));
            assert.equal(statuses.get(jobs.pending).status, "cancelled");
            assert.equal(statuses.get(jobs.pending).completed_at.getTime(), at);
            assert.equal(statuses.get(jobs.dispatched).status, "cancelled");
            assert.equal(statuses.get(jobs.completed).status, "completed");
            assert.equal(statuses.get(jobs.room).status, "open",
                "room jobs are closed by the phase-ended hook");
            assert.equal(statuses.get(jobs.roomPending).status, "pending");
            assert.equal(statuses.get(jobs.otherPhase).status, "pending");

            // The clock starts again, ten minutes from now, to be handled.
            const [clock] = await query(`
                SELECT started_at, ends_at, deadline_handled_at, duration_seconds
                FROM stages WHERE id = $1;
            `, [phase.id]);
            assert.equal(clock.started_at.getTime(), at);
            assert.equal(clock.duration_seconds, 600);
            assert.equal(clock.ends_at.getTime() - clock.started_at.getTime(), 600_000);
            assert.equal(clock.deadline_handled_at, null);
            assert.equal(new Date(response.body.clock.startedAt).getTime(), at);

            // Announced after the commit, hooks in order with the restart's
            // context.
            const context = {
                sessionId:      activity.sessionId,
                phaseId:        phase.id,
                startedPhaseId: phase.id,
                endedPhaseId:   phase.id,
                reason:         "restart",
            };
            for (let attempt = 0; attempt < 50 && effects.length < 3; attempt += 1) {
                await delay(10);
            }
            assert.deepEqual(effects, [
                ["notify", activity.sessionId,
                    { phaseId: phase.id, phaseNumber: 1, reason: "restart" }],
                ["phase-ended", context],
                ["phase-started", context],
            ]);

            // The students' state, read without `invalidate`, shows only the
            // new instances and the new room.
            const state = await fullState(first, activity);
            assert.equal(state.status, 200);
            const [statePhase] = state.body.state.phases;
            assert.deepEqual(statePhase.tasks.map(task => task.itemInstanceId),
                current.map(row => row.id));
            assert.deepEqual(statePhase.responses, [], "no answer to the new run yet");
            const firstGroup = await query(`
                SELECT t.id FROM teams AS t
                INNER JOIN teamusers AS tu ON tu.tmid = t.id
                WHERE t.stageid = $1 AND tu.uid = $2;
            `, [phase.id, first.uid]);
            assert.equal(statePhase.chatRoomId,
                open.find(row => row.group_id === firstGroup[0].id).id);
            const phaseState = await currentPhaseState(first, activity);
            assert.deepEqual(phaseState.body.phase.tasks.map(task => task.itemInstanceId),
                current.map(row => row.id));

            // An answer to an old instance is refused; to a new one, it is
            // iteration 1.
            const late = await submit(first, activity, oldInstances[0].id, 4);
            assert.notEqual(late.status, 201);
            const again = await submit(first, activity, current[0].id, 4);
            assert.equal(again.status, 201, JSON.stringify(again.body));
            assert.equal(again.body.response.iteration, 1);
            assert.equal(again.body.response.item_revision ?? again.body.response.itemRevision, 1);
        });

    it("resets the clock of a phase without a duration and keeps no deadline", async () => {
        const activity = await createActivity(teacher, students.slice(0, 2), { timeMode: "none" });
        const phase = await startPhase(activity, 0);
        await query("UPDATE stages SET started_at = now() - interval '5 minutes' WHERE id = $1;",
            [phase.id]);

        const response = await restart(teacher, activity, phase.id);

        assert.equal(response.status, 200);
        assert.equal(response.body.clock.endsAt, null);
        const [clock] = await query(
            "SELECT started_at, ends_at, duration_seconds FROM stages WHERE id = $1;", [phase.id]);
        assert.equal(clock.ends_at, null);
        assert.equal(clock.duration_seconds, null);
        assert.ok(Date.now() - clock.started_at.getTime() < 60_000);
        const [logged] = await restartsOf(phase.id);
        assert.equal(logged.reason, null);
        assert.equal(logged.cancelled_jobs, 0);
    });

    it("refuses a phase that is not current, a finished or archived activity, and another "
        + "teacher's phase, writing nothing", async () => {
        const activity = await createActivity(teacher, students.slice(0, 2));
        const first = await startPhase(activity, 0);
        const second = await startPhase(activity, 1);

        const notCurrent = await restart(teacher, activity, first.id);
        assert.equal(notCurrent.status, 409);
        assert.equal(notCurrent.body.code, "PHASE_NOT_CURRENT");

        const others = await restart(otherTeacher, activity, second.id);
        assert.equal(others.status, 404);
        assert.deepEqual(others.body, { error: "Phase not found.", code: "PHASE_NOT_FOUND" });

        await query("UPDATE sessions SET status = $1 WHERE id = $2;",
            [FINISHED, activity.sessionId]);
        const finished = await restart(teacher, activity, second.id);
        assert.equal(finished.status, 409);
        assert.equal(finished.body.code, "ACTIVITY_FINISHED");

        await query("UPDATE sessions SET archived = true WHERE id = $1;", [activity.sessionId]);
        const archived = await restart(teacher, activity, second.id);
        assert.equal(archived.status, 409);
        assert.equal(archived.body.code, "ACTIVITY_FINISHED", "finished is checked first");

        // An archived activity that is not finished, which archiving refuses
        // but the restart checks anyway.
        await query("UPDATE sessions SET status = 2 WHERE id = $1;", [activity.sessionId]);
        const archivedRunning = await restart(teacher, activity, second.id);
        assert.equal(archivedRunning.status, 409);
        assert.equal(archivedRunning.body.code, "ACTIVITY_ARCHIVED");

        for (const phase of [first, second]) {
            assert.deepEqual(await restartsOf(phase.id), []);
            assert.ok((await instancesOf(phase.id)).every(row => row.superseded_at === null));
        }
        assert.deepEqual(effects, []);
    });

    it("gives one restart for two concurrent requests, and refuses the other", async () => {
        const activity = await createActivity(teacher, students);
        const phase = await startPhase(activity, 0);

        // Hold the session so that both requests read the phase's start and
        // then wait for the lock.
        const holder = await pool.connect();
        let results;
        try {
            await holder.query("BEGIN");
            await holder.query("SELECT id FROM sessions WHERE id = $1 FOR UPDATE;",
                [activity.sessionId]);
            const requests = [
                restart(teacher, activity, phase.id, { reason: "one" }),
                restart(teacher, activity, phase.id, { reason: "two" }),
            ];
            let waiting = 0;
            for (let attempt = 0; attempt < 200 && waiting < 2; attempt += 1) {
                await delay(10);
                const [row] = await query(`
                    SELECT count(*)::integer AS waiting
                    FROM pg_stat_activity
                    WHERE wait_event_type = 'Lock'
                      AND query LIKE '%FROM sessions%FOR UPDATE%';
                `);
                waiting = row.waiting;
            }
            assert.equal(waiting, 2, "both requests wait for the session");
            await holder.query("COMMIT");
            results = await Promise.all(requests);
        } finally {
            holder.release();
        }

        const statuses = results.map(response => response.status).sort();
        assert.deepEqual(statuses, [200, 409]);
        const refused = results.find(response => response.status === 409);
        assert.equal(refused.body.code, "PHASE_RESTARTED");
        assert.equal(new Date(refused.body.startedAt).getTime(),
            new Date(results.find(response => response.status === 200).body.clock.startedAt)
                .getTime());

        assert.equal((await restartsOf(phase.id)).length, 1);
        const instances = await instancesOf(phase.id);
        assert.equal(instances.filter(row => row.superseded_at === null).length, 2);
        assert.equal(instances.length, 4, "one set superseded, one current");
        const rooms = await roomsOf(phase.id);
        assert.equal(rooms.filter(row => row.closed_at === null).length, 2);
        assert.equal(rooms.length, 4);
    });

    it("refuses a stale expected start and accepts the current one", async () => {
        const activity = await createActivity(teacher, students.slice(0, 2));
        const phase = await startPhase(activity, 0);
        const [{ started_at: startedAt }] = await query(
            "SELECT started_at FROM stages WHERE id = $1;", [phase.id]);

        const firstRestart = await restart(teacher, activity, phase.id,
            { expectedStartedAt: startedAt.toISOString() });
        assert.equal(firstRestart.status, 200);

        const stale = await restart(teacher, activity, phase.id,
            { expectedStartedAt: startedAt.toISOString() });
        assert.equal(stale.status, 409);
        assert.equal(stale.body.code, "PHASE_RESTARTED");

        const fresh = await restart(teacher, activity, phase.id,
            { expectedStartedAt: firstRestart.body.clock.startedAt });
        assert.equal(fresh.status, 200);
        assert.equal((await restartsOf(phase.id)).length, 2);
    });
});
