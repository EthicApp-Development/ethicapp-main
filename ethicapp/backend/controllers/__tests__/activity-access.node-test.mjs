// The remaining endpoints of an activity, its phases and groups answer only to
// the activity's owner, or to a student of the session where the student app
// calls them (#910). So do the activity descriptor and the list of a
// session's users (#925). PostgreSQL is replaced by a fake pg pool that
// answers by matching the SQL, so nothing here needs a database or Redis.
// Finishing an activity is covered in
// activities/__tests__/activity-finish-route.node-test.mjs.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import activitiesCommonRouter from "../activities/activities-common.js";
import activitiesTeacherRouter from "../activities/activities-teacher.js";
import phasesRouter from "../phases.js";
import groupsRouter from "../groups.js";
import groupMessagesRouter from "../group-messages.js";
import redisClient from "../../db/redis.js";
import {
    DESIGN_LAUNCH_SQL,
    PHASE_ACCESS_SQL,
    PHASE_OWNERSHIP_SQL,
    SESSION_ACCESS_SQL,
    SESSION_OWNERSHIP_SQL,
} from "../../helpers/activity-owner-helper.js";
import { PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL } from "../../helpers/activity-design.js";
import { LATEST_ROOM_SQL } from "../../helpers/chat-rooms.js";
import { SESSION_CHAT_ROOMS_SQL } from "../../helpers/teacher-activity-items.js";
import {
    PHASE_ITEM_INSTANCES_SQL,
    SESSION_ITEM_INSTANCES_SQL,
} from "../../helpers/student-item-state.js";
import {
    GROUP_TEACHER_RESPONSES_SQL,
    SESSION_TEACHER_RESPONSES_SQL,
} from "../../helpers/teacher-activity-responses.js";
import { PHASE_LATEST_RESPONSE_BODIES_SQL } from "../../helpers/phase-statistics.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";
import { rankingDesignV2 } from "./design-v2-documents.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const OTHER_TEACHER = Object.freeze({ uid: 6, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const PEER = Object.freeze({ uid: 12, role: "A" });
const OUTSIDER = Object.freeze({ uid: 11, role: "A" });
const FORGOTTEN_STUDENT = Object.freeze({ uid: 13, role: "A" });

const SESSION_ID = 10;
const OTHER_SESSION_ID = 20;
const PHASE_ID = 100;
const OTHER_PHASE_ID = 200;
const GROUP_ID = 77;
const DESIGN_ID = 1;
const OTHER_DESIGN_ID = 2;
const INCOMPLETE_DESIGN_ID = 3;
const UNCONVERTED_DESIGN_ID = 4;
const UNAVAILABLE_DESIGN_ID = 5;
const UNKNOWN_ID = 999;

// --- Fake PostgreSQL -------------------------------------------------------

// A session's teacher is enrolled in it too (POST /sessions).
const sessions = new Map([
    [SESSION_ID, {
        creator:      OWNER.uid,
        participants: [OWNER.uid, STUDENT.uid, PEER.uid, FORGOTTEN_STUDENT.uid],
    }],
    [OTHER_SESSION_ID, {
        creator:      OTHER_TEACHER.uid,
        participants: [OTHER_TEACHER.uid, OUTSIDER.uid],
    }],
]);
const phases = new Map([
    [PHASE_ID, { sesid: SESSION_ID }],
    [OTHER_PHASE_ID, { sesid: OTHER_SESSION_ID }],
]);
// The other teacher's design is public: launching still needs one's own.
// `complete` is the stored completeness (#1325); a v1 design the cutover has
// not converted has none. A converted ranking design holds a rankable list,
// an item type not available yet (#1331), and is stored incomplete.
const RANKING_DOCUMENT = rankingDesignV2();
const designs = new Map([
    [DESIGN_ID, { creator: OWNER.uid, visibility: "private", complete: true }],
    [OTHER_DESIGN_ID, { creator: OTHER_TEACHER.uid, visibility: "public", complete: true }],
    [INCOMPLETE_DESIGN_ID, { creator: OWNER.uid, visibility: "private", complete: false }],
    [UNCONVERTED_DESIGN_ID, { creator: OWNER.uid, visibility: "private", complete: null }],
    [UNAVAILABLE_DESIGN_ID, {
        creator: OWNER.uid, visibility: "private", complete: false, design: RANKING_DOCUMENT,
    }],
]);
const groups = new Map([
    [GROUP_ID, { stageid: PHASE_ID, members: [STUDENT.uid, PEER.uid] }],
]);
const names = new Map([[STUDENT.uid, "Ana"], [PEER.uid, "Beto"]]);
const anonymizedUserIds = new Set([FORGOTTEN_STUDENT.uid]);

function liveRequester(requesterId) {
    const requester = Number(requesterId);
    return anonymizedUserIds.has(requester) ? null : requester;
}

function ownershipRow(sessionId, requesterId) {
    const session = sessions.get(Number(sessionId));
    if (!session) {
        return [];
    }
    const owned = session.creator === liveRequester(requesterId);
    return [{ session_id: Number(sessionId), owned }];
}

function sessionAccessRow(sessionId, requesterId) {
    const session = sessions.get(Number(sessionId));
    if (!session) {
        return [];
    }
    const requester = liveRequester(requesterId);
    return [{
        session_id:  Number(sessionId),
        owned:       session.creator === requester,
        participant: session.participants.includes(requester),
    }];
}

function phaseAccessRow(phaseId, requesterId) {
    const phase = phases.get(Number(phaseId));
    if (!phase) {
        return [];
    }
    const [row] = sessionAccessRow(phase.sesid, requesterId);
    return [{ phase_id: Number(phaseId), ...row }];
}

function groupOf(phaseId, userId) {
    for (const [id, group] of groups) {
        if (group.stageid === Number(phaseId) && group.members.includes(Number(userId))) {
            return id;
        }
    }
    return null;
}

const SD_DESIGN = { type: "semantic_differential", phases: [] };
// The phase's item instance (#1374).
const ITEM_INSTANCE_ID = 31;
const ITEM_KEY = "5d0f3c1e-0b1d-4f7a-9a55-6f1c2a3b4c5d";
const ITEM_DEFINITION = Object.freeze({
    q_text:                                "Is it fair?", l_pole:                                "No", r_pole:                                "Yes", points:                                5, just_required:                         false,
    justification_minimum_length_required: false, min_just_length:                       0,
});
const itemInstanceRow = phaseId => ({
    id:                ITEM_INSTANCE_ID,
    phase_id:          phaseId,
    phase_number:      1,
    item_key:          ITEM_KEY,
    position:          0,
    item_type:         "semantic-differential",
    definition_schema: "semantic-differential/v1",
    definition:        ITEM_DEFINITION,
    revision:          1,
});
const JOIN_CODE = "JOIN42";
// The document a launch reads to store its time mode (#1109) and its
// snapshot (#1368): a v2 document, since every activity has one (V57).
const LAUNCHED_DESIGN = Object.freeze({ schemaVersion: "ethicapp-design/v2", title: "Launched", phases: [] });
let launchedDesign = LAUNCHED_DESIGN;
// The completeness the launch transaction reads when it locks the design
// (#1355); undefined reads the design's own, as the route's check does.
let completeWhenLocked;
// The activity the launch finds on the session once it locks it (at most
// one, V57).
let sessionActivities = [];

function rowsFor(sql, params = []) {
    const [first, second] = params.map(Number);

    if (sql === SESSION_OWNERSHIP_SQL) {
        return ownershipRow(first, second);
    }
    if (sql === PHASE_OWNERSHIP_SQL) {
        const phase = phases.get(first);
        return phase ? ownershipRow(phase.sesid, second) : [];
    }
    if (sql === PHASE_ACCESS_SQL) {
        return phaseAccessRow(first, second);
    }
    if (sql === SESSION_ACCESS_SQL) {
        return sessionAccessRow(first, second);
    }
    if (sql === DESIGN_LAUNCH_SQL) {
        const design = designs.get(first);
        return design
            ? [{
                design_id: first,
                owned:     design.creator === second,
                complete:  design.complete,
                design:    design.design ?? null,
            }]
            : [];
    }
    if (/^\s*SELECT design, complete, content_revision\s+FROM designs\s+WHERE id = \$1\s+FOR UPDATE;\s*$/u.test(sql)) {
        const design = designs.get(first);
        return design
            ? [{ design: launchedDesign, complete: completeWhenLocked ?? design.complete }]
            : [];
    }

    // What the endpoints read once the check lets them through.
    if (/FROM users AS u\s+INNER JOIN sesusers AS su/u.test(sql)) {
        return (sessions.get(first)?.participants ?? [])
            .map(uid => ({ id: uid, name: names.get(uid) ?? null, role: "A", device: null }));
    }
    if (sql === SESSION_TEACHER_RESPONSES_SQL) {
        return [{
            item_instance_id: ITEM_INSTANCE_ID, item_key:         ITEM_KEY, user_id:          STUDENT.uid,
            group_id:         GROUP_ID, body:             { value: 3 }, iteration:        2, submitted_at:     null,
            position:         0, phase_id:         PHASE_ID, phase_number:     1,
        }];
    }
    if (/FROM teams\s+WHERE id = \$1\s+AND stageid = \$2/u.test(sql)) {
        return groups.get(first)?.stageid === second ? [{ id: first }] : [];
    }
    if (/^\s*SELECT sesid\s+FROM stages\s+WHERE id = \$1\s*$/u.test(sql)) {
        const phase = phases.get(first);
        return phase ? [{ sesid: phase.sesid }] : [];
    }
    if (sql === GROUP_TEACHER_RESPONSES_SQL) {
        return [{
            item_instance_id: ITEM_INSTANCE_ID, item_key:         ITEM_KEY, position:         0, phase_id:         second,
            group_id:         first, user_id:          STUDENT.uid, user_name:        "Ana", body:             { value: 3 },
            iteration:        1, submitted_at:     null,
        }];
    }
    if (sql === SESSION_ITEM_INSTANCES_SQL) {
        return [...phases].filter(([, phase]) => phase.sesid === first)
            .map(([id]) => itemInstanceRow(id));
    }
    if (sql === SESSION_CHAT_ROOMS_SQL) {
        return [...groups].filter(([, group]) => phases.get(group.stageid)?.sesid === first)
            .map(([id, group]) => ({ id: 88, phase_id: group.stageid, group_id: id, closed_at: null }));
    }
    if (sql === LATEST_ROOM_SQL) {
        return groups.get(second)?.stageid === first
            ? [{ id: 88, session_id: SESSION_ID, phase_id: first, group_id: second }]
            : [];
    }
    if (sql === PHASE_ITEM_INSTANCES_SQL) {
        return phases.has(first) ? [itemInstanceRow(first)] : [];
    }
    if (sql === PHASE_LATEST_RESPONSE_BODIES_SQL) {
        return [{ item_instance_id: ITEM_INSTANCE_ID, user_id: STUDENT.uid, iteration: 1, body: { value: 2 } }];
    }
    if (/grouping\s+FROM stages\s+WHERE sesid = \$1/u.test(sql)) {
        return [...phases].filter(([, phase]) => phase.sesid === first)
            .map(([id]) => ({ id, number: 1, type: "individual" }));
    }
    // The design the phase's activity runs (#1368).
    if (sql === PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL) {
        const phase = phases.get(first);
        return phase ? [{ session_id: phase.sesid, phase_number: 1, design: SD_DESIGN }] : [];
    }
    if (/COUNT\(\*\) AS student_count/u.test(sql)) {
        return [{ student_count: "2" }];
    }
    if (/FROM teams AS t\s+LEFT JOIN teamusers AS tu/u.test(sql)) {
        return [...groups].filter(([, group]) => group.stageid === first)
            .flatMap(([id, group]) => group.members.map(uid => ({ team_id: id, user_id: uid })));
    }
    if (/WHERE t\.stageid = \$1 AND tu\.uid = \$2/u.test(sql)) {
        const groupId = groupOf(first, second);
        return groupId ? [{ team_id: groupId, user_id: second, phase_anonymous: false }] : [];
    }
    if (/FROM teamusers AS tu\s+INNER JOIN users AS u/u.test(sql)) {
        return (groups.get(first)?.members ?? [])
            .map(uid => ({ user_id: uid, name: names.get(uid) }));
    }
    if (/AS public\s+FROM designs/u.test(sql)) {
        return [{ id: first, design: SD_DESIGN }];
    }
    if (/FROM chat_messages AS m\s+INNER JOIN shown_rooms AS r/u.test(sql)) {
        return [{
            chat_room_id: 88, phase_id: first, group_id: GROUP_ID, user_id: STUDENT.uid, message_count: "2",
        }];
    }
    if (/^\s*SELECT id, design\s+FROM activity\s+WHERE session = \$1;\s*$/u.test(sql)) {
        return sessionActivities;
    }
    // The launch's activity insert, and POST /activities reading the
    // activity it returns by id.
    if (/^\s*INSERT INTO activity \(/u.test(sql)) {
        return [{ id: 50 }];
    }
    if (/sessions\.code,[\s\S]*FROM activity\s+INNER JOIN sessions/u.test(sql)) {
        const sessionId = /WHERE activity\.id = \$1/u.test(sql) ? SESSION_ID : first;
        return [{
            id:          50,
            sessionid:   sessionId,
            creator:     sessions.get(sessionId).creator,
            name:        "Activity",
            code:        JOIN_CODE,
            status:      2,
            designid:    DESIGN_ID,
            designTitle: " Privacy ",
            design:      SD_DESIGN,
            time_mode:   "soft",
        }];
    }
    if (/SELECT id, type, number\s+FROM stages\s+WHERE sesid = \$1/u.test(sql)) {
        return [...phases].filter(([, phase]) => phase.sesid === first)
            .map(([id]) => ({ id, type: "individual", number: 1 }));
    }
    if (/FROM activity\s+INNER JOIN sessions/u.test(sql)) {
        return [{ id: 50, design: SD_DESIGN }];
    }
    return [];
}

const db = installFakePgPool(rowsFor);

after(() => {
    db.restore();
    // Some of these controllers import the Redis-backed caches, whose client
    // starts connecting on import. No test here reaches Redis.
    redisClient.disconnect();
});

beforeEach(() => {
    db.reset();
});

// A write, alone or inside a WITH statement (the archive route's).
const WRITE_SQL = /^\s*(?:WITH\b[\s\S]*\b)?(INSERT|UPDATE|DELETE)\b/u;

function writes() {
    return db.queries.filter(({ sql }) => WRITE_SQL.test(sql));
}

// --- Shared expectations ---------------------------------------------------

const PHASE_NOT_FOUND = { error: "Phase not found." };

/**
 * The refusals every owner-only endpoint shares. `send(session, id)` sends
 * the request for the session or phase `id` (its own one when omitted). A
 * wrong role is refused with 403 before any lookup; a resource the requester
 * may not see is answered as an unknown one (#923).
 */
function ownerOnlyCases(send, { notFound, code = null, otherId }) {
    // requirePhaseOwner's 404 carries a code (wave 4 contract 21, #1430).
    const notFoundBody = code === null ? { error: notFound } : { error: notFound, code };

    it("refuses a student without querying or writing anything", async () => {
        const { status } = await send(STUDENT);

        assert.equal(status, 403);
        assert.equal(db.queries.length, 0);
    });

    it("answers a teacher who does not own the activity as an unknown id", async () => {
        const { status, body } = await send(OTHER_TEACHER);

        assert.equal(status, 404);
        assert.deepEqual(body, notFoundBody);
        assert.deepEqual(writes(), []);
    });

    it("answers the owner's request on another teacher's activity as an unknown id", async () => {
        const { status, body } = await send(OWNER, otherId);

        assert.equal(status, 404);
        assert.deepEqual(body, notFoundBody);
        assert.deepEqual(writes(), []);
    });

    it("answers 404 for an unknown id", async () => {
        const { status, body } = await send(OWNER, UNKNOWN_ID);

        assert.equal(status, 404);
        assert.deepEqual(body, notFoundBody);
        assert.deepEqual(writes(), []);
    });
}

// --- Teacher endpoints of an activity --------------------------------------

describe("POST /activities", () => {
    function launch(session, { sessionId = SESSION_ID, designId = DESIGN_ID, ...extra } = {}) {
        return requestRouter(activitiesTeacherRouter, {
            method: "POST",
            path:   "/activities",
            body:   { sessionId, designId, ...extra },
            session,
        });
    }

    ownerOnlyCases((session, id) => launch(session, { sessionId: id }), {
        notFound: "Session not found.",
        otherId:  OTHER_SESSION_ID,
    });

    it("answers another teacher's design, even a public one, as unknown", async () => {
        const { status, body } = await launch(OWNER, { designId: OTHER_DESIGN_ID });

        assert.equal(status, 404);
        assert.deepEqual(body, { error: "Design not found." });
        assert.deepEqual(writes(), []);
    });

    it("answers 404 for an unknown design without writing", async () => {
        const { status, body } = await launch(OWNER, { designId: UNKNOWN_ID });

        assert.equal(status, 404);
        assert.deepEqual(body, { error: "Design not found." });
        assert.deepEqual(writes(), []);
    });

    it("refuses the owner's incomplete design with 409 and a code, without writing", async () => {
        for (const designId of [INCOMPLETE_DESIGN_ID, UNCONVERTED_DESIGN_ID]) {
            db.reset();
            const { status, body } = await launch(OWNER, { designId });

            assert.equal(status, 409, `design ${designId}`);
            assert.deepEqual(body, {
                error: "This design is not complete and cannot be launched.",
                code:  "DESIGN_INCOMPLETE",
            });
            assert.deepEqual(writes(), []);
        }
    });

    it("refuses the owner's unavailable design with its own code, before its completeness (#1331)", async () => {
        const { status, body } = await launch(OWNER, { designId: UNAVAILABLE_DESIGN_ID });

        assert.equal(status, 409);
        assert.equal(body.code, "ITEM_TYPE_NOT_AVAILABLE");
        assert.deepEqual(body.itemTypes, ["rankable-list"]);
        assert.deepEqual(writes(), []);
    });

    it("answers another teacher's unavailable design as unknown (#1331)", async () => {
        const design = designs.get(UNAVAILABLE_DESIGN_ID);
        designs.set(UNAVAILABLE_DESIGN_ID, { ...design, creator: OTHER_TEACHER.uid });
        try {
            const { status, body } = await launch(OWNER, { designId: UNAVAILABLE_DESIGN_ID });

            assert.equal(status, 404);
            assert.deepEqual(body, { error: "Design not found." });
        } finally {
            designs.set(UNAVAILABLE_DESIGN_ID, design);
        }
    });

    it("answers another teacher's design as unknown before its completeness", async () => {
        designs.set(OTHER_DESIGN_ID, { ...designs.get(OTHER_DESIGN_ID), complete: false });
        try {
            const { status, body } = await launch(OWNER, { designId: OTHER_DESIGN_ID });

            assert.equal(status, 404);
            assert.deepEqual(body, { error: "Design not found." });
        } finally {
            designs.set(OTHER_DESIGN_ID, { ...designs.get(OTHER_DESIGN_ID), complete: true });
        }
    });

    it("refuses with the same 409 a design that became incomplete before the launch locked it", async () => {
        // A save committed an incomplete document between the check and the
        // launch transaction (#1355, epic #1321, decision B).
        completeWhenLocked = false;
        try {
            const { status, body } = await launch(OWNER);

            assert.equal(status, 409);
            assert.deepEqual(body, {
                error: "This design is not complete and cannot be launched.",
                code:  "DESIGN_INCOMPLETE",
            });
            const statements = db.queries.map(({ sql }) => sql.trim());
            assert.equal(statements.at(-1), "ROLLBACK");
            assert.ok(!statements.includes("COMMIT"));
            assert.ok(!writes().some(({ sql }) => /INSERT INTO activity|UPDATE designs/u.test(sql)));
        } finally {
            completeWhenLocked = undefined;
        }
    });

    it("launches the activity for the owner with the owner's design", async () => {
        const { status, body } = await launch(OWNER);

        assert.equal(status, 200);
        assert.equal(body.status, "ok");
        const insert = writes().find(({ sql }) => /INSERT INTO activity/u.test(sql));
        assert.deepEqual(insert.params.slice(0, 2).map(Number), [DESIGN_ID, SESSION_ID]);
        // The snapshot of the document the launch locked (#1368).
        assert.deepEqual(insert.params.slice(2), [JSON.stringify(LAUNCHED_DESIGN), "ethicapp-design/v2",
            null]);
    });

    // A session is launched once (epic #1364, review of wave 2).
    it("answers a launch of a launched session with the same design with its activity, writing nothing", async () => {
        sessionActivities = [{ id: 50, design: DESIGN_ID }];
        try {
            const { status, body } = await launch(OWNER);

            assert.equal(status, 200);
            assert.equal(body.status, "ok");
            assert.equal(body.activity.id, 50);
            assert.deepEqual(writes().filter(({ sql }) => !/^\s*(BEGIN|COMMIT)\s*$/u.test(sql)), []);
        } finally {
            sessionActivities = [];
        }
    });

    it("refuses a launch of a session that has an activity of another design", async () => {
        sessionActivities = [{ id: 50, design: OTHER_DESIGN_ID }];
        try {
            const { status, body } = await launch(OWNER);

            assert.equal(status, 409);
            assert.deepEqual(body, {
                error: "This session already has an activity with another design.",
                code:  "SESSION_ALREADY_LAUNCHED",
            });
            assert.equal(db.queries.at(-1).sql.trim(), "ROLLBACK");
            assert.ok(!writes().some(({ sql }) => /INSERT INTO activity|UPDATE (sessions|designs)/u.test(sql)));
        } finally {
            sessionActivities = [];
        }
    });

    // The AI services switch (#970): only `aiServices: false` turns them off.
    const storedSwitch = () => writes()
        .find(({ sql }) => /SET ai_services_enabled = \$1/u.test(sql))?.params;

    it("stores the AI services on when the launch does not turn them off", async () => {
        for (const extra of [{}, { aiServices: true }, { aiServices: "false" }, { aiServices: null }]) {
            db.reset();
            const { status } = await launch(OWNER, extra);

            assert.equal(status, 200);
            assert.deepEqual(storedSwitch(), [true, SESSION_ID]);
        }
    });

    it("stores the AI services off for aiServices: false", async () => {
        const { status, body } = await launch(OWNER, { aiServices: false });

        assert.equal(status, 200);
        assert.equal(body.status, "ok");
        assert.deepEqual(storedSwitch(), [false, SESSION_ID]);
    });

    // The time mode (#1109): "soft", "hard" or "none"; missing means "none".
    describe("time mode", () => {
        const TIMED_DESIGN = { ...LAUNCHED_DESIGN, phases: [{ durationMinutes: 10 }, {}] };
        const storedTimeMode = () => writes()
            .find(({ sql }) => /SET time_mode = \$1/u.test(sql))?.params;

        beforeEach(() => {
            launchedDesign = TIMED_DESIGN;
        });

        after(() => {
            launchedDesign = LAUNCHED_DESIGN;
        });

        it("stores the chosen mode for a design with durations", async () => {
            for (const timeMode of ["soft", "hard", "none"]) {
                db.reset();
                const { status, body } = await launch(OWNER, { timeMode });

                assert.equal(status, 200, timeMode);
                assert.equal(body.status, "ok");
                assert.deepEqual(storedTimeMode(), [timeMode, SESSION_ID]);
            }
        });

        it("stores none when the launch does not send a mode", async () => {
            for (const extra of [{}, { timeMode: null }]) {
                db.reset();
                const { status } = await launch(OWNER, extra);

                assert.equal(status, 200);
                assert.deepEqual(storedTimeMode(), ["none", SESSION_ID]);
            }
        });

        it("stores none for a design without durations, whatever the launch asks", async () => {
            launchedDesign = LAUNCHED_DESIGN;
            const { status, body } = await launch(OWNER, { timeMode: "hard" });

            assert.equal(status, 200);
            assert.equal(body.status, "ok");
            assert.deepEqual(storedTimeMode(), ["none", SESSION_ID]);
        });

        it("refuses an unknown mode with 400 and a code, before any lookup", async () => {
            for (const timeMode of ["fast", "SOFT", "", true, 1, ["soft"]]) {
                db.reset();
                const { status, body } = await launch(OWNER, { timeMode });

                assert.equal(status, 400, JSON.stringify(timeMode));
                assert.equal(body.status, "err");
                assert.equal(body.code, "INVALID_TIME_MODE");
                assert.equal(db.queries.length, 0);
            }
        });

        it("returns the stored mode with the launched activity", async () => {
            // The activity row is read back after the launch: a relaunch
            // answers the first launch's mode.
            const { body } = await launch(OWNER, { timeMode: "hard" });

            assert.equal(body.activity.timeMode, "soft");
        });
    });
});

// The archive route's own outcomes are covered in
// activities/__tests__/activity-archive-route.node-test.mjs.
describe("PATCH /activities/:session_id/archive", () => {
    function archive(session, sessionId = SESSION_ID) {
        return requestRouter(activitiesTeacherRouter, {
            method: "PATCH",
            path:   `/activities/${sessionId}/archive`,
            body:   { archived: true },
            session,
        });
    }

    ownerOnlyCases(archive, { notFound: "Session not found.", otherId: OTHER_SESSION_ID });
});

describe("GET /sessions/:id/users", () => {
    function read(session, sessionId = SESSION_ID) {
        return requestRouter(activitiesTeacherRouter, {
            path: `/sessions/${sessionId}/users`,
            session,
        });
    }

    ownerOnlyCases(read, { notFound: "Session not found.", otherId: OTHER_SESSION_ID });

    it("lists the session's users to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body.users.map(({ id }) => id), sessions.get(SESSION_ID).participants);
    });

    it("answers an unknown session with the same 404 as another teacher's", async () => {
        const unknown = await read(OWNER, UNKNOWN_ID);
        const hidden = await read(OTHER_TEACHER);

        assert.deepEqual(unknown, hidden);
        assert.deepEqual(unknown, { status: 404, body: { error: "Session not found." } });
    });

    it("refuses another role with 403 before any lookup", async () => {
        const { status } = await read({ uid: 3, role: "S" });

        assert.equal(status, 403);
        assert.equal(db.queries.length, 0);
    });

    it("keeps answering 400 for an id that is not a positive integer, without querying",
        async () => {
            const { status } = await read(OWNER, "abc");

            assert.equal(status, 400);
            assert.equal(db.queries.length, 0);
        });
});

describe("GET /activities/:session_id/responses", () => {
    function read(session, sessionId = SESSION_ID) {
        return requestRouter(activitiesTeacherRouter, {
            path: `/activities/${sessionId}/responses`,
            session,
        });
    }

    ownerOnlyCases(read, { notFound: "Session not found.", otherId: OTHER_SESSION_ID });

    it("returns the responses to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.equal(body.phases[0].phaseNumber, 1);
        assert.equal(body.phases[0].responses[0].itemInstanceId, ITEM_INSTANCE_ID);
        // No v1 field is left (#1380).
        assert.equal("phase_number" in body.phases[0], false);
        assert.equal("did" in body.phases[0].responses[0], false);
    });
});

describe("GET /activities/:session_id/phases", () => {
    function read(session, sessionId = SESSION_ID) {
        return requestRouter(activitiesTeacherRouter, {
            path: `/activities/${sessionId}/phases`,
            session,
        });
    }

    ownerOnlyCases(read, { notFound: "Session not found.", otherId: OTHER_SESSION_ID });

    it("returns the phases to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body.phases.map(({ id }) => id), [PHASE_ID]);
        assert.deepEqual(body.phases[0].items.map(item => item.itemInstanceId), [ITEM_INSTANCE_ID]);
        assert.deepEqual(body.phases[0].chatRooms, [{ chatRoomId: 88, groupId: GROUP_ID, closed: false }]);
    });
});

describe("GET /groups/:group_id/responses", () => {
    function read(session, phaseId = PHASE_ID, groupId = GROUP_ID) {
        return requestRouter(activitiesTeacherRouter, {
            path: `/groups/${groupId}/responses?phase_id=${phaseId}`,
            session,
        });
    }

    ownerOnlyCases(read, {
        notFound: "Phase not found.",
        code:     "PHASE_NOT_FOUND",
        otherId:  OTHER_PHASE_ID,
    });

    it("returns the group's responses to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.equal(body.responses[0].groupId, GROUP_ID);
        assert.equal(body.responses[0].itemInstanceId, ITEM_INSTANCE_ID);
        assert.equal("questionId" in body.responses[0], false, "no v1 field (#1380)");
        assert.equal(body.chatRoomId, 88);
    });

    it("answers 404 for a group of another phase", async () => {
        const { status } = await read(OWNER, PHASE_ID, UNKNOWN_ID);

        assert.equal(status, 404);
    });
});

// --- Teacher endpoints of a phase ------------------------------------------

describe("GET /phases/:id/stats", () => {
    function read(session, phaseId = PHASE_ID) {
        return requestRouter(phasesRouter, { path: `/phases/${phaseId}/stats`, session });
    }

    ownerOnlyCases(read, {
        notFound: "Phase not found.",
        code:     "PHASE_NOT_FOUND",
        otherId:  OTHER_PHASE_ID,
    });

    it("returns the statistics to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.equal(body.expectedResponsesPerQuestion, 2);
        assert.equal(body.items[0].statistics.count, 1);
        assert.equal("responseStats" in body, false, "no v1 field (#1380)");
    });
});

describe("GET /phases/:id/groups", () => {
    function read(session, phaseId = PHASE_ID) {
        return requestRouter(groupsRouter, { path: `/phases/${phaseId}/groups`, session });
    }

    ownerOnlyCases(read, {
        notFound: "Phase not found.",
        code:     "PHASE_NOT_FOUND",
        otherId:  OTHER_PHASE_ID,
    });

    it("returns the groups to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body.groups[0].participants, [STUDENT.uid, PEER.uid]);
    });
});

describe("GET /phases/:id/message_count", () => {
    function read(session, phaseId = PHASE_ID) {
        return requestRouter(groupMessagesRouter, {
            path: `/phases/${phaseId}/message_count`,
            session,
        });
    }

    ownerOnlyCases(read, {
        notFound: "Phase not found.",
        code:     "PHASE_NOT_FOUND",
        otherId:  OTHER_PHASE_ID,
    });

    it("returns the message counts to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.equal(body.messageCount[0].messageCount, 2);
        assert.equal(body.messageCount[0].groupId, GROUP_ID);
        assert.equal("questionId" in body.messageCount[0], false);
        assert.equal("teamId" in body.messageCount[0], false);
    });
});

// --- Endpoints the student app calls ---------------------------------------

describe("GET /phases/:id/user_group/:user_id", () => {
    function read(session, { phaseId = PHASE_ID, userId = session.uid } = {}) {
        return requestRouter(groupsRouter, {
            path: `/phases/${phaseId}/user_group/${userId}`,
            session,
        });
    }

    it("returns a participant student's own group with its members", async () => {
        const { status, body } = await read(STUDENT);

        assert.equal(status, 200);
        assert.equal(body.team_id, GROUP_ID);
        assert.deepEqual(body.participants.map(({ name }) => name), ["Ana", "Beto"]);
    });

    it("answers a student asking for another student as an unknown phase, without querying",
        async () => {
            const { status, body } = await read(STUDENT, { userId: PEER.uid });

            assert.equal(status, 404);
            assert.deepEqual(body, PHASE_NOT_FOUND);
            assert.equal(db.queries.length, 0);
        });

    it("answers a student who does not participate as an unknown phase", async () => {
        const { status, body } = await read(OUTSIDER);

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
        assert.equal(db.queries.length, 1);
    });

    it("answers a participant whose account is anonymized as an unknown phase", async () => {
        const { status, body } = await read(FORGOTTEN_STUDENT);

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
    });

    it("lets the owner ask for any student of the session", async () => {
        const { status, body } = await read(OWNER, { userId: PEER.uid });

        assert.equal(status, 200);
        assert.equal(body.team_id, GROUP_ID);
    });

    it("answers a teacher who does not own the activity as an unknown phase", async () => {
        const { status, body } = await read(OTHER_TEACHER, { userId: STUDENT.uid });

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
    });

    it("answers the owner on another teacher's phase as an unknown phase", async () => {
        const { status, body } = await read(OWNER, {
            phaseId: OTHER_PHASE_ID,
            userId:  OUTSIDER.uid,
        });

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
    });

    it("answers 404 for an unknown phase", async () => {
        const { status, body } = await read(STUDENT, { phaseId: UNKNOWN_ID });

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
    });

    it("refuses another role with 403 before any lookup", async () => {
        const { status } = await read({ uid: 3, role: "S" }, { userId: STUDENT.uid });

        assert.equal(status, 403);
        assert.equal(db.queries.length, 0);
    });
});

describe("GET /phases/:id/user_group/:user_id/previous_responses", () => {
    function read(session, { phaseId = PHASE_ID, userId = session.uid } = {}) {
        return requestRouter(groupsRouter, {
            path: `/phases/${phaseId}/user_group/${userId}/previous_responses?phase_numbers=1`,
            session,
        });
    }

    it("lets a participant student through", async () => {
        const { status } = await read(STUDENT);

        assert.equal(status, 200);
    });

    it("answers a student who does not participate as an unknown phase", async () => {
        const { status, body } = await read(OUTSIDER);

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
        assert.equal(db.queries.length, 1);
    });

    it("answers a student asking for another student as an unknown phase, without querying",
        async () => {
            const { status, body } = await read(STUDENT, { userId: PEER.uid });

            assert.equal(status, 404);
            assert.deepEqual(body, PHASE_NOT_FOUND);
            assert.equal(db.queries.length, 0);
        });

    it("refuses a teacher with 403 before any lookup, as before", async () => {
        const { status } = await read(OWNER, { userId: STUDENT.uid });

        assert.equal(status, 403);
        assert.equal(db.queries.length, 0);
    });

    it("answers 404 for an unknown phase", async () => {
        const { status, body } = await read(STUDENT, { phaseId: UNKNOWN_ID });

        assert.equal(status, 404);
        assert.deepEqual(body, PHASE_NOT_FOUND);
    });
});

describe("GET /activities/:session_id/descriptor", () => {
    const SESSION_NOT_FOUND = { error: "Session not found." };

    function read(session, sessionId = SESSION_ID) {
        return requestRouter(activitiesCommonRouter, {
            path: `/activities/${sessionId}/descriptor`,
            session,
        });
    }

    /** No refusal may carry the join code or the design. */
    function assertNothingLeaks(body) {
        assert.deepEqual(body, SESSION_NOT_FOUND);
        assert.doesNotMatch(JSON.stringify(body), new RegExp(JOIN_CODE, "u"));
    }

    function descriptorQueries() {
        return db.queries.filter(({ sql }) => /sessions\.code/u.test(sql));
    }

    it("returns the descriptor, with its join code and design, to the owner", async () => {
        const { status, body } = await read(OWNER);

        assert.equal(status, 200);
        assert.equal(body.descriptor.sessionId, SESSION_ID);
        assert.equal(body.descriptor.code, JOIN_CODE);
        assert.deepEqual(body.descriptor.design, SD_DESIGN);
        assert.equal(body.descriptor.designTitle, "Privacy", "the design's title, trimmed");
        assert.equal(body.descriptor.status, "in_progress");
        assert.deepEqual(body.descriptor.phases.map(({ id }) => id), [PHASE_ID]);
        assert.deepEqual(body.descriptor.phases[0].items.map(({ itemInstanceId }) => itemInstanceId),
            [ITEM_INSTANCE_ID]);
        assert.equal("questions" in body.descriptor.phases[0], false, "no v1 questions (#1380)");
        assert.equal(body.descriptor.timeMode, "soft", "the time mode chosen at launch (#1109)");
    });

    it("returns the descriptor to a student enrolled in the session", async () => {
        const { status, body } = await read(STUDENT);

        assert.equal(status, 200);
        assert.equal(body.descriptor.sessionId, SESSION_ID);
        assert.equal(body.descriptor.currentPhase.id, PHASE_ID);
    });

    it("answers a teacher who does not own the activity as an unknown session", async () => {
        const { status, body } = await read(OTHER_TEACHER);

        assert.equal(status, 404);
        assertNothingLeaks(body);
        assert.deepEqual(descriptorQueries(), []);
    });

    it("answers the owner on another teacher's activity as an unknown session", async () => {
        const { status, body } = await read(OWNER, OTHER_SESSION_ID);

        assert.equal(status, 404);
        assertNothingLeaks(body);
        assert.deepEqual(descriptorQueries(), []);
    });

    it("answers a student of another session as an unknown session", async () => {
        const { status, body } = await read(OUTSIDER);

        assert.equal(status, 404);
        assertNothingLeaks(body);
        assert.deepEqual(descriptorQueries(), []);
    });

    it("answers an enrolled student whose account is anonymized as an unknown session",
        async () => {
            const { status, body } = await read(FORGOTTEN_STUDENT);

            assert.equal(status, 404);
            assertNothingLeaks(body);
            assert.deepEqual(descriptorQueries(), []);
        });

    it("answers an unknown session with the same 404 as a session one may not see",
        async () => {
            const unknown = await read(OWNER, UNKNOWN_ID);
            const hidden = await read(OWNER, OTHER_SESSION_ID);

            assert.equal(unknown.status, 404);
            assert.deepEqual(unknown, hidden);
            assertNothingLeaks(unknown.body);
        });

    it("refuses another role with 403 before any lookup", async () => {
        const { status } = await read({ uid: 3, role: "S" });

        assert.equal(status, 403);
        assert.equal(db.queries.length, 0);
    });

    it("keeps answering 400 for a session id that is not a number, without querying",
        async () => {
            const { status } = await read(OWNER, "abc");

            assert.equal(status, 400);
            assert.equal(db.queries.length, 0);
        });
});
