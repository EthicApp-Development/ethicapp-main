// Integration tests for the chat messages a student's full_state carries
// (#1122), against a real PostgreSQL database with migrations V1 to V57
// applied. An activity of two team phases, each with two groups that both
// wrote messages in their rooms (`chat_rooms`, `chat_messages`, #1373). A
// student's full_state must carry no message of the other group, nor its
// authors' ids, on a first call and on a second one served from the cache.
// Each group also answered the phase's item instance (#1372), and the other
// group's answers must not reach the student's peer responses. The student's
// chat reads its own group's messages through GET /chat_rooms/:id/messages,
// with the room each phase of full_state names (`chatRoomId`, #1377),
// checked here too, with the read-only chat of an earlier phase and of a
// finished activity (#1168): the route reads it and refuses a new message.
// The other group's chat is answered 404, as an unknown one (wave 3 review
// of epic #1364).
//
// The Redis cache client's get, set and del are replaced by an in-memory map,
// as in the route's guardrail test, so the suite needs PostgreSQL only.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The test inserts users, designs, sessions, phases,
// groups, items and chat messages, and does not remove them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import pg from "pg";

import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

if (SKIP_REASON) {
    console.warn(SKIP_REASON);
}

let pool = null;
const query = async (sql, params = []) => (await pool.query(sql, params)).rows;

// The in-memory cache shared by both suites, and the keys each request wrote.
const cache = new Map();
const cacheWrites = [];

// Loaded in before(): the application's database settings are read when its
// modules are imported, so DATABASE_URL must be set first.
let app = null;

async function loadApplication() {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });

    const [
        { default: activitiesStudentRouter },
        { default: groupMessagesRouter },
        { default: redisClient },
        config,
        rpg2,
    ] = await Promise.all([
        import("../activities-student.js"),
        import("../../group-messages.js"),
        import("../../../db/redis.js"),
        import("../../../config/database.config.js"),
        import("../../../db/rest-pg-2.js"),
    ]);
    // The client starts connecting on import; its own properties below shadow
    // the methods the caches call, so it never needs a server.
    redisClient.disconnect();
    redisClient.get = async (key) => cache.get(key) ?? null;
    redisClient.set = async (key, value) => {
        cacheWrites.push(key);
        cache.set(key, value);
        return "OK";
    };
    redisClient.del = async (key) => (cache.delete(key) ? 1 : 0);

    return {
        activitiesStudentRouter,
        groupMessagesRouter,
        async close() {
            delete redisClient.get;
            delete redisClient.set;
            delete redisClient.del;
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
    return { uid: user.id, role };
}

const PHASE_KEYS = Object.freeze([
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
]);

// The activity's design snapshot: two team phases with chat.
const DESIGN_SNAPSHOT = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Integration design",
    phases:        PHASE_KEYS.map(key => ({ key, mode: "team", chat: true, items: [] })),
});

async function createPhase(sessionId, number) {
    const [phase] = await query(`
        INSERT INTO stages (number, type, chat, sesid)
        VALUES ($1, 'team', true, $2)
        RETURNING id;
    `, [number, sessionId]);
    return { phaseId: phase.id };
}

// The group's room in the phase, as phase start opens it (#1371).
async function openRoom(sessionId, phaseId, groupId) {
    const [room] = await query(`
        INSERT INTO chat_rooms (session_id, phase_id, group_id)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [sessionId, phaseId, groupId]);
    return room.id;
}

async function writeMessage(chatRoomId, author, content) {
    await query(`
        INSERT INTO chat_messages (chat_room_id, user_id, content)
        VALUES ($1, $2, $3);
    `, [chatRoomId, author.uid, content]);
}

async function createGroup(sessionId, phaseId, members) {
    const [group] = await query(`
        INSERT INTO teams (sesid, leader, stageid)
        VALUES ($1, $2, $3)
        RETURNING id;
    `, [sessionId, members[0].uid, phaseId]);
    for (const [index, member] of members.entries()) {
        await query(
            "INSERT INTO teamusers (tmid, uid, anon_mask) VALUES ($1, $2, $3);",
            [group.id, member.uid, String.fromCharCode(65 + index)]
        );
    }
    return group.id;
}

// One item instance of the phase, and a response to it by each author.
async function answerItem(sessionId, phase, answers) {
    const [instance] = await query(`
        INSERT INTO item_instances (session_id, phase_id, item_key, position, item_type,
                                    definition_schema, definition)
        VALUES ($1, $2, $3, 0, 'semantic-differential', 'semantic-differential/v1', $4)
        RETURNING id;
    `, [sessionId, phase.phaseId, randomUUID(), {
        q_text:                                "Integration item", l_pole:                                "Left", r_pole:                                "Right", points:                                5,
        just_required:                         false, justification_minimum_length_required: false, min_just_length:                       0,
    }]);
    phase.itemInstanceId = instance.id;
    for (const [author, groupId, justification] of answers) {
        await query(`
            INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body,
                                   item_revision)
            VALUES ($1, $2, $3, 'semantic-differential-response/v1', $4, 1);
        `, [instance.id, author.uid, groupId, { value: 3, justification }]);
    }
}

// An activity in its second phase, both phases chat phases with groups
// `ours` and `theirs`, each with a message from each group. Its AI services
// are off, so the descriptor reads no AI service policy.
async function createActivity({ teacher, ours, theirs }) {
    const [designRow] = await query(`
        INSERT INTO designs (creator, design)
        VALUES ($1, $2::jsonb)
        RETURNING id;
    `, [teacher.uid, JSON.stringify(DESIGN_SNAPSHOT)]);
    const [session] = await query(`
        INSERT INTO sessions (name, descr, creator, time, status, type, ai_services_enabled)
        VALUES ('Integration session', '', $1, now(), 2, 'T', false)
        RETURNING id;
    `, [teacher.uid]);
    await query(`
        INSERT INTO activity (design, session, design_snapshot, design_schema_version)
        VALUES ($1, $2, $3::jsonb, $4);
    `, [designRow.id, session.id, JSON.stringify(DESIGN_SNAPSHOT), DESIGN_SNAPSHOT.schemaVersion]);
    for (const user of [teacher, ...ours, ...theirs]) {
        await query("INSERT INTO sesusers (sesid, uid) VALUES ($1, $2);", [session.id, user.uid]);
    }

    const phases = [];
    const ownMessages = [];
    const otherMessages = [];
    for (const number of [1, 2]) {
        const phase = await createPhase(session.id, number);
        phase.ownGroupId = await createGroup(session.id, phase.phaseId, ours);
        phase.otherGroupId = await createGroup(session.id, phase.phaseId, theirs);
        phase.ownRoomId = await openRoom(session.id, phase.phaseId, phase.ownGroupId);
        phase.otherRoomId = await openRoom(session.id, phase.phaseId, phase.otherGroupId);

        const own = `Own group, phase ${number}, ${randomUUID()}`;
        const other = `Other group, phase ${number}, ${randomUUID()}`;
        await writeMessage(phase.ownRoomId, ours[1], own);
        await writeMessage(phase.otherRoomId, theirs[0], other);
        ownMessages.push(own);
        otherMessages.push(other);
        // Each group's answer to the phase's item instance (#1372): the
        // other group's must not reach the student's peer responses.
        const otherAnswer = `Other group's answer, phase ${number}, ${randomUUID()}`;
        await answerItem(session.id, phase, [
            [ours[1], phase.ownGroupId, `Own group's answer, phase ${number}`],
            [theirs[0], phase.otherGroupId, otherAnswer],
        ]);
        otherMessages.push(otherAnswer);
        phases.push(phase);
    }
    await query(
        "UPDATE sessions SET current_stage = $1 WHERE id = $2;",
        [phases[1].phaseId, session.id]
    );
    return { sessionId: session.id, phases, ownMessages, otherMessages };
}

// Every [keys, value] pair of a JSON value's leaves, at any depth: `keys`
// names the object keys on the way to the leaf, without array indexes.
function* leaves(value, keys = []) {
    if (Array.isArray(value)) {
        for (const item of value) {
            yield* leaves(item, keys);
        }
    } else if (value && typeof value === "object") {
        for (const [name, child] of Object.entries(value)) {
            yield* leaves(child, [...keys, name]);
        }
    } else {
        yield [keys, value];
    }
}

// Keys that hold a user id in the student state (`peerId`, `uid`, `userId`
// and the like), and `id` inside a peer, author or user object.
const USER_ID_KEY = /^(?:peer_?id|uid|user_?id|author_?id)$/iu;
const USER_OBJECT_KEY = /^(?:peers?|authors?|users?|participants?|members?)$/iu;

function userIdsIn(body) {
    return [...leaves(body)]
        .filter(([keys, value]) => {
            const [parent, key] = keys.slice(-2);
            return typeof value === "number"
                && (USER_ID_KEY.test(key ?? "")
                    || (key === "id" && USER_OBJECT_KEY.test(parent ?? "")));
        })
        .map(([, value]) => value);
}

function stringsIn(body) {
    return [...leaves(body)]
        .filter(([, value]) => typeof value === "string")
        .map(([, value]) => value);
}

describe("full_state of an activity with group chats", { skip: SKIP_REASON }, () => {
    let teacher;
    let student;
    let groupmate;
    let others;
    let activity;
    const responses = [];

    before(async () => {
        app ??= await loadApplication();

        teacher = await createUser("P");
        student = await createUser("A");
        groupmate = await createUser("A");
        others = [await createUser("A"), await createUser("A")];
        activity = await createActivity({
            teacher,
            ours:   [student, groupmate],
            theirs: others,
        });
    });

    function fullState() {
        cacheWrites.length = 0;
        return requestRouter(app.activitiesStudentRouter, {
            path:    `/activities/${activity.sessionId}/users/${student.uid}/full_state`,
            session: student,
        });
    }

    function assertNoOtherGroupData(body) {
        const strings = stringsIn(body);
        for (const message of activity.otherMessages) {
            assert.ok(
                !strings.some(value => value.includes(message)),
                `the other group's message "${message}" is in the response`
            );
        }
        const userIds = userIdsIn(body);
        for (const other of others) {
            assert.ok(
                !userIds.includes(other.uid),
                `the other group's member ${other.uid} is in the response`
            );
        }
    }

    it("returns no message of the other group on a first call", async () => {
        const response = await fullState();
        responses.push(response);

        assert.equal(response.status, 200);
        assert.deepEqual(
            response.body.state.phases.map(({ id }) => id).sort((a, b) => a - b),
            activity.phases.map(({ phaseId }) => phaseId)
        );
        assertNoOtherGroupData(response.body);
    });

    it("returns no message of the other group on a call served from the cache", async () => {
        const response = await fullState();
        responses.push(response);

        assert.equal(response.status, 200);
        // Within the cache window: every part of the state was cached by
        // the first call, so this one stores nothing.
        assert.deepEqual(cacheWrites, []);
        assertNoOtherGroupData(response.body);
    });

    it("lists the own group's answers as peer responses", () => {
        for (const { body } of responses) {
            for (const phase of body.state.phases) {
                assert.deepEqual(
                    phase.peerResponses.map(response => response.peer.id),
                    [groupmate.uid],
                    `phase ${phase.number}`
                );
            }
        }
    });

    // The room the student's chat reads and posts through (#1377), on
    // both calls: it is read on every request, never cached.
    it("names the own group's open room in each phase, never the other group's", () => {
        const roomsByPhaseId = new Map(activity.phases.map(phase => [phase.phaseId, phase]));
        for (const { body } of responses) {
            for (const phase of body.state.phases) {
                const expected = roomsByPhaseId.get(phase.id);
                assert.equal(phase.chatRoomId, expected.ownRoomId, `phase ${phase.number}`);
                assert.notEqual(phase.chatRoomId, expected.otherRoomId);
            }
        }
    });

    it("has no groupMessages in any phase", () => {
        assert.equal(responses.length, 2);
        for (const { body } of responses) {
            for (const phase of body.state.phases) {
                assert.ok(!Object.hasOwn(phase, "groupMessages"), `phase ${phase.number}`);
            }
        }
    });

    function roomMessages(chatRoomId) {
        return requestRouter(app.groupMessagesRouter, {
            path:    `/chat_rooms/${chatRoomId}/messages`,
            session: student,
        });
    }

    it("serves the student's own room only through the room route", async () => {
        for (const [index, phase] of activity.phases.entries()) {
            const own = await roomMessages(phase.ownRoomId);
            assert.equal(own.status, 200);
            assert.deepEqual(
                own.body.chat_messages.map(({ uid, content }) => ({ uid, content })),
                [{ uid: groupmate.uid, content: activity.ownMessages[index] }]
            );

            const other = await roomMessages(phase.otherRoomId);
            assert.equal(other.status, 404);
            assertNoOtherGroupData(other.body);
        }
    });

    function postMessage(chatRoomId) {
        return requestRouter(app.groupMessagesRouter, {
            method:  "POST",
            path:    `/chat_rooms/${chatRoomId}/messages`,
            body:    { content: `Late message ${randomUUID()}` },
            session: student,
        });
    }

    async function assertOwnTranscriptUnchanged(phase, index) {
        const own = await roomMessages(phase.ownRoomId);
        assert.equal(own.status, 200);
        assert.deepEqual(
            own.body.chat_messages.map(({ content }) => content),
            [activity.ownMessages[index]]
        );
    }

    // An earlier phase's chat is read-only (#1168): the student app opens
    // it without the composer, and the route refuses a message to it.
    it("refuses a message to the chat of an earlier phase", async () => {
        const [earlier] = activity.phases;
        const response = await postMessage(earlier.ownRoomId);
        assert.equal(response.status, 403);
        await assertOwnTranscriptUnchanged(earlier, 0);
    });

    // Runs last: it finishes the activity, which clears its current phase.
    it("reads every phase's own chat after the activity finishes, and refuses messages", async () => {
        await query(
            "UPDATE sessions SET status = 3, current_stage = NULL WHERE id = $1;",
            [activity.sessionId]
        );

        for (const [index, phase] of activity.phases.entries()) {
            const response = await postMessage(phase.ownRoomId);
            assert.equal(response.status, 403, `phase ${index + 1}`);
            await assertOwnTranscriptUnchanged(phase, index);

            const other = await roomMessages(phase.otherRoomId);
            assert.equal(other.status, 404, `phase ${index + 1}`);
        }
    });
});

after(async () => {
    await app?.close();
});
