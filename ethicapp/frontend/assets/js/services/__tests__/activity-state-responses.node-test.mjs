// The dashboard's state keeps the responses of the generic model (#1378,
// epic #1364): `onResponseSubmitted` merges by item instance and participant
// for every item type, only for the activity's own phases, and the group's
// responses come with its chat room.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ActivityStateService } from "../activity-state.service.js";

const SESSION_ID = 10;

function fakeTeacherSocket() {
    const handlers = {};
    return {
        fromEvent(name) {
            return {
                subscribe({ next }) {
                    (handlers[name] ||= new Set()).add(next);
                    return { unsubscribe: () => handlers[name].delete(next) };
                },
            };
        },
        joinSession() {},
        leaveSession() {},
        fire: (name, payload) => Promise.all([...(handlers[name] || [])].map(handler => handler(payload))),
    };
}

function createService(answers = {}) {
    const requests = [];
    const $http = {
        get: async (url, config) => {
            requests.push(url);
            if (url in answers) {
                return typeof answers[url] === "function" ? answers[url](config) : { data: answers[url] };
            }
            return { data: {} };
        },
        post: async () => ({ data: {} }),
    };
    const socket = fakeTeacherSocket();
    const service = ActivityStateService($http, socket, () => 0);
    return { service, socket, requests };
}

function notice(overrides = {}) {
    return {
        itemInstanceId: 80, itemKey: "k80", userId: 5, groupId: null, body: { value: 3 },
        iteration: 1, submittedAt: "2026-12-22T10:00:00.000Z", phaseId: 40, ...overrides,
    };
}

describe("ActivityStateService and onResponseSubmitted (#1378)", () => {
    function subscribed() {
        const context = createService();
        const { service } = context;
        service.activityStates[SESSION_ID] = {
            phases:    [{ id: 40, number: 1 }, { id: 41, number: 2 }],
            responses: [{ phaseId: 40, phaseNumber: 1, responses: [] }],
        };
        service.subscribeToActivityEvents(SESSION_ID);
        const notified = [];
        service.registerListener("onResponseSubmitted", data => notified.push(data.response));
        return { ...context, notified };
    }

    it("merges a response of any item type by item instance and participant", async () => {
        const { service, socket, notified } = subscribed();
        await socket.fire("onResponseSubmitted", notice());
        await socket.fire("onResponseSubmitted", notice({ iteration: 2, body: { value: 6 } }));
        await socket.fire("onResponseSubmitted", notice({ itemInstanceId: 91, phaseId: 41,
            body: { order: ["a", "b"] } }));

        const phases = service.activityStates[SESSION_ID].responses;
        assert.deepEqual(phases[0].responses.map(response => [response.itemInstanceId,
            response.iteration, response.body]), [[80, 2, { value: 6 }]]);
        assert.deepEqual([phases[1].phaseId, phases[1].phaseNumber, phases[1].responses.length],
            [41, 2, 1]);
        assert.equal(notified.length, 3);
        service.subscriptionsMap.get(SESSION_ID).unsubscribeAll();
    });

    it("ignores a response of another activity's phase or without its ids", async () => {
        const { service, socket, notified } = subscribed();
        const originalDebug = console.debug;
        console.debug = () => {};
        try {
            await socket.fire("onResponseSubmitted", notice({ phaseId: 99 }));
            await socket.fire("onResponseSubmitted", { type: "semantic_differential", uid: 5,
                did: 80, sel: 3, phaseId: 40 });
        } finally {
            console.debug = originalDebug;
        }
        assert.deepEqual(service.activityStates[SESSION_ID].responses[0].responses, []);
        assert.equal(notified.length, 0);
        service.subscriptionsMap.get(SESSION_ID).unsubscribeAll();
    });
});

describe("ActivityStateService.getGroupResponses (#1378)", () => {
    it("gives the group's responses and its chat room", async () => {
        const { service } = createService({
            "/groups/7/responses": (config) => {
                assert.deepEqual(config, { params: { phase_id: 41 } });
                return { data: { chatRoomId: 88, responses: [{ itemInstanceId: 80, userId: 5 }] } };
            },
        });
        assert.deepEqual(await service.getGroupResponses(7, 41),
            { responses: [{ itemInstanceId: 80, userId: 5 }], chatRoomId: 88 });
    });

    it("gives no room when the group has none, and nothing on a failure", async () => {
        const { service } = createService({
            "/groups/7/responses": { chatRoomId: null, responses: [] },
            "/groups/8/responses": () => {
                throw Object.assign(new Error("gone"), { status: 404 });
            },
        });
        assert.deepEqual(await service.getGroupResponses(7, 41), { responses: [], chatRoomId: null });
        const originalError = console.error;
        console.error = () => {};
        try {
            assert.deepEqual(await service.getGroupResponses(8, 41), { responses: [], chatRoomId: null });
        } finally {
            console.error = originalError;
        }
    });
});
