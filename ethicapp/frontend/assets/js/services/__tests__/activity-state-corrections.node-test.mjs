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
    // `holdPost`, when set, is awaited before a POST answers.
    const server = { clock, postError, currentPhase: { id: 41, number: 2 }, status: "in_progress",
        holdPost: null };
    const requests = [];
    const posts = [];
    const $http = {
        get: async (url) => {
            requests.push(url);
            if (url.endsWith("/descriptor")) {
                return { data: { descriptor: { status: server.status, currentPhase: server.currentPhase,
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
            await server.holdPost;
            if (server.postError) {
                throw server.postError;
            }
            if (url.endsWith("/finish")) {
                server.status = "finished";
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

    it("sends the expectedStartedAt it is given, never one read at submit time", async () => {
        const context = createService();
        // The socket already moved the clock to a later start.
        context.service.acceptPhaseClock(SESSION_ID,
            clockBody({ startedAt: "2026-12-24T11:59:00.000Z" }));

        const outcome = await context.service.restartPhase(SESSION_ID, 41,
            { reason: "Wrong case", expectedStartedAt: STARTED_AT });

        assert.equal(outcome.ok, true);
        assert.deepEqual(context.posts, [[`/activities/${SESSION_ID}/phases/41/restart`,
            { reason: "Wrong case", expectedStartedAt: STARTED_AT }]]);
        assert.deepEqual(context.requests, [...READS, `/activities/${SESSION_ID}/clock`]);
        assert.deepEqual(context.notified, [["onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: "restart" }]]);
    });

    it("sends nothing without an expectedStartedAt", async () => {
        const context = createService();
        for (const expectedStartedAt of [undefined, null, "soon"]) {
            const outcome = await context.service.restartPhase(SESSION_ID, 41, { expectedStartedAt });
            assert.deepEqual(outcome, { ok: false, status: 0, code: "NO_PHASE_CLOCK", data: null });
        }
        assert.deepEqual(context.posts, []);
    });

    it("takes the expectation from the kept clock, reading it when it describes another phase", async () => {
        const kept = createService();
        kept.service.acceptPhaseClock(SESSION_ID, clockBody());
        assert.equal(await kept.service.restartExpectation(SESSION_ID, 41), STARTED_AT);
        assert.deepEqual(kept.requests, []);

        const read = createService();
        assert.equal(await read.service.restartExpectation(SESSION_ID, 41), STARTED_AT);
        assert.deepEqual(read.requests, [`/activities/${SESSION_ID}/clock`]);

        const none = createService({ clock: clockBody({ phaseId: 40 }) });
        assert.equal(await none.service.restartExpectation(SESSION_ID, 41), null);
    });

    it("reads the phase again when another restart came first (409 PHASE_RESTARTED)", async () => {
        const context = createService({ postError: { status: 409,
            data: { code: "PHASE_RESTARTED", startedAt: "2026-12-24T11:59:00.000Z" } } });

        const outcome = await context.service.restartPhase(SESSION_ID, 41,
            { expectedStartedAt: STARTED_AT });

        assert.deepEqual([outcome.ok, outcome.status, outcome.code], [false, 409, "PHASE_RESTARTED"]);
        assert.deepEqual(context.requests, [...READS, `/activities/${SESSION_ID}/clock`]);
        assert.equal(context.notified[0][1].reason, "restart");
    });

    it("follows the activity as after a reconnect when it moved on meanwhile", async () => {
        const context = createService({ postError: { status: 409, data: { code: "PHASE_NOT_CURRENT" } } });
        context.server.currentPhase = { id: 42, number: 3 };

        await context.service.restartPhase(SESSION_ID, 41, { expectedStartedAt: STARTED_AT });

        assert.deepEqual(context.notified, [["onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: null }]]);
    });

    it("reads the activity again after this dashboard finished it", async () => {
        const context = createService();
        const resynced = [];
        context.service.registerListener("onActivityResynced", data => resynced.push(data));

        await context.service.followActivityFinished(SESSION_ID);

        assert.deepEqual(context.requests, [...READS, `/activities/${SESSION_ID}/clock`]);
        assert.deepEqual(resynced, [{ sessionId: SESSION_ID }]);
    });

    it("follows a correction this dashboard made without waiting for the socket", async () => {
        const context = createService();
        await context.service.followCorrection(SESSION_ID, { phaseId: null, phaseNumber: 3 });
        assert.deepEqual(context.requests, READS);
        assert.deepEqual(context.notified, [["onItemsCorrected", { sessionId: SESSION_ID, phaseId: null,
            phaseNumber: 3, items: [], instructionsCorrected: false }]]);
    });
});

// Another dashboard's finish reaches this one through `onActivityFinished`
// (#1440); this dashboard's own finish reads the activity once.
describe("ActivityStateService finish (#1440)", () => {
    const FINISH_READS = [...READS, `/activities/${SESSION_ID}/clock`];

    function withResyncs(context) {
        const resynced = [];
        context.service.registerListener("onActivityResynced", data => resynced.push(data));
        return resynced;
    }

    function held(context) {
        let release;
        context.server.holdPost = new Promise((resolve) => {
            release = resolve;
        });
        return () => release();
    }

    it("reads the activity again on onActivityFinished for its session", async () => {
        const context = createService();
        const resynced = withResyncs(context);
        subscribe(context);
        context.server.status = "finished";

        await context.socket.fire("onActivityFinished",
            { sessionId: SESSION_ID, finishedAt: "2026-12-24T12:00:00.000Z" });

        assert.deepEqual(context.requests, FINISH_READS);
        assert.deepEqual(resynced, [{ sessionId: SESSION_ID }]);
        assert.equal(context.service.activityStates[SESSION_ID].descriptor.status, "finished");
    });

    it("ignores another activity's finish", async () => {
        const context = createService();
        const resynced = withResyncs(context);
        subscribe(context);

        await context.socket.fire("onActivityFinished",
            { sessionId: 11, finishedAt: "2026-12-24T12:00:00.000Z" });
        await context.service.handleActivityFinished(SESSION_ID, { finishedAt: null });

        assert.deepEqual(context.requests, []);
        assert.deepEqual(resynced, []);
    });

    it("reads a finish notice sent again only once", async () => {
        const context = createService();
        subscribe(context);
        context.server.status = "finished";
        const event = { sessionId: SESSION_ID, finishedAt: "2026-12-24T12:00:00.000Z" };

        await context.socket.fire("onActivityFinished", event);
        await context.socket.fire("onActivityFinished", event);

        assert.deepEqual(context.requests, FINISH_READS);
    });

    it("reads the activity once after its own finish, its notice arriving before the answer",
        async () => {
            const context = createService();
            const resynced = withResyncs(context);
            subscribe(context);
            const release = held(context);

            const finishing = context.service.finishActivity(SESSION_ID);
            await context.socket.fire("onActivityFinished",
                { sessionId: SESSION_ID, finishedAt: "2026-12-24T12:00:00.000Z" });
            release();
            await finishing;

            assert.deepEqual(context.posts, [[`/activities/${SESSION_ID}/finish`, undefined]]);
            assert.deepEqual(context.requests, FINISH_READS);
            assert.deepEqual(resynced, [{ sessionId: SESSION_ID }]);
        });

    it("reads the activity once after its own finish, its notice arriving after the read",
        async () => {
            const context = createService();
            subscribe(context);

            await context.service.finishActivity(SESSION_ID);
            await context.socket.fire("onActivityFinished",
                { sessionId: SESSION_ID, finishedAt: "2026-12-24T12:00:00.000Z" });

            assert.deepEqual(context.requests, FINISH_READS);
        });

    it("follows another dashboard's finish that arrived while its own finish failed", async () => {
        const context = createService({ postError: { status: 500 } });
        const resynced = withResyncs(context);
        subscribe(context);
        const release = held(context);

        const finishing = context.service.finishActivity(SESSION_ID);
        // Another dashboard finished the activity meanwhile.
        context.server.status = "finished";
        await context.socket.fire("onActivityFinished",
            { sessionId: SESSION_ID, finishedAt: "2026-12-24T12:00:00.000Z" });
        assert.deepEqual(context.requests, [], "held while its own finish runs");
        release();
        await assert.rejects(finishing);
        // Waits for the queued read; the activity already reads as finished.
        await context.service.followActivityFinished(SESSION_ID, { unlessKnown: true });

        assert.deepEqual(context.requests, FINISH_READS);
        assert.deepEqual(resynced, [{ sessionId: SESSION_ID }]);
    });
});
