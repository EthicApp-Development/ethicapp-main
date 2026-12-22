import assert from "node:assert/strict";
import test from "node:test";
import { ExternalServicesRegistry } from "../external-services.service.js";

// publishGroupChatMessage() stores an agent message in the room it names
// (#1376) or the room of its phase and group (#1373), with the callback
// result it came from (#947), with fakes for the room lookups, the chat store
// and the agent upsert.

const SERVICE_ID = "svc-chat-agent";
const RESULT_ID = "6f1c2a4e-8b3d-4c5e-9f70-1a2b3c4d5e6f";

const OPEN_ROOM = Object.freeze({ id: 88, sessionId: 11, phaseId: 22, groupId: 301, closed: false });

function createRegistry({ room = OPEN_ROOM } = {}) {
    const savedMessages = [];
    const roomLookups = [];
    const registry = new ExternalServicesRegistry({
        jobsService:     {},
        roomJobsService: {},
        resolveChatRoom: async (phaseId, groupId) => {
            roomLookups.push([phaseId, groupId]);
            return room;
        },
        loadChatRoom: async chatRoomId => {
            roomLookups.push([chatRoomId]);
            return room && room.id === chatRoomId ? room : null;
        },
        saveChatMessage: async data => {
            savedMessages.push(data);
            return {
                id:                         savedMessages.length,
                chat_room_id:               data.chatRoomId,
                item_instance_id:           null,
                user_id:                    null,
                external_agent_id:          data.externalAgentId,
                content:                    data.content,
                content_type:               "text/plain",
                created_at:                 "2026-11-02T10:00:00.000Z",
                parent_id:                  data.parentId,
                external_service_result_id: data.externalServiceResultId,
            };
        },
    });
    registry.getOrCreateExternalAgent = async ({ serviceId, displayName }) => ({
        id:          9,
        serviceId,
        displayName: displayName ?? serviceId,
    });
    return { registry, savedMessages, roomLookups };
}

const basePayload = {
    sessionId:        11,
    phaseId:          22,
    groupId:          301,
    agentDisplayName: "ConversationGuide",
    content:          "Which tradeoff matters most here?",
};

test("publishGroupChatMessage stores the result id the adapter passes", async () => {
    const { registry, savedMessages } = createRegistry();

    const published = await registry.publishGroupChatMessage(SERVICE_ID, {
        ...basePayload,
        resultId: RESULT_ID,
    });

    assert.equal(savedMessages.length, 1);
    assert.deepEqual(savedMessages[0], {
        chatRoomId:              88,
        userId:                  null,
        externalAgentId:         9,
        externalServiceResultId: RESULT_ID,
        parentId:                null,
        content:                 "Which tradeoff matters most here?",
    });
    assert.equal(published.savedMessage.external_service_result_id, RESULT_ID);
    assert.equal(published.notificationPayload.author_name, "ConversationGuide");
});

test("publishGroupChatMessage stores NULL when no result id is passed", async () => {
    const { registry, savedMessages } = createRegistry();

    const published = await registry.publishGroupChatMessage(SERVICE_ID, basePayload);

    assert.equal(savedMessages.length, 1);
    assert.equal(savedMessages[0].externalServiceResultId, null);
    assert.ok(published.savedMessage);
});

test("publishGroupChatMessage normalizes the result id and drops one that is not a uuid", async () => {
    const { registry, savedMessages } = createRegistry();
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = message => warnings.push(message);

    try {
        await registry.publishGroupChatMessage(SERVICE_ID, {
            ...basePayload,
            resultId: ` ${RESULT_ID.toUpperCase()} `,
        });
        await registry.publishGroupChatMessage(SERVICE_ID, {
            ...basePayload,
            resultId: "not-a-uuid",
        });
        await registry.publishGroupChatMessage(SERVICE_ID, {
            ...basePayload,
            resultId: 42,
        });
    } finally {
        console.warn = originalWarn;
    }

    // An invalid link never costs the message: it is saved without one.
    assert.deepEqual(
        savedMessages.map(message => message.externalServiceResultId),
        [RESULT_ID, null, null]
    );
    assert.equal(warnings.filter(message => message.includes("invalid result id")).length, 2);
});

test("publishGroupChatMessage saves nothing for an incomplete payload, result id or not", async () => {
    const { registry, savedMessages } = createRegistry();
    const originalWarn = console.warn;
    console.warn = () => {};

    try {
        const published = await registry.publishGroupChatMessage(SERVICE_ID, {
            ...basePayload,
            content:  "  ",
            resultId: RESULT_ID,
        });
        assert.equal(published, null);
    } finally {
        console.warn = originalWarn;
    }

    assert.equal(savedMessages.length, 0);
});

// The per-message author name (#1026, epic #1025): the live notification shows
// it, while the agent row keeps the canonical name.
test("publishGroupChatMessage notifies the message's author name and keeps the agent row's", async () => {
    const { registry } = createRegistry();
    const agents = [];
    const getOrCreate = registry.getOrCreateExternalAgent;
    registry.getOrCreateExternalAgent = async input => {
        agents.push(input);
        return getOrCreate(input);
    };

    const published = await registry.publishGroupChatMessage(SERVICE_ID, {
        ...basePayload,
        authorName: "  agente  ",
        resultId:   RESULT_ID,
    });

    assert.deepEqual(agents, [{ serviceId: SERVICE_ID, displayName: "ConversationGuide" }]);
    assert.equal(published.notificationPayload.author_name, "agente");
    assert.equal(published.notificationPayload.external_agent_id, 9);
});

test("publishGroupChatMessage falls back to the agent row's name without a usable author name", async () => {
    for (const authorName of [undefined, null, "", "   ", 42, { name: "x" }]) {
        const { registry } = createRegistry();

        const published = await registry.publishGroupChatMessage(SERVICE_ID, { ...basePayload, authorName });

        assert.equal(published.notificationPayload.author_name, "ConversationGuide", String(authorName));
    }
});

test("publishGroupChatMessage cuts a long author name to 80 characters", async () => {
    const { registry } = createRegistry();

    const published = await registry.publishGroupChatMessage(SERVICE_ID, {
        ...basePayload,
        authorName: "ñ".repeat(100),
    });

    assert.equal(published.notificationPayload.author_name, "ñ".repeat(80));
});

test("publishGroupChatMessage resolves the room of the payload's phase and group", async () => {
    const { registry, roomLookups } = createRegistry();

    const published = await registry.publishGroupChatMessage(SERVICE_ID, basePayload);

    assert.deepEqual(roomLookups, [[22, 301]]);
    assert.equal(published.notificationPayload.chatRoomId, 88);
    assert.equal(published.notificationPayload.groupId, 301);
    assert.equal(published.notificationPayload.phaseId, 22);
    assert.equal(Object.hasOwn(published.notificationPayload, "questionId"), false, "no v1 question (#1380)");
    assert.equal(published.notificationPayload.content_type, "text/plain");
});

test("publishGroupChatMessage saves the message in the chat room it names (#1376)", async () => {
    const { registry, savedMessages, roomLookups } = createRegistry();

    const published = await registry.publishGroupChatMessage(SERVICE_ID, {
        chatRoomId:       88,
        agentDisplayName: "ConversationGuide",
        content:          "Hello room.",
        resultId:         RESULT_ID,
        questionId:       701,
    });

    assert.deepEqual(roomLookups, [[88]], "read by id, not by phase and group");
    assert.equal(savedMessages[0].chatRoomId, 88);
    assert.equal(savedMessages[0].externalAgentId, 9);
    assert.equal(savedMessages[0].userId, null);
    assert.equal(savedMessages[0].externalServiceResultId, RESULT_ID);
    assert.deepEqual(
        [published.notificationPayload.phaseId, published.notificationPayload.groupId],
        [22, 301]
    );
    assert.equal(Object.hasOwn(published.notificationPayload, "questionId"), false);
});

test("publishGroupChatMessage refuses a room that is not the payload's phase, group or session", async () => {
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        for (const payload of [
            { chatRoomId: 88, phaseId: 23 },
            { chatRoomId: 88, groupId: 302 },
            { chatRoomId: 88, sessionId: 12 },
            { chatRoomId: 89 },
        ]) {
            const { registry, savedMessages } = createRegistry();
            assert.equal(await registry.publishGroupChatMessage(SERVICE_ID, {
                content: "Hello", ...payload,
            }), null, JSON.stringify(payload));
            assert.equal(savedMessages.length, 0);
        }
    } finally {
        console.warn = originalWarn;
    }
});

test("publishGroupChatMessage saves nothing without an open room or for another session", async () => {
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        for (const [room, payload] of [
            [null, basePayload],
            [{ ...OPEN_ROOM, closed: true }, basePayload],
            [OPEN_ROOM, { ...basePayload, sessionId: 12 }],
        ]) {
            const { registry, savedMessages } = createRegistry({ room });
            assert.equal(await registry.publishGroupChatMessage(SERVICE_ID, payload), null);
            assert.equal(savedMessages.length, 0);
        }
    } finally {
        console.warn = originalWarn;
    }
});
