// The student state endpoints answer only to a student enrolled in the
// session, and `invalidate=true` flushes that session's caches only for them
// (#926). Anyone else is refused before any cache read or flush: a wrong role
// with 403, everything else with the 404 of an unknown session (#923).
// PostgreSQL is replaced by a fake pg pool that answers by matching the SQL,
// and the Redis cache client's get, set and del by an in-memory map, so
// nothing here needs a database or Redis.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import activitiesStudentRouter from "../activities/activities-student.js";
import redisClient from "../../db/redis.js";
import { SESSION_ACCESS_SQL } from "../../helpers/activity-owner-helper.js";
import { STUDENT_ACTIVITY_DESCRIPTOR_SQL } from "../../helpers/student-activity-descriptor.js";
import {
    PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL,
    SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL,
} from "../../helpers/activity-design.js";
import { PARTICIPANT_OPEN_ROOM_SQL } from "../../helpers/chat-rooms.js";
import { participantChatRoomId } from "../../helpers/student-activity-state-helper.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const SUPER_ADMIN = Object.freeze({ uid: 3, role: "S" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const PEER = Object.freeze({ uid: 12, role: "A" });
const OUTSIDER = Object.freeze({ uid: 11, role: "A" });
const FORGOTTEN_STUDENT = Object.freeze({ uid: 13, role: "A" });

const SESSION_ID = 10;
const OTHER_SESSION_ID = 20;
const PHASE_ID = 100;
const DESIGN_ID = 1;
const UNKNOWN_ID = 999;

const SESSION_NOT_FOUND = Object.freeze({ error: "Session not found." });

// --- Fake PostgreSQL -------------------------------------------------------

// A session's teacher is enrolled in it too (POST /sessions).
const sessions = new Map([
    [SESSION_ID, {
        creator:      OWNER.uid,
        participants: [OWNER.uid, STUDENT.uid, PEER.uid, FORGOTTEN_STUDENT.uid],
    }],
    [OTHER_SESSION_ID, {
        creator:      99,
        participants: [99, OUTSIDER.uid],
    }],
]);
const anonymizedUserIds = new Set([FORGOTTEN_STUDENT.uid]);

// Whether the phase has chat; a test turns it on and beforeEach off again.
let phaseChat = false;
// The open room of STUDENT's group in PHASE_ID (#1377); PEER has no group.
const STUDENT_ROOM_ID = 700;

function sdDesign() {
    return {
        type:   "semantic_differential",
        phases: [{ question: "Rate the case.", chat: phaseChat, anonymous: false }],
    };
}

function sessionAccessRow(sessionId, requesterId) {
    const session = sessions.get(sessionId);
    if (!session) {
        return [];
    }
    const requester = anonymizedUserIds.has(requesterId) ? null : requesterId;
    return [{
        session_id:  sessionId,
        owned:       session.creator === requester,
        participant: session.participants.includes(requester),
    }];
}

// What the endpoints read once the check lets them through, for the one phase
// of SESSION_ID. Anything else (tasks, responses, groups, the AI service
// policy) is answered with no rows.
function rowsFor(sql, params = []) {
    const [first, second] = params.map(Number);

    if (sql === SESSION_ACCESS_SQL) {
        return sessionAccessRow(first, second);
    }
    if (sql === STUDENT_ACTIVITY_DESCRIPTOR_SQL) {
        return sessions.has(first)
            ? [{
                description:        "Activity",
                design:             sdDesign(),
                currentphasenumber: 1,
                currentphaseid:     PHASE_ID,
            }]
            : [];
    }
    // The design the activity runs (helpers/activity-design.js, #1368).
    if (sql === SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL) {
        return [{ design: sdDesign() }];
    }
    if (sql === PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL) {
        return [{ session_id: SESSION_ID, phase_number: 1, design: sdDesign() }];
    }
    if (/FROM\s+stages st\s+WHERE\s+st\.sesid = \$1/u.test(sql)) {
        return [{
            id:           PHASE_ID,
            number:       1,
            mode:         "individual",
            anon:         false,
            chat:         phaseChat,
            instructions: "Rate the case.",
        }];
    }
    if (sql === PARTICIPANT_OPEN_ROOM_SQL) {
        return first === PHASE_ID && second === STUDENT.uid
            ? [{
                id:         STUDENT_ROOM_ID,
                session_id: SESSION_ID,
                phase_id:   PHASE_ID,
                group_id:   50,
                opened_at:  new Date(0),
                closed_at:  null,
            }]
            : [];
    }
    if (/SELECT sesid, number\s+FROM stages/u.test(sql)) {
        return [{ sesid: SESSION_ID, number: 1 }];
    }
    if (/SELECT sesid\s+FROM stages/u.test(sql)) {
        return [{ sesid: SESSION_ID }];
    }
    if (/SELECT number\s+FROM stages/u.test(sql)) {
        return [{ number: 1 }];
    }
    if (/SELECT design\s+FROM designs\s+WHERE id = \$1/u.test(sql)
        || /AS public\s+FROM designs/u.test(sql)) {
        return [{ id: DESIGN_ID, design: sdDesign() }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

// --- Fake Redis cache ------------------------------------------------------

// The cache helpers call get, set and del on the shared client. Own properties
// shadow the client's methods, so it never needs a server.
const cache = new Map();
const cacheCalls = [];

redisClient.get = async (key) => {
    cacheCalls.push({ op: "get", key });
    return cache.get(key) ?? null;
};
redisClient.set = async (key, value) => {
    cacheCalls.push({ op: "set", key });
    cache.set(key, value);
    return "OK";
};
redisClient.del = async (key) => {
    cacheCalls.push({ op: "del", key });
    return cache.delete(key) ? 1 : 0;
};

after(() => {
    db.restore();
    delete redisClient.get;
    delete redisClient.set;
    delete redisClient.del;
    // The client starts connecting on import; no test here reaches Redis.
    redisClient.disconnect();
});

beforeEach(() => {
    phaseChat = false;
    db.reset();
    cache.clear();
    cacheCalls.length = 0;
});

function flushedKeys() {
    return cacheCalls.filter(({ op }) => op === "del").map(({ key }) => key).sort();
}

// --- Requests --------------------------------------------------------------

function currentPhaseState(session, { sessionId = SESSION_ID, invalidate = false } = {}) {
    const query = invalidate ? "?invalidate=true" : "";
    return requestRouter(activitiesStudentRouter, {
        path: `/activities/${sessionId}/current_phase_state${query}`,
        session,
    });
}

function fullState(session, {
    sessionId = SESSION_ID,
    userId = session.uid,
    invalidate = false,
} = {}) {
    const query = invalidate ? "?invalidate=true" : "";
    return requestRouter(activitiesStudentRouter, {
        path: `/activities/${sessionId}/users/${userId}/full_state${query}`,
        session,
    });
}

// --- Shared expectations ---------------------------------------------------

/**
 * The refusals both endpoints share. `send(session, options)` sends the
 * request; `options` takes `sessionId` and `invalidate`. Every refusal comes
 * before any cache read or flush, even with `invalidate=true`.
 */
function refusalCases(send) {
    const wrongRoles = [["the session's teacher", OWNER], ["a super-admin", SUPER_ADMIN]];
    for (const [label, session] of wrongRoles) {
        it(`refuses ${label} with 403 without querying or touching the cache`, async () => {
            const { status } = await send(session, { invalidate: true });

            assert.equal(status, 403);
            assert.equal(db.queries.length, 0);
            assert.deepEqual(cacheCalls, []);
        });
    }

    it("answers a student enrolled elsewhere as an unknown session, flushing nothing", async () => {
        const { status, body } = await send(OUTSIDER, { invalidate: true });

        assert.equal(status, 404);
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assert.deepEqual(db.queries.map(({ sql }) => sql), [SESSION_ACCESS_SQL]);
        assert.deepEqual(cacheCalls, []);
    });

    it("answers an anonymized student as an unknown session, flushing nothing", async () => {
        const { status, body } = await send(FORGOTTEN_STUDENT, { invalidate: true });

        assert.equal(status, 404);
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assert.deepEqual(db.queries.map(({ sql }) => sql), [SESSION_ACCESS_SQL]);
        assert.deepEqual(cacheCalls, []);
    });

    it("answers an unknown session with the same 404, flushing nothing", async () => {
        const unknown = await send(STUDENT, { sessionId: UNKNOWN_ID, invalidate: true });
        const notEnrolled = await send(OUTSIDER, { invalidate: true });

        assert.equal(unknown.status, 404);
        assert.deepEqual(unknown, notEnrolled);
        assert.deepEqual(cacheCalls, []);
    });
}

// --- GET /activities/:session_id/current_phase_state -----------------------

describe("GET /activities/:session_id/current_phase_state", () => {
    refusalCases((session, options) => currentPhaseState(session, options));

    it("returns the current phase to an enrolled student, checked first", async () => {
        const { status, body } = await currentPhaseState(STUDENT);

        assert.equal(status, 200);
        assert.equal(body.phase.id, PHASE_ID);
        assert.equal(body.phase.number, 1);
        // Chat messages are read through the group chat route (#1122).
        assert.ok(!Object.hasOwn(body.phase, "groupMessages"));
        assert.equal(db.queries[0].sql, SESSION_ACCESS_SQL);
        assert.deepEqual(flushedKeys(), []);
    });

    it("names no chat room for a phase without chat, without looking one up", async () => {
        const { body } = await currentPhaseState(STUDENT);

        assert.equal(body.phase.chatRoomId, null);
        assert.ok(!db.queries.some(({ sql }) => sql === PARTICIPANT_OPEN_ROOM_SQL));
    });

    it("names the open chat room of the student's group in a phase with chat (#1377)", async () => {
        phaseChat = true;
        const { status, body } = await currentPhaseState(STUDENT);

        assert.equal(status, 200);
        assert.equal(body.phase.chatRoomId, STUDENT_ROOM_ID);
        const lookup = db.queries.find(({ sql }) => sql === PARTICIPANT_OPEN_ROOM_SQL);
        assert.deepEqual(lookup.params.map(Number), [PHASE_ID, STUDENT.uid]);
    });

    it("names no chat room for a student without a group in the phase", async () => {
        phaseChat = true;
        const { body } = await currentPhaseState(PEER);

        assert.equal(body.phase.chatRoomId, null);
    });

    it("lets an enrolled student flush the session's descriptor", async () => {
        const { status, body } = await currentPhaseState(STUDENT, { invalidate: true });

        assert.equal(status, 200);
        assert.equal(body.phase.id, PHASE_ID);
        assert.equal(db.queries[0].sql, SESSION_ACCESS_SQL);
        assert.deepEqual(flushedKeys(), [`descriptor:${SESSION_ID}:v2`]);
    });
});

// --- GET /activities/:id/users/:user_id/full_state -------------------------

describe("GET /activities/:id/users/:user_id/full_state", () => {
    refusalCases((session, options) => fullState(session, options));

    it("answers another user's state as an unknown session, without a query", async () => {
        const { status, body } = await fullState(STUDENT, { userId: PEER.uid, invalidate: true });

        assert.equal(status, 404);
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assert.equal(db.queries.length, 0);
        assert.deepEqual(cacheCalls, []);
    });

    it("returns the full state to an enrolled student, checked first", async () => {
        const { status, body } = await fullState(STUDENT);

        assert.equal(status, 200);
        assert.equal(body.state.descriptor.currentPhaseId, PHASE_ID);
        assert.deepEqual(body.state.phases.map(({ id }) => id), [PHASE_ID]);
        // Chat messages are read through the group chat route (#1122).
        assert.ok(!Object.hasOwn(body.state.phases[0], "groupMessages"));
        assert.equal(db.queries[0].sql, SESSION_ACCESS_SQL);
        assert.deepEqual(flushedKeys(), []);
    });

    it("names no chat room for a phase without chat (#1377)", async () => {
        const { body } = await fullState(STUDENT);

        assert.equal(body.state.phases[0].chatRoomId, null);
        assert.ok(!db.queries.some(({ sql }) => sql === PARTICIPANT_OPEN_ROOM_SQL));
    });

    it("names the open chat room of the student's group in each phase with chat", async () => {
        phaseChat = true;
        const own = await fullState(STUDENT);
        const peer = await fullState(PEER);

        assert.equal(own.body.state.phases[0].chatRoomId, STUDENT_ROOM_ID);
        assert.equal(peer.body.state.phases[0].chatRoomId, null);
        const lookups = db.queries.filter(({ sql }) => sql === PARTICIPANT_OPEN_ROOM_SQL);
        assert.deepEqual(lookups.map(({ params }) => params.map(Number)),
            [[PHASE_ID, STUDENT.uid], [PHASE_ID, PEER.uid]]);
    });

    it("lets an enrolled student flush the session's keys and their own", async () => {
        const { status } = await fullState(STUDENT, { invalidate: true });

        assert.equal(status, 200);
        assert.equal(db.queries[0].sql, SESSION_ACCESS_SQL);
        // The parts that hold items or responses are keyed by the session's
        // content generation (#1430), which the first read stored.
        const generation = cache.get(`session:${SESSION_ID}:content_generation`);
        assert.ok(generation, "the session's content generation is stored");
        assert.deepEqual(flushedKeys(), [
            `descriptor:${SESSION_ID}:v2`,
            `responses:${SESSION_ID}:g:${generation}:${STUDENT.uid}:1:v3`,
            `session:${SESSION_ID}:phases:v2`,
            `session:${SESSION_ID}:user:${STUDENT.uid}:groups:1`,
            `session:${SESSION_ID}:user:${STUDENT.uid}:peer_responses:g:${generation}:v3`,
            `tasks:${SESSION_ID}:g:${generation}:phases:1:v3`,
        ]);
    });
});

// --- participantChatRoomId (#1377) -----------------------------------------

describe("participantChatRoomId", () => {
    it("is the id of the participant's open room in a phase with chat", async () => {
        const calls = [];
        const getRoom = async (phaseId, userId) => {
            calls.push([phaseId, userId]);
            return { id: 31, closed: false };
        };

        const id = await participantChatRoomId({ id: 4, features: { chat: true } }, 9, { getRoom });

        assert.equal(id, 31);
        assert.deepEqual(calls, [[4, 9]]);
    });

    it("is null without an open room, and for a phase without chat, unread", async () => {
        let reads = 0;
        const getRoom = async () => {
            reads += 1;
            return null;
        };

        assert.equal(await participantChatRoomId({ id: 4, features: { chat: true } }, 9, { getRoom }), null);
        assert.equal(await participantChatRoomId({ id: 4, features: { chat: false } }, 9, { getRoom }), null);
        assert.equal(await participantChatRoomId({ id: 4 }, 9, { getRoom }), null);
        assert.equal(reads, 1);
    });
});
