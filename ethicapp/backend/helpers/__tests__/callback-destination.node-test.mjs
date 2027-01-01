import assert from "node:assert/strict";
import test from "node:test";

import {
    CALLBACK_CHAT_ROOM_SQL,
    CALLBACK_ITEM_INSTANCE_SQL,
    CALLBACK_RESPONSE_SQL,
    createCallbackReferenceLoader,
    createPhaseStateLoader,
    resolveCallbackDestination,
    resolveCallbackTargetReferences,
} from "../callback-destination.js";

const normalize = sql => sql.replace(/\s+/g, " ").trim();

test("createPhaseStateLoader: one query over the session, phase, group and user", async () => {
    const calls = [];
    const row = { current_stage: 2, status: 2, launched: true, group_exists: true, user_participates: false };
    const load = createPhaseStateLoader({
        getDb: async () => ({
            async query(sql, params) {
                calls.push({ sql: normalize(sql), params });
                return { rows: [row] };
            },
        }),
    });

    assert.deepEqual(await load({ sessionId: 10, phaseId: 2, groupId: 3, userId: null }), row);
    assert.deepEqual(calls[0].params, [10, 2, 3, null]);
    assert.match(calls[0].sql, /FROM stages AS st INNER JOIN sessions AS s ON s\.id = st\.sesid/);
    assert.match(calls[0].sql, /FROM teams AS t WHERE t\.id = \$3 AND t\.stageid = st\.id/);
    assert.match(calls[0].sql, /FROM sesusers AS su WHERE su\.sesid = s\.id AND su\.uid = \$4/);
});

function dependencies(overrides = {}) {
    return {
        isAllowedByPolicy: () => true,
        policy:            {
            getSessionPolicyVersionId: async () => 2,
            getPolicyVersion:          async () => ({ id: 2, allowedServiceIds: ["polyadic-agent"] }),
        },
        isAiAdditionsConfigured: async () => true,
        loadPhaseState:          async () => ({
            current_stage: 2, status: 2, launched: true, group_exists: true, user_participates: true,
        }),
        loadPhaseExternalServices: async () => ({ enabledServiceIds: ["svc"] }),
        ...overrides,
    };
}

const SERVICE = { id: "svc", development: false };

test("resolveCallbackDestination: a verified destination, with the ids of the generic model", async () => {
    assert.deepEqual(
        { ...await resolveCallbackDestination({
            service: SERVICE,
            target:  { sessionId: "10", phaseId: 2, groupId: 3 },
        }, dependencies()) },
        {
            sessionId:      10, phaseId:        2, groupId:        3, userId:         null,
            chatRoomId:     null, itemInstanceId: null, responseId:     null,
        }
    );
    assert.deepEqual(
        { ...await resolveCallbackDestination({
            service: SERVICE,
            target:  { chatRoomId: 88, sessionId: 10, phaseId: 2, groupId: 3 },
        }, dependencies()) },
        {
            sessionId:      10, phaseId:        2, groupId:        3, userId:         null,
            chatRoomId:     88, itemInstanceId: null, responseId:     null,
        }
    );
});

test("resolveCallbackDestination: a closed chat room takes no callback without a job (#1376)", async () => {
    await assert.rejects(
        resolveCallbackDestination({
            service: SERVICE,
            target:  { chatRoomId: 88, sessionId: 10, phaseId: 2, groupId: 3, chatRoomClosed: true },
        }, dependencies()),
        { statusCode: 409, code: "callback_room_closed" }
    );
});

// ─── The target's references, read from the database (#1376) ────────────────

const ROOMS = new Map([
    [88, { id: 88, session_id: 10, phase_id: 2, group_id: 3, closed_at: null }],
    [89, { id: 89, session_id: 11, phase_id: 7, group_id: 4, closed_at: null }],
    [90, { id: 90, session_id: 10, phase_id: 2, group_id: 5, closed_at: "2026-12-21T10:00:00Z" }],
]);
const ITEMS = new Map([[501, { id: 501, session_id: 10, phase_id: 2 }]]);
const RESPONSES = new Map([
    [9001, { id: 9001, item_instance_id: 501, user_id: 77, session_id: 10, phase_id: 2 }],
]);

function references({ fail = false } = {}) {
    const reads = [];
    const read = (table, rows) => async id => {
        reads.push([table, id]);
        if (fail) {
            throw new Error("database unavailable");
        }
        return rows.get(id) ?? null;
    };
    return {
        reads,
        loadReferences: {
            loadChatRoom:     read("chat_rooms", ROOMS),
            loadItemInstance: read("item_instances", ITEMS),
            loadResponse:     read("responses", RESPONSES),
        },
    };
}

test("resolveCallbackTargetReferences: a chat room gives its session, phase and group", async () => {
    const { loadReferences, reads } = references();

    assert.deepEqual(
        await resolveCallbackTargetReferences({ chatRoomId: 88 }, { serviceId: "svc", loadReferences }),
        { chatRoomId: 88, sessionId: 10, phaseId: 2, groupId: 3 }
    );
    assert.deepEqual(reads, [["chat_rooms", 88]]);
    assert.equal((await resolveCallbackTargetReferences({ chatRoomId: 90 },
        { serviceId: "svc", loadReferences })).chatRoomClosed, true);
});

test("resolveCallbackTargetReferences: a response gives its item instance, author, session and phase", async () => {
    const { loadReferences } = references();

    assert.deepEqual(
        await resolveCallbackTargetReferences(
            { sessionId: 10, phaseId: 2, userId: 77, responseId: 9001, itemInstanceId: 501 },
            { serviceId: "svc", loadReferences }
        ),
        { sessionId: 10, phaseId: 2, userId: 77, responseId: 9001, itemInstanceId: 501 }
    );
    assert.deepEqual(
        await resolveCallbackTargetReferences({ itemInstanceId: 501 }, { serviceId: "svc", loadReferences }),
        { itemInstanceId: 501, sessionId: 10, phaseId: 2 }
    );
});

test("resolveCallbackTargetReferences: a room, item or response of another session is refused", async () => {
    const { loadReferences } = references();
    for (const target of [
        { chatRoomId: 89, sessionId: 10 },
        { chatRoomId: 88, phaseId: 7 },
        { chatRoomId: 88, groupId: 4 },
        { itemInstanceId: 501, sessionId: 11 },
        { responseId: 9001, userId: 78 },
        { responseId: 9001, itemInstanceId: 502 },
        // Two references that disagree with each other.
        { chatRoomId: 89, itemInstanceId: 501 },
    ]) {
        await assert.rejects(
            resolveCallbackTargetReferences(target, { serviceId: "svc", loadReferences }),
            { statusCode: 409, code: "callback_reference_mismatch" },
            JSON.stringify(target)
        );
    }
});

test("resolveCallbackTargetReferences: an unknown reference is refused, a failed read is a 503", async () => {
    for (const target of [{ chatRoomId: 999 }, { itemInstanceId: 999 }, { responseId: 999 }]) {
        await assert.rejects(
            resolveCallbackTargetReferences(target, { serviceId: "svc", ...references() }),
            { statusCode: 409, code: "callback_reference_unknown" },
            JSON.stringify(target)
        );
    }
    const originalError = console.error;
    console.error = () => {};
    try {
        await assert.rejects(
            resolveCallbackTargetReferences({ chatRoomId: 88 },
                { serviceId: "svc", ...references({ fail: true }) }),
            { statusCode: 503, code: "callback_lookup_failed" }
        );
    } finally {
        console.error = originalError;
    }
});

test("resolveCallbackTargetReferences: a target without references is returned as it is", async () => {
    const { loadReferences, reads } = references();
    assert.equal(await resolveCallbackTargetReferences(null, { serviceId: "svc", loadReferences }), null);
    assert.deepEqual(
        await resolveCallbackTargetReferences({ sessionId: 10, phaseId: 2, userId: 5 },
            { serviceId: "svc", loadReferences }),
        { sessionId: 10, phaseId: 2, userId: 5 }
    );
    assert.deepEqual(reads, []);
});

test("createCallbackReferenceLoader: one query per reference", async () => {
    const calls = [];
    const loader = createCallbackReferenceLoader({
        getDb: async () => ({
            async query(sql, params) {
                calls.push({ sql, params });
                return { rows: [] };
            },
        }),
    });

    assert.equal(await loader.loadChatRoom(88), null);
    await loader.loadItemInstance(501);
    await loader.loadResponse(9001);

    assert.deepEqual(calls, [
        { sql: CALLBACK_CHAT_ROOM_SQL, params: [88] },
        { sql: CALLBACK_ITEM_INSTANCE_SQL, params: [501] },
        { sql: CALLBACK_RESPONSE_SQL, params: [9001] },
    ]);
    assert.match(normalize(CALLBACK_RESPONSE_SQL),
        /FROM responses AS r INNER JOIN item_instances AS ii ON ii\.id = r\.item_instance_id/u);
});

test("resolveCallbackDestination: a target field the adapter names is required", async () => {
    for (const target of [
        null,
        { sessionId: 10 },
        { sessionId: 10, phaseId: 2, groupId: null },
        { sessionId: 10, phaseId: 2, questionId: 1, userId: null },
    ]) {
        await assert.rejects(
            resolveCallbackDestination({ service: SERVICE, target }, dependencies()),
            { statusCode: 409, code: "callback_without_job" },
            JSON.stringify(target)
        );
    }
});

test("resolveCallbackDestination: a user who does not take part is refused", async () => {
    await assert.rejects(
        resolveCallbackDestination({
            service: SERVICE,
            target:  { sessionId: 10, phaseId: 2, questionId: 4, userId: 5 },
        }, dependencies({
            loadPhaseState: async () => ({
                current_stage: 2, status: 2, launched: true, group_exists: false, user_participates: false,
            }),
        })),
        { statusCode: 409, code: "callback_user_unknown" }
    );
});

test("resolveCallbackDestination: the pinned version must allow the adapter", async () => {
    await assert.rejects(
        resolveCallbackDestination({
            service: SERVICE,
            target:  { sessionId: 10, phaseId: 2, groupId: 3 },
        }, dependencies({ isAllowedByPolicy: () => false })),
        { statusCode: 409, code: "callback_not_allowed" }
    );
});
