// The dashboard's state follows corrections and restarts (epic #1414,
// #1423, wave 4 contract 26): `onItemsCorrected` and a restart's
// `onPhaseTransition` read the activity again, and a restart sends the phase
// clock's `startedAt` as `expectedStartedAt`.
/* global console */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ActivityStateService } from "../activity-state.service.js";

const SESSION_ID = 10;
const LOCAL_NOW = Date.parse("2026-12-24T12:00:00.000Z");
const STARTED_AT = "2026-12-24T11:55:00.000Z";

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
        onReconnect: () => () => {},
        fire(name, payload) {
            return Promise.all([...(handlers[name] || [])].map(handler => handler(payload)));
        },
    };
}

function clockBody(overrides = {}) {
    return {
        sessionId: SESSION_ID, timeMode: "soft", finished: false, phaseId: 41, phaseNumber: 2,
        startedAt: STARTED_AT, endsAt: null, isLastPhase: false, serverNow: "2026-12-24T12:00:00.000Z",
        ...overrides,
    };
}

function createService({ clock = clockBody(), postError = null } = {}) {
    const server = { clock, postError, currentPhase: { id: 41, number: 2 } };
    const requests = [];
    const posts = [];
    const $http = {
        get: async (url) => {
            requests.push(url);
            if (url.endsWith("/descriptor")) {
                return { data: { descriptor: { status: "in_progress", currentPhase: server.currentPhase,
                    design: { phases: [] } } } };
            }
            if (url.endsWith("/phases")) {
                return { data: { phases: [{ id: 40, number: 1 }, server.currentPhase] } };
            }
            if (url.endsWith("/clock")) {
                return { data: server.clock };
            }
            return { data: { phases: [] } };
        },
        post: async (url, body) => {
            posts.push([url, body]);
            if (server.postError) {
                throw server.postError;
            }
            return { status: 200, data: { status: "ok" } };
        },
    };
    const socket = fakeTeacherSocket();
    const service = ActivityStateService($http, socket, () => LOCAL_NOW);
    service.activityStates[SESSION_ID] = {
        descriptor: { status: "in_progress", currentPhase: { id: 41, number: 2 } },
    };
    service.startChatRefreshWatchdog = () => {};
    const notified = [];
    ["onPhaseTransition", "onItemsCorrected"]
        .forEach(name => service.registerListener(name, data => notified.push([name, data])));
    return { service, server, socket, requests, posts, notified };
}

function subscribe(context) {
    const originalLog = console.log;
    console.log = () => {};
    try {
        return context.service.subscribeToActivityEvents(SESSION_ID);
    } finally {
        console.log = originalLog;
    }
}

const READS = [
    `/activities/${SESSION_ID}/phases`,
    `/activities/${SESSION_ID}/descriptor`,
    `/activities/${SESSION_ID}/responses`,
];

describe("ActivityStateService corrections (#1423)", () => {
    it("reads the activity again on onItemsCorrected and tells the dashboard", async () => {
        const context = createService();
        subscribe(context);

        await context.socket.fire("onItemsCorrected", { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2,
            items: [{ itemInstanceId: 100, revision: 2 }], instructionsCorrected: false });
        await context.service.handleItemsCorrected(SESSION_ID, { sessionId: 0 });

        assert.deepEqual(context.requests, READS);
        assert.deepEqual(context.notified, [["onItemsCorrected", {
            sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2,
            items: [{ itemInstanceId: 100, revision: 2 }], instructionsCorrected: false,
        }]]);
        assert.ok(context.service.activityStates[SESSION_ID].descriptor.design,
            "the corrected snapshot comes with the descriptor");
    });

    it("ignores another activity's correction", async () => {
        const context = createService();
        await context.service.handleItemsCorrected(SESSION_ID, { sessionId: 11, phaseId: 41 });
        assert.deepEqual(context.requests, []);
        assert.deepEqual(context.notified, []);
    });

    it("reads the activity again on a restart of the current phase", async () => {
        const context = createService();
        subscribe(context);

        await context.socket.fire("onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: "restart" });
        await context.service.handlePhaseTransition(SESSION_ID, { sessionId: 0 });

        assert.deepEqual(context.requests, READS);
        assert.deepEqual(context.notified, [["onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: "restart" }]]);
    });

    it("restarts with the clock's startedAt as expectedStartedAt and follows the restart", async () => {
        const context = createService();
        context.service.acceptPhaseClock(SESSION_ID, clockBody());

        const outcome = await context.service.restartPhase(SESSION_ID, 41, { reason: "Wrong case" });

        assert.equal(outcome.ok, true);
        assert.deepEqual(context.posts, [[`/activities/${SESSION_ID}/phases/41/restart`,
            { reason: "Wrong case", expectedStartedAt: STARTED_AT }]]);
        assert.deepEqual(context.requests, [...READS, `/activities/${SESSION_ID}/clock`]);
        assert.deepEqual(context.notified, [["onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: "restart" }]]);
    });

    it("reads the clock first when it does not describe the phase", async () => {
        const context = createService();
        await context.service.restartPhase(SESSION_ID, 41);
        assert.equal(context.requests[0], `/activities/${SESSION_ID}/clock`);
        assert.equal(context.posts[0][1].expectedStartedAt, STARTED_AT);
    });

    it("sends nothing without a clock for the phase", async () => {
        const context = createService({ clock: clockBody({ phaseId: 40 }) });
        const outcome = await context.service.restartPhase(SESSION_ID, 41);
        assert.deepEqual(outcome, { ok: false, status: 0, code: "NO_PHASE_CLOCK", data: null });
        assert.deepEqual(context.posts, []);
    });

    it("reads the phase again when another restart came first (409 PHASE_RESTARTED)", async () => {
        const context = createService({ postError: { status: 409,
            data: { code: "PHASE_RESTARTED", startedAt: "2026-12-24T11:59:00.000Z" } } });
        context.service.acceptPhaseClock(SESSION_ID, clockBody());

        const outcome = await context.service.restartPhase(SESSION_ID, 41);

        assert.deepEqual([outcome.ok, outcome.status, outcome.code], [false, 409, "PHASE_RESTARTED"]);
        assert.deepEqual(context.requests, [...READS, `/activities/${SESSION_ID}/clock`]);
        assert.equal(context.notified[0][1].reason, "restart");
    });

    it("follows the activity as after a reconnect when it moved on meanwhile", async () => {
        const context = createService({ postError: { status: 409, data: { code: "PHASE_NOT_CURRENT" } } });
        context.service.acceptPhaseClock(SESSION_ID, clockBody());
        context.server.currentPhase = { id: 42, number: 3 };

        await context.service.restartPhase(SESSION_ID, 41);

        assert.deepEqual(context.notified, [["onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: null }]]);
    });

    it("follows a correction this dashboard made without waiting for the socket", async () => {
        const context = createService();
        await context.service.followCorrection(SESSION_ID, { phaseId: null, phaseNumber: 3 });
        assert.deepEqual(context.requests, READS);
        assert.deepEqual(context.notified, [["onItemsCorrected", { sessionId: SESSION_ID, phaseId: null,
            phaseNumber: 3, items: [], instructionsCorrected: false }]]);
    });
});
