// POST /activities/:id/response (#927, epic #923; item instances and response
// history, #1372, epic #1364): role A first, then the response policy, then
// the item type registry's validation, before anything is written. A refusal
// writes no response, notifies no teacher and dispatches no AI-service hook.
// The policy's own reasons are covered in
// helpers/__tests__/student-response-policy.node-test.mjs and the store's in
// helpers/__tests__/response-store.node-test.mjs; this runs the real policy,
// registry and store against a fake pg pool that answers by matching the SQL,
// so nothing here needs a database or Redis.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";
import express from "express";

import activitiesStudentRouter, { responseSubmissionEffects } from "../activities-student.js";
import redisClient from "../../../db/redis.js";
import { SESSION_ACCESS_SQL } from "../../../helpers/activity-owner-helper.js";
import {
    STUDENT_RESPONSE_ITEM_INSTANCE_SQL,
    STUDENT_RESPONSE_SESSION_SQL,
} from "../../../helpers/student-response-policy.js";
import {
    INSERT_RESPONSE_SQL,
    LATEST_RESPONSE_SQL,
    LOCK_CURRENT_ITEM_INSTANCE_SQL,
} from "../../../helpers/response-store.js";
import { installFakePgPool } from "../../__tests__/fake-pg-pool.mjs";

const TEACHER = Object.freeze({ uid: 5, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const GROUPLESS_STUDENT = Object.freeze({ uid: 14, role: "A" });
const OUTSIDER = Object.freeze({ uid: 11, role: "A" });
const FORGOTTEN_STUDENT = Object.freeze({ uid: 13, role: "A" });

const SESSION_ID = 10;
const OTHER_SESSION_ID = 20;
const UNKNOWN_SESSION_ID = 999;
const PREVIOUS_PHASE = 99;
const INDIVIDUAL_PHASE = 100;
const TEAM_PHASE = 101;
const ITEM = 1;
const TEAM_ITEM = 2;
const PREVIOUS_ITEM = 3;
const UNAVAILABLE_ITEM = 4;
const SUPERSEDED_ITEM = 6;
const RESPONSE_ID = 501;
const SCHEMA = "semantic-differential-response/v1";

const DEFINITION = Object.freeze({
    q_text:                                "Is it fair?",
    l_pole:                                "No",
    r_pole:                                "Yes",
    points:                                5,
    just_required:                         false,
    justification_minimum_length_required: true,
    min_just_length:                       3,
});

// Item instances by id: their phase, type and definition. The team phase has
// a group for STUDENT only; the store reads it inside the insert.
const ITEM_INSTANCES = new Map([
    [ITEM, { phase_id: INDIVIDUAL_PHASE }],
    [TEAM_ITEM, { phase_id: TEAM_PHASE, definition: { ...DEFINITION, just_required: true } }],
    [PREVIOUS_ITEM, { phase_id: PREVIOUS_PHASE }],
    [UNAVAILABLE_ITEM, { phase_id: INDIVIDUAL_PHASE, item_type: "rankable-list" }],
    [SUPERSEDED_ITEM, { phase_id: INDIVIDUAL_PHASE, superseded: true }],
]);

// --- Fake PostgreSQL -------------------------------------------------------

let sessions;
let latestResponse;
// Item instances a restart superseded after the policy read them: the
// store's lock finds no row for them (#1430).
let supersededAfterPolicy;
const anonymizedUserIds = new Set([FORGOTTEN_STUDENT.uid]);

function resetSessions(overrides = {}) {
    sessions = new Map([
        [SESSION_ID, {
            creator:       TEACHER.uid,
            participants:  [TEACHER.uid, STUDENT.uid, GROUPLESS_STUDENT.uid, FORGOTTEN_STUDENT.uid],
            status:        2,
            archived:      false,
            current_stage: INDIVIDUAL_PHASE,
            start_trigger: "teacher",
            seconds:       "60",
            previous:      PREVIOUS_PHASE,
            ...overrides,
        }],
        [OTHER_SESSION_ID, {
            creator:       6,
            participants:  [6, OUTSIDER.uid],
            status:        2,
            archived:      false,
            current_stage: 200,
        }],
    ]);
}

function plain(value) {
    return typeof value === "string" && value.startsWith("{\"name\"") ? JSON.parse(value).name : value;
}

function latestRow(overrides = {}) {
    return {
        id:               400,
        item_instance_id: ITEM,
        user_id:          STUDENT.uid,
        group_id:         null,
        response_schema:  SCHEMA,
        body:             { value: 1 },
        item_revision:    1,
        iteration:        2,
        submitted_at:     "2026-12-21T11:00:00.000Z",
        ...overrides,
    };
}

function rowsFor(sql, rawParams = []) {
    const params = rawParams.map(plain);
    const [first, second] = params.map(Number);

    if (sql === SESSION_ACCESS_SQL) {
        const session = sessions.get(first);
        if (!session) {
            return [];
        }
        const requester = anonymizedUserIds.has(second) ? null : second;
        return [{
            session_id:  first,
            owned:       session.creator === requester,
            participant: session.participants.includes(requester),
        }];
    }
    if (sql === STUDENT_RESPONSE_SESSION_SQL) {
        const session = sessions.get(first);
        if (!session) {
            return [];
        }
        return [{
            status:                            session.status,
            archived:                          session.archived,
            current_stage:                     session.current_stage,
            current_phase_start_trigger:       session.start_trigger ?? null,
            current_phase_seconds_since_start: session.seconds ?? null,
            previous_phase_id:                 session.previous ?? null,
        }];
    }
    if (sql === STUDENT_RESPONSE_ITEM_INSTANCE_SQL) {
        const found = ITEM_INSTANCES.get(first);
        return found && second === SESSION_ID
            ? [{
                id:         first,
                phase_id:   found.phase_id,
                item_key:   "0b6f0e1c-36a4-4f43-9a35-0d7e5b0b7a11",
                item_type:  found.item_type ?? "semantic-differential",
                definition: found.definition ?? DEFINITION,
                revision:   1,
                superseded: found.superseded === true,
            }]
            : [];
    }
    if (sql === LOCK_CURRENT_ITEM_INSTANCE_SQL) {
        const found = ITEM_INSTANCES.get(first);
        return found && found.superseded !== true && !supersededAfterPolicy.has(first)
            ? [{ id: first }]
            : [];
    }
    if (sql === LATEST_RESPONSE_SQL) {
        return latestResponse ? [latestResponse] : [];
    }
    if (sql === INSERT_RESPONSE_SQL) {
        const [itemInstanceId, userId, phaseId, responseSchema, body, itemRevision, iteration] = params;
        return [{
            id:               RESPONSE_ID,
            item_instance_id: itemInstanceId,
            user_id:          userId,
            group_id:         phaseId === TEAM_PHASE && userId === STUDENT.uid ? 77 : null,
            response_schema:  responseSchema,
            body:             JSON.parse(body),
            item_revision:    itemRevision,
            iteration,
            submitted_at:     "2026-12-21T12:00:00.000Z",
        }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => {
    db.restore();
    // The controller imports the Redis-backed state caches, whose client
    // starts connecting on import. No test here reaches Redis.
    redisClient.disconnect();
});

let notifyTeacher;
let dispatchHook;

beforeEach(() => {
    db.reset();
    resetSessions();
    latestResponse = null;
    supersededAfterPolicy = new Set();
    notifyTeacher = mock.method(responseSubmissionEffects, "notifyTeacher", () => {});
    dispatchHook = mock.method(responseSubmissionEffects, "dispatchHook", async () => {});
});

afterEach(() => {
    mock.restoreAll();
});

function responseWrites() {
    return db.queries.filter(({ sql }) => sql === INSERT_RESPONSE_SQL);
}

function writtenBodies() {
    return responseWrites().map(({ params }) => JSON.parse(params[4]));
}

// Like fake-pg-pool's requestRouter, with an Accept-Language header.
async function submit(session, {
    sessionId = SESSION_ID,
    body = { itemInstanceId: ITEM, body: { value: 3, justification: "Because it is." } },
    language = "en-US",
} = {}) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.session = session;
        next();
    });
    app.use(activitiesStudentRouter);
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    try {
        const response = await fetch(
            `http://127.0.0.1:${server.address().port}/activities/${sessionId}/response`, {
                method:  "POST",
                headers: { "Content-Type": "application/json", "Accept-Language": language },
                body:    JSON.stringify(body),
            });
        return { status: response.status, body: await response.json() };
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
}

function assertNothingSetOff() {
    assert.deepEqual(responseWrites(), []);
    assert.equal(notifyTeacher.mock.callCount(), 0);
    assert.equal(dispatchHook.mock.callCount(), 0);
}

// --- Accepted responses ----------------------------------------------------

describe("POST /activities/:id/response: enrolled students", () => {
    it("stores iteration 1, notifies the teacher and dispatches the hook", async () => {
        const { status, body } = await submit(STUDENT);

        assert.equal(status, 201);
        assert.equal(body.status, "ok");
        assert.equal(body.created, true);
        assert.deepEqual(body.response, {
            id:             RESPONSE_ID,
            itemInstanceId: ITEM,
            iteration:      1,
            itemRevision:   1,
            responseSchema: SCHEMA,
            body:           { value: 3, justification: "Because it is." },
            submittedAt:    "2026-12-21T12:00:00.000Z",
        });

        const [write] = responseWrites();
        assert.deepEqual(write.params, [ITEM, STUDENT.uid, INDIVIDUAL_PHASE, SCHEMA,
            JSON.stringify({ value: 3, justification: "Because it is." }), 1, 1]);
        const transaction = db.queries
            .filter(({ sql }) => /^(BEGIN|COMMIT|ROLLBACK)$/u.test(sql))
            .map(({ sql }) => sql);
        assert.deepEqual(transaction, ["BEGIN", "COMMIT"]);

        // The teacher's notification carries the response as the teacher's
        // APIs give it, with its phase (#1374), and no v1 field (#1380).
        assert.deepEqual(notifyTeacher.mock.calls[0].arguments, [SESSION_ID, INDIVIDUAL_PHASE, {
            itemInstanceId: ITEM,
            itemKey:        "0b6f0e1c-36a4-4f43-9a35-0d7e5b0b7a11",
            userId:         STUDENT.uid,
            groupId:        null,
            body:           { value: 3, justification: "Because it is." },
            iteration:      1,
            submittedAt:    "2026-12-21T12:00:00.000Z",
            phaseId:        INDIVIDUAL_PHASE,
        }]);
        // The hook's v2 context is built from the stored row and its item
        // instance (helpers/hook-dispatch-contexts.js, #1376).
        assert.equal(dispatchHook.mock.callCount(), 1);
        const [{ phaseId, itemInstance, response }] = dispatchHook.mock.calls[0].arguments;
        assert.equal(phaseId, INDIVIDUAL_PHASE);
        assert.equal(itemInstance.id, ITEM);
        assert.equal(itemInstance.itemType, "semantic-differential");
        assert.deepEqual(
            [response.id, response.itemInstanceId, response.userId, response.iteration,
                response.responseSchema],
            [RESPONSE_ID, ITEM, STUDENT.uid, 1, SCHEMA]
        );
        assert.deepEqual(response.body, { value: 3, justification: "Because it is." });
    });

    it("stores the normalized body: the justification trimmed, or left out when blank",
        async () => {
            for (const justification of ["  a b c  ", "   "]) {
                await submit(STUDENT, {
                    body: { itemInstanceId: ITEM, body: { value: 2, justification } },
                });
            }

            assert.deepEqual(writtenBodies(), [{ value: 2, justification: "a b c" }, { value: 2 }]);
            assert.deepEqual(notifyTeacher.mock.calls[1].arguments[2].body, { value: 2 });
        });

    it("appends the next iteration after the latest one", async () => {
        latestResponse = latestRow();

        const { status, body } = await submit(STUDENT);

        assert.equal(status, 201);
        assert.equal(body.response.iteration, 3);
        assert.equal(responseWrites()[0].params[6], 3);
    });

    it("answers an identical resubmission with the latest row, setting nothing off",
        async () => {
            latestResponse = latestRow({ body: { justification: "Because it is.", value: 3 } });

            const { status, body } = await submit(STUDENT, {
                body: { itemInstanceId: ITEM, body: { value: 3, justification: " Because it is. " } },
            });

            assert.equal(status, 200);
            assert.equal(body.created, false);
            assert.equal(body.response.id, 400);
            assert.equal(body.response.iteration, 2);
            assertNothingSetOff();
        });

    it("stores a new iteration for the same body answered at an older revision", async () => {
        latestResponse = latestRow({
            body:          { justification: "Because it is.", value: 3 },
            item_revision: 0,
        });

        const { status, body } = await submit(STUDENT);

        assert.equal(status, 201);
        assert.equal(body.response.iteration, 3);
    });

    for (const student of [STUDENT, GROUPLESS_STUDENT]) {
        const who = student === STUDENT ? "with a group" : "without a group (#930)";
        it(`accepts a team phase response from a student ${who}`, async () => {
            resetSessions({ current_stage: TEAM_PHASE });

            const { status } = await submit(student, {
                body: { itemInstanceId: TEAM_ITEM, body: { value: 2, justification: "We agree here" } },
            });

            assert.equal(status, 201);
            assert.equal(responseWrites().length, 1);
            const [notifiedSession, notifiedPhase] = notifyTeacher.mock.calls[0].arguments;
            assert.deepEqual([notifiedSession, notifiedPhase], [SESSION_ID, TEAM_PHASE]);
            assert.equal(dispatchHook.mock.callCount(), 1);
            // The policy does not consult groups; the insert finds the group.
            const reads = db.queries.filter(({ sql }) => sql !== INSERT_RESPONSE_SQL);
            assert.ok(reads.every(({ sql }) => !/\bteam(s|users)\b/u.test(sql ?? "")),
                "groups are not consulted before the write");
        });
    }
});

// --- The former v1 body (#1380 removed it) -----------------------------------

describe("POST /activities/:id/response: the former v1 body", () => {
    it("is refused before any query, as a request without an item instance", async () => {
        for (const body of [
            { phaseId: INDIVIDUAL_PHASE, questionId: ITEM, value: 4, justification: "One two three" },
            { value: 3 },
        ]) {
            db.reset();
            const { status, body: answer } = await submit(STUDENT, { body });

            assert.equal(status, 400);
            assert.deepEqual(answer, { error: "Missing or invalid itemInstanceId.", code: "INVALID_REQUEST" });
            assert.equal(db.queries.length, 0);
        }
        assertNothingSetOff();
    });
});

// --- Validation and its messages -------------------------------------------

describe("POST /activities/:id/response: invalid responses", () => {
    const VALUE_EN = "The value must be an integer between 1 and 5.";
    const VALUE_ES = "El valor debe ser un número entero entre 1 y 5.";
    const FORMAT_EN = "The response does not have the expected format.";
    const FORMAT_ES = "La respuesta no tiene el formato esperado.";
    const cases = [
        ["a value of 0", { value: 0 }, VALUE_EN, VALUE_ES],
        ["a value above the scale", { value: 6 }, VALUE_EN, VALUE_ES],
        ["no value", { justification: "One two three" }, VALUE_EN, VALUE_ES],
        ["a short justification", { value: 2, justification: "Too short" },
            "The justification must contain at least 3 words.",
            "La justificación debe tener al menos 3 palabras."],
        ["an unknown property", { value: 2, extra: true }, FORMAT_EN, FORMAT_ES],
        ["a body that is not an object", "3", FORMAT_EN, FORMAT_ES],
    ];
    for (const [what, responseBody, english, spanish] of cases) {
        it(`refuses ${what} with one message per locale, and no schema report`, async () => {
            const request = { itemInstanceId: ITEM, body: responseBody };
            const inEnglish = await submit(STUDENT, { body: request, language: "fr-FR" });
            const inSpanish = await submit(STUDENT, { body: request, language: "es-AR,es;q=0.9" });

            assert.equal(inEnglish.status, 400);
            assert.deepEqual(inEnglish.body, { error: english, code: "INVALID_RESPONSE" });
            assert.deepEqual(inSpanish.body, { error: spanish, code: "INVALID_RESPONSE" });
            assertNothingSetOff();
        });
    }

    it("refuses a missing justification where the item requires one", async () => {
        resetSessions({ current_stage: TEAM_PHASE });

        const { status, body } = await submit(STUDENT, {
            body:     { itemInstanceId: TEAM_ITEM, body: { value: 2 } },
            language: "es-CL",
        });

        assert.equal(status, 400);
        assert.deepEqual(body, {
            error: "Este ítem requiere una justificación.",
            code:  "INVALID_RESPONSE",
        });
        assertNothingSetOff();
    });

    it("refuses an item instance whose type takes no responses, and logs codes only", async () => {
        const warn = mock.method(console, "warn", () => {});

        const { status, body } = await submit(STUDENT, {
            body: { itemInstanceId: UNAVAILABLE_ITEM, body: { value: 2 } },
        });

        assert.equal(status, 400);
        assert.deepEqual(body, {
            error: "This item does not accept responses.",
            code:  "ITEM_NOT_ANSWERABLE",
        });
        assert.equal(warn.mock.callCount(), 1);
        assertNothingSetOff();
    });

    it("refuses a request without itemInstanceId before any query", async () => {
        const { status, body } = await submit(STUDENT, {
            body:     { body: { value: 2 } },
            language: "es",
        });

        assert.equal(status, 400);
        assert.deepEqual(body, {
            error: "Falta itemInstanceId o no es válido.",
            code:  "INVALID_REQUEST",
        });
        assert.equal(db.queries.length, 0);
    });
});

// --- The previous phase after an automatic advance (#1114) -----------------

describe("POST /activities/:id/response: grace window after an automatic advance", () => {
    const afterDeadlineAdvance = (overrides = {}) =>
        resetSessions({ start_trigger: "deadline", seconds: "3.5", ...overrides });

    it("stores the answer against the previous phase, notifies the teacher with it, "
        + "and dispatches no hook", async () => {
        afterDeadlineAdvance();

        const { status } = await submit(STUDENT, {
            body: { phaseId: PREVIOUS_PHASE, itemInstanceId: PREVIOUS_ITEM, body: { value: 4 } },
        });

        assert.equal(status, 201);
        const [write] = responseWrites();
        assert.deepEqual(write.params.slice(0, 3), [PREVIOUS_ITEM, STUDENT.uid, PREVIOUS_PHASE]);
        const [notifiedSession, notifiedPhase, notified] = notifyTeacher.mock.calls[0].arguments;
        assert.deepEqual([notifiedSession, notifiedPhase], [SESSION_ID, PREVIOUS_PHASE]);
        assert.equal(notified.itemInstanceId, PREVIOUS_ITEM);
        assert.equal(dispatchHook.mock.callCount(), 0);
    });

    it("takes the previous phase from the item instance in the new body", async () => {
        afterDeadlineAdvance();

        const { status } = await submit(STUDENT, {
            body: { itemInstanceId: PREVIOUS_ITEM, body: { value: 4 } },
        });

        assert.equal(status, 201);
        assert.equal(notifyTeacher.mock.calls[0].arguments[1], PREVIOUS_PHASE);
        assert.equal(dispatchHook.mock.callCount(), 0);
    });

    it("still dispatches the hook for an answer to the current phase in the window", async () => {
        afterDeadlineAdvance();

        const { status } = await submit(STUDENT);

        assert.equal(status, 201);
        assert.equal(dispatchHook.mock.callCount(), 1);
        assert.equal(dispatchHook.mock.calls[0].arguments[0].phaseId, INDIVIDUAL_PHASE);
    });

    const refused = [
        ["after the window", { start_trigger: "deadline", seconds: "15" }],
        ["after a teacher's advance", { start_trigger: "teacher", seconds: "1" }],
    ];
    for (const [when, overrides] of refused) {
        it(`refuses the previous phase ${when} with 409 PHASE_CHANGED`, async () => {
            resetSessions(overrides);

            const { status, body } = await submit(STUDENT, {
                body: { phaseId: PREVIOUS_PHASE, itemInstanceId: PREVIOUS_ITEM, body: { value: 4 } },
            });

            assert.equal(status, 409);
            assert.equal(body.code, "PHASE_CHANGED");
            assertNothingSetOff();
        });
    }
});

// --- Refusals --------------------------------------------------------------

describe("POST /activities/:id/response: refusals", () => {
    it("refuses a teacher with 403 before any query", async () => {
        const { status } = await submit(TEACHER);

        assert.equal(status, 403);
        assert.equal(db.queries.length, 0);
        assertNothingSetOff();
    });

    const SESSION_NOT_FOUND = { error: "Session not found.", code: "SESSION_NOT_FOUND" };

    it("answers a student of another session as an unknown session", async () => {
        const warn = mock.method(console, "warn", () => {});

        const { status, body } = await submit(OUTSIDER);

        assert.equal(status, 404);
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assert.equal(warn.mock.callCount(), 1);
        assert.ok(db.queries.every(({ sql }) => sql === SESSION_ACCESS_SQL),
            "nothing about the session is read");
        assertNothingSetOff();
    });

    it("answers an anonymized student as an unknown session", async () => {
        mock.method(console, "warn", () => {});

        const { status, body } = await submit(FORGOTTEN_STUDENT);

        assert.equal(status, 404);
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assertNothingSetOff();
    });

    it("answers an unknown session with the same body", async () => {
        mock.method(console, "warn", () => {});

        const { status, body } = await submit(STUDENT, { sessionId: UNKNOWN_SESSION_ID });

        assert.equal(status, 404);
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assertNothingSetOff();
    });

    const conflicts = [
        ["a finished activity", { status: 3, current_stage: null }, "ACTIVITY_FINISHED"],
        ["an archived activity", { archived: true }, "ACTIVITY_FINISHED"],
        ["an activity with no active phase", { status: 1, current_stage: null }, "NO_ACTIVE_PHASE"],
        ["a phase that changed since the student loaded it", { current_stage: TEAM_PHASE },
            "PHASE_CHANGED"],
    ];
    for (const [what, overrides, code] of conflicts) {
        it(`refuses ${what} with 409 ${code}`, async () => {
            resetSessions(overrides);

            const { status, body } = await submit(STUDENT);

            assert.equal(status, 409);
            assert.equal(body.code, code);
            assert.equal(typeof body.error, "string");
            assertNothingSetOff();
        });
    }

    it("refuses an item instance outside the current phase with 400 QUESTION_NOT_IN_PHASE",
        async () => {
            const { status, body } = await submit(STUDENT, {
                body: { phaseId: INDIVIDUAL_PHASE, itemInstanceId: TEAM_ITEM, body: { value: 3 } },
            });

            assert.equal(status, 400);
            assert.deepEqual(body, {
                error: "Item not found in the current phase.",
                code:  "QUESTION_NOT_IN_PHASE",
            });
            assertNothingSetOff();
        });

    // Wave 4 contract 19 (#1430).
    const ITEM_SUPERSEDED_BODY = {
        error: "The phase was restarted and this item was replaced. Reload it to answer again.",
        code:  "ITEM_SUPERSEDED",
    };

    it("refuses an item instance a restart superseded with 409 ITEM_SUPERSEDED", async () => {
        for (const phaseId of [INDIVIDUAL_PHASE, undefined]) {
            const { status, body } = await submit(STUDENT, {
                body: { phaseId, itemInstanceId: SUPERSEDED_ITEM, body: { value: 3 } },
            });

            assert.equal(status, 409);
            assert.deepEqual(body, ITEM_SUPERSEDED_BODY);
        }
        assertNothingSetOff();
    });

    it("answers 409 ITEM_SUPERSEDED when the store's lock finds the instance superseded",
        async () => {
            supersededAfterPolicy.add(ITEM);

            const { status, body } = await submit(STUDENT);

            assert.equal(status, 409);
            assert.deepEqual(body, ITEM_SUPERSEDED_BODY);
            assertNothingSetOff();
            const statements = db.queries.map(({ sql }) => sql);
            assert.ok(statements.includes(LOCK_CURRENT_ITEM_INSTANCE_SQL));
            assert.ok(!statements.includes(LATEST_RESPONSE_SQL), "nothing read after the lock");
            assert.equal(statements.at(-1), "ROLLBACK");
        });

    it("answers 500 without details when the store fails", async () => {
        const error = mock.method(console, "error", () => {});
        mock.method(responseSubmissionEffects, "store", async () => {
            throw new Error("connection refused");
        });

        const { status, body } = await submit(STUDENT);

        assert.equal(status, 500);
        assert.deepEqual(body, { error: "Internal server error." });
        // Count only the route's own log: other modules may log errors of
        // their own in some environments (the image's test stage logged one).
        const submissionErrors = error.mock.calls
            .filter(call => String(call.arguments[0]).startsWith("Error submitting student response"));
        assert.equal(submissionErrors.length, 1);
        assert.equal(notifyTeacher.mock.callCount(), 0);
    });
});
