// Integration tests for the races around a phase restart (#1430, epic
// #1414, wave 4 contracts 19 to 22), against a real PostgreSQL database with
// migrations V1 to V59 applied. Phases are started by the real phase starter,
// restarted by the real restarter and its route, finished by the real
// finisher, answered through POST /activities/:id/response and read through
// full_state and current_phase_state.
//
// Covered:
// - a phase start that commits while a restart's announcement is still
//   dropping the cache emits its events and runs its hooks after the
//   restart's (contract 20);
// - a response whose store waits for a restart's commit is refused with 409
//   ITEM_SUPERSEDED and stores nothing; a response that locked its item
//   instance first is stored before the restart supersedes it, and the
//   restart waits for it (contract 19);
// - finishing right after a restart leaves no Polyadic room job open: the
//   finish runs after the restart's hooks, and a restart's phase-started that
//   comes after a finish is not dispatched;
// - a hook job created after a restart for a superseded item instance or a
//   closed chat room is cancelled and not sent, also when it is created while
//   the restart is committing; a job for the new instance and room is sent;
// - a student state cache write that read the database before a restart and
//   writes after it is not read after it (contract 22), with the cache's real
//   key prefix (`ethicapp`, no separator) and every key written with a TTL.
//
// Polyadic is a fake hook dispatcher over the real room jobs table: its
// phase-started opens a room job per open room of the phase, after a delay,
// and phase-ended and activity-finished close them as the registry does
// (closeRoomJobsForHook). The Redis cache client is replaced by an in-memory
// map that keeps ioredis's key prefix, so the suite needs PostgreSQL only.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, designs, sessions,
// phases, groups, items, responses and jobs, and do not remove them.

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

const POLYADIC = "polyadic-race-test";

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

// The cache as Redis holds it: keys with the client's prefix. get, set and
// del take keys without it, as ioredis does. Every set is recorded with its
// options, and `beforeSet` may hold a write.
const cache = new Map();
const cacheWrites = [];
let beforeSet = async () => {};

let app = null;
// What the starter and the restarter announce and dispatch, in order.
let effects = [];

function quietLogger() {
    return { warn() {}, error: (...args) => effects.push(["error", String(args[0])]) };
}

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 12 });

    const [
        { default: studentRouter, responseSubmissionEffects },
        { createPhaseStartRouter },
        restartHelper,
        { createPhaseStarter },
        { createActivityFinisher },
        { storeResponse },
        { ExternalServiceJobsService },
        { ExternalServiceRoomJobsService },
        { ExternalServicesRegistry },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../activities-student.js"),
        import("../phase-start.js"),
        import("../../../helpers/phase-restart-helper.js"),
        import("../../../helpers/phase-start-helper.js"),
        import("../../../helpers/activity-finish-helper.js"),
        import("../../../helpers/response-store.js"),
        import("../../../services/external-service-jobs.service.js"),
        import("../../../services/external-service-room-jobs.service.js"),
        import("../../../services/external-services.service.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    redisClient.disconnect();
    const prefix = redisClient.options.keyPrefix;
    assert.equal(prefix, "ethicapp", "the cache's real key prefix, with no separator");
    redisClient.get = async key => cache.get(`${prefix}${key}`) ?? null;
    redisClient.set = async (key, value, ...options) => {
        await beforeSet(key);
        cacheWrites.push({ key: `${prefix}${key}`, options });
        if (options.includes("NX") && cache.has(`${prefix}${key}`)) {
            return null;
        }
        cache.set(`${prefix}${key}`, value);
        return "OK";
    };
    redisClient.del = async (...keys) => keys.filter(key => cache.delete(`${prefix}${key}`)).length;

    const dbQuery = async (sql, params = []) => (await pool.query(sql, params)).rows;
    const jobs = new ExternalServiceJobsService({ dbQuery });
    const roomJobs = new ExternalServiceRoomJobsService({ dbQuery });
    const connect = () => pool.connect();

    // Polyadic as the registry and its adapter treat it: phase-started opens
    // a room job per open room of the phase, after a delay (an external
    // call); phase-ended closes the phase's room jobs, only those of closed
    // rooms on a restart.
    const polyadic = {
        startedDelayMs: 0,
        async dispatch(hookName, context) {
            effects.push([hookName, context]);
            if (hookName === "phase-ended") {
                await roomJobs.closeRoomJobs({
                    sessionId:       context.sessionId,
                    phaseId:         context.phaseId,
                    closedRoomsOnly: context.reason === "restart",
                });
            } else if (hookName === "phase-started") {
                await delay(polyadic.startedDelayMs);
                const rooms = await dbQuery(`
                    SELECT id, group_id FROM chat_rooms
                    WHERE phase_id = $1 AND closed_at IS NULL
                    ORDER BY id;
                `, [context.phaseId]);
                for (const room of rooms) {
                    const job = await roomJobs.createRoomJob({
                        serviceId:  POLYADIC,
                        hookName,
                        sessionId:  context.sessionId,
                        phaseId:    context.phaseId,
                        groupId:    room.group_id,
                        chatRoomId: room.id,
                    });
                    await roomJobs.openRoomJob(job.id);
                }
            }
        },
    };

    // The restart's cache invalidation is the real one, and may be held.
    const studentState = await import("../../../helpers/student-activity-state-helper.js");
    const invalidation = { hold: null };
    const restarter = restartHelper.createPhaseRestarter({
        connect,
        invalidateStudentPhaseContent: async (sessionId, options) => {
            if (invalidation.hold) {
                await invalidation.hold();
            }
            await studentState.invalidateCachedStudentPhaseContent(sessionId, options);
        },
        notifyPhaseStarted: async (sessionId, transition) => {
            effects.push(["notify", transition.reason, transition.phaseId]);
        },
        dispatchPhaseHook: (hookName, context) => polyadic.dispatch(hookName, context),
        logger:            quietLogger(),
    });
    const starter = createPhaseStarter({
        connect,
        notifyPhaseStarted: async (sessionId, transition) => {
            effects.push(["notify", transition.reason, transition.phaseId]);
        },
        dispatchPhaseHook: (hookName, context) => polyadic.dispatch(hookName, context),
        checkCaseInputs:   async () => ({ missing: [] }),
        logger:            quietLogger(),
    });
    const finisher = createActivityFinisher({
        query:                       (sql, params) => pool.query(sql, params),
        invalidateStudentDescriptor: async () => {},
        dispatchPhaseHook:           (hookName, context) => polyadic.dispatch(hookName, context),
        notifyStudentsEnded:         (sessionId) => effects.push(["ended", Number(sessionId)]),
        readEnabledServiceIds:       async () => [],
        // The registry's activity-finished closes the session's room jobs.
        dispatchRegistryHook:        async (hookName, context) => {
            effects.push([hookName]);
            await roomJobs.closeRoomJobs({ sessionId: context.sessionId });
        },
        logger: quietLogger(),
    });

    // The registry over the real job tables, with one development service
    // that records what it is sent.
    const sent = [];
    const registry = new ExternalServicesRegistry({
        jobsService:             jobs,
        roomJobsService:         roomJobs,
        developmentAdapters:     true,
        importAdapter:           async () => ({ register: async () => {} }),
        isAiAdditionsConfigured: async () => false,
    });
    registry.initialized = true;
    registry.services.set("svc-late", { id: "svc-late", development: true, callbackAuth: null });
    registry.hookSubscribers.set("chat-message-received", [{
        serviceId: "svc-late",
        handler:   async (context) => {
            sent.push(context);
            return "sent";
        },
    }]);

    return {
        studentRouter,
        responseSubmissionEffects,
        restartHelper,
        restarter,
        restartRouter: createPhaseStartRouter({ phaseRestarter: restarter }),
        starter,
        finisher,
        storeResponse,
        registry,
        sent,
        polyadic,
        invalidation,
        prefix,
        async close() {
            for (const method of ["get", "set", "del"]) {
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

// A team phase with chat and one item, then an individual one.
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
                items:              [sdItem("Is it fair?")],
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

async function createActivity(teacher, students) {
    const snapshot = designSnapshot();
    const [{ id: sessionId }] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type, time_mode,
                              ai_services_enabled)
        VALUES ('Integration session', '', $1, now(), 1, 'T', 'none', false)
        RETURNING id;
    `, [teacher.uid]);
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
    return { sessionId: Number(sessionId), teacher };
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

function restartRoute(activity, phaseId) {
    return requestRouter(app.restartRouter, {
        method:  "POST",
        path:    `/activities/${activity.sessionId}/phases/${phaseId}/restart`,
        body:    {},
        session: activity.teacher,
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

async function currentInstanceIds(phaseId) {
    return (await query(`
        SELECT id FROM item_instances
        WHERE phase_id = $1 AND superseded_at IS NULL
        ORDER BY position, id;
    `, [phaseId])).map(row => Number(row.id));
}

async function openRooms(phaseId) {
    return (await query(`
        SELECT id FROM chat_rooms WHERE phase_id = $1 AND closed_at IS NULL ORDER BY id;
    `, [phaseId])).map(row => Number(row.id));
}

async function openRoomJobs(sessionId) {
    return query(`
        SELECT id, phase_id, status FROM external_service_jobs
        WHERE session_id = $1 AND kind = 'room' AND status IN ('pending', 'open');
    `, [sessionId]);
}

// Waits until `check` resolves truthy, or fails after about four seconds.
async function eventually(check, message) {
    for (let attempt = 0; attempt < 400; attempt += 1) {
        if (await check()) {
            return;
        }
        await delay(10);
    }
    assert.fail(message);
}

// Whether a statement whose text matches `pattern` waits for a lock.
async function waitingOnLock(pattern) {
    const [row] = await query(`
        SELECT count(*)::integer AS waiting
        FROM pg_stat_activity
        WHERE wait_event_type = 'Lock'
          AND query ~ $1;
    `, [pattern]);
    return row.waiting > 0;
}

// A promise and the function that settles it.
function gate() {
    let open;
    const opened = new Promise((resolve) => {
        open = resolve;
    });
    return { open, opened };
}

// Restarts `phaseId` in a transaction left open, with the session locked as
// the route does; `commit()` ends it.
async function openRestart(activity, phaseId) {
    const client = await pool.connect();
    await client.query("BEGIN");
    await client.query("SELECT id FROM sessions WHERE id = $1 FOR UPDATE;", [activity.sessionId]);
    const result = await app.restartHelper.restartPhaseInTransaction(client, {
        sessionId: activity.sessionId,
        phaseId,
        userId:    activity.teacher.uid,
    });
    assert.equal(result.status, "restarted");
    return {
        result,
        async commit() {
            try {
                await client.query("COMMIT");
            } finally {
                client.release();
            }
        },
    };
}

describe("restart races (#1430)", { skip: SKIP_REASON }, () => {
    let teacher;
    let students;

    before(async () => {
        app = await loadApplication();
        teacher = await createUser("P");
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
        cacheWrites.length = 0;
        beforeSet = async () => {};
        effects = [];
        app.polyadic.startedDelayMs = 0;
        app.invalidation.hold = null;
        app.sent.length = 0;
        mock.method(app.responseSubmissionEffects, "notifyTeacher", () => {});
        mock.method(app.responseSubmissionEffects, "dispatchHook", async () => {});
        mock.method(console, "info", () => {});
    });

    afterEach(() => {
        mock.restoreAll();
    });

    it("runs a phase start's events and hooks after those of a restart that committed first",
        async () => {
            const activity = await createActivity(teacher, students);
            const first = await startPhase(activity, 0);
            effects = [];

            // The restart commits, and its announcement is held while it drops
            // the cache.
            const holding = gate();
            const held = gate();
            app.invalidation.hold = async () => {
                holding.open();
                await held.opened;
            };
            const restarting = app.restarter.restartPhase({
                sessionId: activity.sessionId, phaseId: first.id, teacherId: teacher.uid,
            });
            await holding.opened;
            app.invalidation.hold = null;

            // The next phase starts and commits meanwhile.
            const starting = app.starter.startNextPhase({
                sessionId: activity.sessionId, teacherId: teacher.uid, expectedPhaseNumber: 1,
            });
            await eventually(async () => {
                const [session] = await query(`
                    SELECT st.number FROM sessions AS s
                    INNER JOIN stages AS st ON st.id = s.current_stage
                    WHERE s.id = $1;
                `, [activity.sessionId]);
                return Number(session?.number) === 2;
            }, "the start commits");
            await delay(50);
            assert.deepEqual(effects, [], "nothing of the start runs before the restart's");

            held.open();
            const [restarted, started] = await Promise.all([restarting, starting]);
            assert.equal(restarted.status, "restarted");
            assert.equal(started.status, "started");
            await Promise.all([restarted.hooks, started.hooks]);

            const second = started.phase;
            assert.deepEqual(effects.filter(([name]) => name === "notify"), [
                ["notify", "restart", first.id],
                ["notify", "teacher", second.id],
            ]);
            assert.deepEqual(
                effects.filter(([name]) => name.startsWith("phase-"))
                    .map(([name, context]) => [name, context.phaseId, context.reason ?? null]),
                [
                    ["phase-ended", first.id, "restart"],
                    ["phase-started", first.id, "restart"],
                    ["phase-ended", first.id, null],
                    ["phase-started", second.id, null],
                ]);
            // The restarted phase's room jobs, opened by the restart's
            // phase-started, are closed by the start's phase-ended.
            assert.deepEqual((await openRoomJobs(activity.sessionId))
                .filter(job => Number(job.phase_id) === first.id), []);
        });

    it("refuses with 409 ITEM_SUPERSEDED a response whose store waited for a restart's commit",
        async () => {
            const activity = await createActivity(teacher, students);
            const phase = await startPhase(activity, 0);
            const [oldInstance] = await currentInstanceIds(phase.id);

            const restart = await openRestart(activity, phase.id);
            const responding = submit(students[0], activity, oldInstance, 4);
            await eventually(() => waitingOnLock("FROM item_instances[\\s\\S]*FOR SHARE"),
                "the store waits for the restart's lock");
            await restart.commit();
            const response = await responding;

            assert.equal(response.status, 409, JSON.stringify(response.body));
            assert.deepEqual(response.body, {
                error: "The phase was restarted and this item was replaced. "
                    + "Reload it to answer again.",
                code:  "ITEM_SUPERSEDED",
            });
            assert.deepEqual(await query(
                "SELECT id FROM responses WHERE item_instance_id = $1;", [oldInstance]), []);
            assert.equal(app.responseSubmissionEffects.notifyTeacher.mock.callCount(), 0);
            assert.equal(app.responseSubmissionEffects.dispatchHook.mock.callCount(), 0);

            // The policy refuses it too once the restart is committed, and the
            // new instance takes the answer.
            const again = await submit(students[0], activity, oldInstance, 4);
            assert.equal(again.status, 409);
            assert.equal(again.body.code, "ITEM_SUPERSEDED");
            const [newInstance] = await currentInstanceIds(phase.id);
            assert.equal((await submit(students[0], activity, newInstance, 4)).status, 201);
        });

    it("stores a response that locked its item instance first, and the restart waits for it",
        async () => {
            const activity = await createActivity(teacher, students);
            const phase = await startPhase(activity, 0);
            const [oldInstance] = await currentInstanceIds(phase.id);

            // The store is held right after it locked the instance.
            const locked = gate();
            const release = gate();
            mock.method(app.responseSubmissionEffects, "store", submission =>
                app.storeResponse(submission, {
                    connect: async () => {
                        const client = await pool.connect();
                        return {
                            release: () => client.release(),
                            async query(sql, params) {
                                const result = await client.query(sql, params);
                                if (/FOR SHARE/u.test(sql)) {
                                    locked.open();
                                    await release.opened;
                                }
                                return result;
                            },
                        };
                    },
                }));

            const responding = submit(students[0], activity, oldInstance, 5);
            await locked.opened;
            const restarting = restartRoute(activity, phase.id);
            await eventually(() => waitingOnLock("UPDATE item_instances"),
                "the restart waits for the response's lock");
            release.open();
            const [response, restarted] = await Promise.all([responding, restarting]);

            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(response.body.response.itemInstanceId, oldInstance);
            assert.equal(restarted.status, 200, JSON.stringify(restarted.body));
            const [stored] = await query(
                "SELECT r.id, i.superseded_at FROM responses AS r "
                + "INNER JOIN item_instances AS i ON i.id = r.item_instance_id "
                + "WHERE r.item_instance_id = $1;", [oldInstance]);
            assert.ok(stored, "the response is stored on the instance of the old run");
            assert.notEqual(stored.superseded_at, null, "which the restart superseded after");
        });

    it("leaves no Polyadic room job open when the activity finishes right after a restart",
        async () => {
            const activity = await createActivity(teacher, students);
            const phase = await startPhase(activity, 0);
            assert.equal((await openRoomJobs(activity.sessionId)).length, 2, "one per group");
            effects = [];

            // The restart's phase-started calls Polyadic, which answers late;
            // the teacher finishes the activity meanwhile.
            app.polyadic.startedDelayMs = 150;
            const restarted = await app.restarter.restartPhase({
                sessionId: activity.sessionId, phaseId: phase.id, teacherId: teacher.uid,
            });
            assert.equal(restarted.status, "restarted");
            const finished = await app.finisher.finishActivity(activity.sessionId);
            await restarted.hooks;

            assert.equal(finished.status, "finished");
            assert.deepEqual(await openRoomJobs(activity.sessionId), []);
            // The finish's hooks ran after the restart's pair. The restart's
            // phase-started is either dispatched before them, or not at all
            // when the session is already finished by the time it runs.
            const names = effects.filter(([name]) => name !== "notify")
                .map(([name, context]) => `${name}${context?.reason ? `:${context.reason}` : ""}`);
            const finishing = ["phase-ended", "ended", "activity-finished"];
            assert.ok([
                ["phase-ended:restart", "phase-started:restart", ...finishing],
                ["phase-ended:restart", ...finishing],
            ].some(expected => JSON.stringify(expected) === JSON.stringify(names)),
            names.join(", "));
        });

    it("does not dispatch a restart's phase-started that comes after the finish", async () => {
        const activity = await createActivity(teacher, students);
        const phase = await startPhase(activity, 0);

        // The restart commits, and the finish's work reaches the queue first.
        const restart = await openRestart(activity, phase.id);
        await restart.commit();
        await app.finisher.finishActivity(activity.sessionId);
        effects = [];
        const { hooks } = await app.restarter.announceRestart(restart.result);
        await hooks;

        assert.deepEqual(effects.map(([name]) => name), ["notify", "phase-ended"]);
        assert.deepEqual(await openRoomJobs(activity.sessionId), []);
    });

    it("cancels and does not send a job created after a restart for a superseded item "
        + "instance or a closed room", async () => {
        const activity = await createActivity(teacher, students);
        const phase = await startPhase(activity, 0);
        const [oldInstance] = await currentInstanceIds(phase.id);
        const [oldRoom] = await openRooms(phase.id);

        const restarted = await app.restarter.restartPhase({
            sessionId: activity.sessionId, phaseId: phase.id, teacherId: teacher.uid,
        });
        await restarted.hooks;
        const [newInstance] = await currentInstanceIds(phase.id);
        const newRoom = (await openRooms(phase.id))[0];

        const dispatch = context => app.registry.dispatchHook("chat-message-received",
            { sessionId: activity.sessionId, phaseId: phase.id, ...context },
            { enabledServiceIds: ["svc-late"] });
        const jobOf = async id => (await query(
            "SELECT status, item_instance_id, chat_room_id FROM external_service_jobs "
            + "WHERE id = $1;", [id]))[0];

        const [superseded] = await dispatch({ itemInstanceId: oldInstance, chatRoomId: newRoom });
        const [closed] = await dispatch({ chatRoomId: oldRoom });
        assert.equal(superseded.value.discarded, "item-superseded");
        assert.equal(closed.value.discarded, "room-closed");
        for (const outcome of [superseded, closed]) {
            assert.equal((await jobOf(outcome.value.jobId)).status, "cancelled");
        }
        assert.deepEqual(app.sent, [], "nothing was sent");

        const [current] = await dispatch({ itemInstanceId: newInstance, chatRoomId: newRoom });
        assert.equal(current.value, "sent");
        assert.equal(app.sent.length, 1);
        const sentJob = await jobOf(app.sent[0].jobId);
        assert.equal(sentJob.status, "dispatched");
        assert.equal(Number(sentJob.item_instance_id), newInstance);
    });

    it("cancels a job created while the restart commits, once it has committed", async () => {
        const activity = await createActivity(teacher, students);
        const phase = await startPhase(activity, 0);
        const [oldInstance] = await currentInstanceIds(phase.id);

        const restart = await openRestart(activity, phase.id);
        const dispatching = app.registry.dispatchHook("chat-message-received",
            { sessionId: activity.sessionId, phaseId: phase.id, itemInstanceId: oldInstance },
            { enabledServiceIds: ["svc-late"] });
        await eventually(() => waitingOnLock("FROM item_instances[\\s\\S]*FOR SHARE"),
            "the dispatch waits for the restart's lock");
        await restart.commit();
        const [outcome] = await dispatching;

        assert.equal(outcome.value.discarded, "item-superseded");
        const [job] = await query("SELECT status FROM external_service_jobs WHERE id = $1;",
            [outcome.value.jobId]);
        assert.equal(job.status, "cancelled");
        assert.deepEqual(app.sent, []);
    });

    it("does not read, after a restart, a cache write that read the database before it",
        async () => {
            const activity = await createActivity(teacher, students);
            const phase = await startPhase(activity, 0);
            const [oldInstance] = await currentInstanceIds(phase.id);
            const student = students[0];
            const generationKey = `ethicappsession:${activity.sessionId}:content_generation`;

            // The student's request reads the generation and the database,
            // and its write of the tasks is held until after the restart.
            const reading = gate();
            const writing = gate();
            beforeSet = async (key) => {
                if (key.startsWith(`tasks:${activity.sessionId}:`)) {
                    beforeSet = async () => {};
                    reading.open();
                    await writing.opened;
                }
            };
            const stale = fullState(student, activity);
            await reading.opened;
            const oldGeneration = cache.get(generationKey);
            assert.ok(oldGeneration, "the request read the session's generation");

            const restarted = await restartRoute(activity, phase.id);
            assert.equal(restarted.status, 200, JSON.stringify(restarted.body));
            const newGeneration = cache.get(generationKey);
            assert.ok(newGeneration && newGeneration !== oldGeneration,
                "the restart replaced the generation");

            writing.open();
            const staleState = await stale;
            assert.deepEqual(staleState.body.state.phases[0].tasks.map(task => task.itemInstanceId),
                [oldInstance], "the request read the old run");
            const staleKey = `ethicapptasks:${activity.sessionId}:g:${oldGeneration}:phases:1:v3`;
            assert.ok(cache.has(staleKey), "its late write is in the cache, under the old one");

            const [newInstance] = await currentInstanceIds(phase.id);
            const state = await fullState(student, activity);
            assert.equal(state.status, 200);
            assert.deepEqual(state.body.state.phases[0].tasks.map(task => task.itemInstanceId),
                [newInstance], "read after the restart, without invalidate");
            const phaseState = await currentPhaseState(student, activity);
            assert.deepEqual(phaseState.body.phase.tasks.map(task => task.itemInstanceId),
                [newInstance]);

            // Every key is written with a TTL, the generation's included.
            assert.ok(cacheWrites.length > 0);
            for (const { key, options } of cacheWrites) {
                const ex = options.indexOf("EX");
                assert.ok(ex !== -1 && Number(options[ex + 1]) > 0, `${key} has a TTL`);
                assert.ok(key.startsWith("ethicapp"), key);
            }
            assert.ok(cacheWrites.some(({ key }) => key === generationKey));
        });
});
