// Participants' composing signals on their way to AI services (epic #601,
// #655): coalesced per participant and chat room (#1373), with a fake clock,
// and dispatched through the ephemeral hook, as v2 contexts, only to the
// phase's services.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    createParticipantActivityCoalescer,
    createParticipantActivityForwarder,
} from "../participant-activity-helper.js";
import { createComposingSignalCounters } from "../composing-signal-counters.js";

const WRITER = Object.freeze({ userId: 44, chatRoomId: 88 });

function composing(participant = WRITER) {
    return { ...participant, kind: "composing" };
}

function stopped(participant = WRITER) {
    return { ...participant, kind: "stopped" };
}

describe("createParticipantActivityCoalescer", () => {
    it("forwards the first composing, then at most one every 12 s", () => {
        let clock = 1000;
        const coalescer = createParticipantActivityCoalescer({ now: () => clock });

        const forwardedAt = [];
        // The client sends `composing` every 5 s while edits continue, and a
        // tampered client may send one every second.
        for (let second = 0; second <= 40; second += 1) {
            clock = 1000 + second * 1000;
            if (coalescer.shouldForward(composing())) {
                forwardedAt.push(second);
            }
        }
        assert.deepEqual(forwardedAt, [0, 12, 24, 36]);
    });

    it("forwards a stopped once, and only after a forwarded composing", () => {
        let clock = 0;
        const coalescer = createParticipantActivityCoalescer({ now: () => clock });

        assert.equal(coalescer.shouldForward(stopped()), false, "no composing yet");
        assert.equal(coalescer.shouldForward(composing()), true);
        clock = 3000;
        assert.equal(coalescer.shouldForward(composing()), false);
        assert.equal(coalescer.shouldForward(stopped()), true);
        assert.equal(coalescer.shouldForward(stopped()), false, "once");

        clock = 4000;
        assert.equal(coalescer.shouldForward(composing()), true, "a composing after a stop is a first one");
    });

    it("keeps participants and rooms apart", () => {
        const coalescer = createParticipantActivityCoalescer({ now: () => 0 });
        assert.equal(coalescer.shouldForward(composing()), true);
        assert.equal(coalescer.shouldForward(composing({ ...WRITER, userId: 45 })), true);
        assert.equal(coalescer.shouldForward(composing({ ...WRITER, chatRoomId: 89 })), true);
        assert.equal(coalescer.shouldForward(composing()), false);
    });

    it("keeps one entry per room, whatever item or question a client names", () => {
        const coalescer = createParticipantActivityCoalescer({ now: () => 0 });
        assert.equal(coalescer.shouldForward(composing({ ...WRITER, questionId: 30 })), true);
        assert.equal(coalescer.shouldForward(composing({ ...WRITER, questionId: 31 })), false);
    });

    it("lets an entry expire 30 s after its last forwarded composing", () => {
        let clock = 0;
        const coalescer = createParticipantActivityCoalescer({ now: () => clock });
        coalescer.shouldForward(composing());

        clock = 30000;
        assert.equal(coalescer.shouldForward(stopped()), false, "the services no longer count the writer");

        coalescer.shouldForward(composing());
        clock = 61000;
        coalescer.shouldForward(composing({ ...WRITER, userId: 45 }));
        assert.equal(coalescer.size(), 1, "expired entries are swept");
    });

    it("forgets a participant", () => {
        const coalescer = createParticipantActivityCoalescer({ now: () => 0 });
        coalescer.shouldForward(composing());
        coalescer.forget(WRITER);
        assert.equal(coalescer.size(), 0);
        assert.equal(coalescer.shouldForward(stopped()), false);
        assert.equal(coalescer.shouldForward(composing()), true);
    });
});

const SIGNAL = Object.freeze({
    kind:       "composing",
    sessionId:  57,
    phaseId:    20,
    groupId:    9,
    chatRoomId: 88,
    userId:     44,
    receivedAt: 1762959845000,
});

function makeForwarder({
    enabledServiceIds = ["polyadic-agent"],
    dispatchError = null,
    loadError = null,
    outcomes = [],
} = {}) {
    let clock = 0;
    const counters = createComposingSignalCounters();
    const dispatches = [];
    const phaseReads = [];
    const errors = [];
    const forwarder = createParticipantActivityForwarder({
        coalescer:         createParticipantActivityCoalescer({ now: () => clock }),
        loadPhaseServices: async (phaseId) => {
            phaseReads.push(phaseId);
            if (loadError) {
                throw loadError;
            }
            return { enabledServiceIds, configurations: {} };
        },
        dispatchEphemeralHook: async (...args) => {
            dispatches.push(args);
            if (dispatchError) {
                throw dispatchError;
            }
            return outcomes;
        },
        logger: { error: (...args) => errors.push(args) },
        counters,
    });
    return {
        forwarder,
        counters,
        dispatches,
        phaseReads,
        errors,
        advance: (ms) => {
            clock += ms;
        },
    };
}

describe("createParticipantActivityForwarder", () => {
    it("dispatches a v2 participant-activity context to the phase's services", async () => {
        const { forwarder, dispatches, phaseReads } = makeForwarder({ enabledServiceIds: ["a", "b"] });

        await forwarder.forward(SIGNAL);

        assert.deepEqual(phaseReads, [20]);
        assert.deepEqual(dispatches, [[
            "participant-activity",
            {
                contextVersion: 2,
                kind:           "composing",
                sessionId:      57,
                phaseId:        20,
                groupId:        9,
                chatRoomId:     88,
                userId:         44,
                receivedAt:     "2025-11-12T15:04:05.000Z",
                ttlSeconds:     30,
            },
            { enabledServiceIds: ["a", "b"] },
        ]]);
        assert.ok(Object.isFrozen(dispatches[0][1]));
    });

    it("dispatches a context the ephemeral normalizer keeps whole", async () => {
        const { normalizeParticipantActivityContext } = await import(
            "../../services/external-service-ephemeral-hooks.js");
        const { forwarder, dispatches } = makeForwarder();

        await forwarder.forward(SIGNAL);

        const [[, context]] = dispatches;
        assert.deepEqual(normalizeParticipantActivityContext(context), context);
        assert.equal(Object.hasOwn(context, "questionId"), false);
    });

    it("logs a signal whose room cannot make a context, and dispatches nothing", async () => {
        const { forwarder, dispatches, errors, counters } = makeForwarder();
        await forwarder.forward({ ...SIGNAL, chatRoomId: null });
        assert.equal(dispatches.length, 0);
        assert.equal(errors.length, 1);
        assert.equal(counters.snapshot().forward_failed, 1);
    });

    it("dispatches nothing to a phase without services or with the session's services off", async () => {
        const { forwarder, dispatches, phaseReads } = makeForwarder({ enabledServiceIds: [] });
        await forwarder.forward(SIGNAL);
        assert.deepEqual(phaseReads, [20]);
        assert.equal(dispatches.length, 0);
    });

    it("coalesces before reading the phase's services", async () => {
        const { forwarder, dispatches, phaseReads, advance } = makeForwarder();

        await forwarder.forward(SIGNAL);
        advance(5000);
        await forwarder.forward(SIGNAL);
        advance(5000);
        await forwarder.forward(SIGNAL);
        advance(2000);
        await forwarder.forward(SIGNAL);
        await forwarder.forward({ ...SIGNAL, kind: "stopped" });
        await forwarder.forward({ ...SIGNAL, kind: "stopped" });

        assert.deepEqual(dispatches.map(([, context]) => context.kind), ["composing", "composing", "stopped"]);
        assert.equal(phaseReads.length, 3);
    });

    it("takes the coalescing decisions in call order, before any await", async () => {
        const { forwarder, dispatches } = makeForwarder();
        await Promise.all([
            forwarder.forward(SIGNAL),
            forwarder.forward(SIGNAL),
            forwarder.forward({ ...SIGNAL, kind: "stopped" }),
        ]);
        assert.deepEqual(dispatches.map(([, context]) => context.kind), ["composing", "stopped"]);
    });

    it("logs a failed read or dispatch with ids only, and never rejects", async () => {
        const failure = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
        for (const options of [{ loadError: failure }, { dispatchError: failure }]) {
            const { forwarder, errors } = makeForwarder(options);
            await forwarder.forward(SIGNAL);
            assert.equal(errors.length, 1);
            const [, details] = errors[0];
            assert.deepEqual(Object.keys(details).sort(), ["error", "groupId", "phaseId", "sessionId"]);
            assert.equal(details.error.code, "ECONNREFUSED");
        }
    });

    it("forgets a participant, so their next composing is a first one", async () => {
        const { forwarder, dispatches } = makeForwarder();
        await forwarder.forward(SIGNAL);
        forwarder.forget(WRITER);
        await forwarder.forward(SIGNAL);
        assert.equal(dispatches.length, 2);
    });

    describe("counts", () => {
        it("the registry's outcome per service, and nothing for the other counters", async () => {
            const { forwarder, counters, advance } = makeForwarder({
                enabledServiceIds: ["a", "b"],
                outcomes:          [{ serviceId: "a", status: "delivered" }, { serviceId: "b", status: "failed" }],
            });
            await forwarder.forward(SIGNAL);
            advance(12000);
            await forwarder.forward(SIGNAL);

            const { services, ...signals } = counters.snapshot();
            assert.deepEqual(services, {
                a: { delivered: 2, rejected: 0, sent: 0, not_running: 0, invalid: 0, failed: 0, skipped: 0 },
                b: { delivered: 0, rejected: 2, sent: 0, not_running: 0, invalid: 0, failed: 0, skipped: 0 },
            });
            assert.ok(Object.values(signals).every(count => count === 0));
        });

        it("signals coalesced away", async () => {
            const { forwarder, counters, advance } = makeForwarder({
                outcomes: [{ serviceId: "polyadic-agent", status: "delivered" }],
            });
            await forwarder.forward(SIGNAL);
            advance(5000);
            await forwarder.forward(SIGNAL);
            await forwarder.forward({ ...SIGNAL, kind: "stopped" });
            await forwarder.forward({ ...SIGNAL, kind: "stopped" });

            const snapshot = counters.snapshot();
            assert.equal(snapshot.coalesced, 2);
            assert.equal(snapshot.services["polyadic-agent"].delivered, 2);
        });

        it("a phase without services, and services no subscription or policy lets through", async () => {
            const none = makeForwarder({ enabledServiceIds: [] });
            await none.forwarder.forward(SIGNAL);
            assert.equal(none.counters.snapshot().no_services, 1);
            assert.equal(none.counters.snapshot().gated, 0);

            const gated = makeForwarder({ outcomes: [] });
            await gated.forwarder.forward(SIGNAL);
            assert.equal(gated.counters.snapshot().gated, 1);
            assert.equal(gated.counters.snapshot().no_services, 0);
            assert.deepEqual(gated.counters.snapshot().services, {});
        });

        it("a failed read or dispatch", async () => {
            const failure = new Error("connect ECONNREFUSED");
            for (const options of [{ loadError: failure }, { dispatchError: failure }]) {
                const { forwarder, counters } = makeForwarder(options);
                await forwarder.forward(SIGNAL);
                assert.equal(counters.snapshot().forward_failed, 1);
                assert.equal(counters.snapshot().gated, 0);
            }
        });
    });
});
