import assert from "node:assert/strict";
import test from "node:test";
import { dispatchPhaseHook } from "../external-service-dispatch.js";

function fakeRegistry() {
    const calls = [];
    return {
        calls,
        dispatchHook: async (hookName, context, options) => {
            calls.push({ hookName, context, options });
            return [{ status: "fulfilled" }];
        },
    };
}

test("dispatchPhaseHook: passes enabled services and their configurations (#734)", async () => {
    const registry = fakeRegistry();
    const loaded = [];
    const built = [];
    const loadPhaseExternalServices = async (phaseId) => {
        loaded.push(phaseId);
        return {
            enabledServiceIds: ["polyadic-devils-advocate"],
            configurations:    { "polyadic-devils-advocate": { llm_tier: "advanced" } },
            locale:            "en_US",
        };
    };
    const ids = { sessionId: 3, phaseId: 12, startedPhaseId: 12, endedPhaseId: null };
    const v2Context = Object.freeze({ contextVersion: 2, sessionId: 3, phaseId: 12, phaseKey: "k" });

    const outcomes = await dispatchPhaseHook("phase-started", ids, {
        registry,
        loadPhaseExternalServices,
        // The phase hooks' v2 context is built from the ids (#1376).
        buildPhaseHookContext: async (hookName, context) => {
            built.push([hookName, context]);
            return v2Context;
        },
    });

    assert.deepEqual(loaded, [12]);
    assert.deepEqual(built, [["phase-started", ids]]);
    assert.deepEqual(outcomes, [{ status: "fulfilled" }]);
    assert.deepEqual(registry.calls, [{
        hookName: "phase-started",
        context:  { ...v2Context, locale: "en_US" },
        options:  {
            enabledServiceIds:     ["polyadic-devils-advocate"],
            serviceConfigurations: { "polyadic-devils-advocate": { llm_tier: "advanced" } },
        },
    }]);
});

test("dispatchPhaseHook: a context the caller built is passed as it is (#1376)", async () => {
    const registry = fakeRegistry();
    const context = { contextVersion: 2, sessionId: 3, phaseId: 12, responseId: 9 };

    await dispatchPhaseHook("student-response-submitted", context, {
        registry,
        loadPhaseExternalServices: async () => ({ enabledServiceIds: ["tutor"], configurations: {} }),
        buildPhaseHookContext:     async () => assert.fail("only phase hooks are built here"),
    });

    assert.equal(registry.calls[0].context, context);
});

test("dispatchPhaseHook: a phase hook whose context cannot be built reaches no service", async () => {
    const registry = fakeRegistry();
    const loadPhaseExternalServices = async () => ({ enabledServiceIds: ["svc"], configurations: {} });
    const buildPhaseHookContext = async () => { throw new TypeError("no phase key"); };
    const originalError = console.error;
    console.error = () => {};
    try {
        await assert.rejects(dispatchPhaseHook("phase-started", { sessionId: 3, phaseId: 12 }, {
            registry, loadPhaseExternalServices, buildPhaseHookContext,
        }), TypeError);
        // phase-ended still closes the phase's room jobs (#833).
        await dispatchPhaseHook("phase-ended", { sessionId: 3, phaseId: 12 }, {
            registry, loadPhaseExternalServices, buildPhaseHookContext,
        });
    } finally {
        console.error = originalError;
    }

    assert.deepEqual(registry.calls, [{
        hookName: "phase-ended",
        context:  { sessionId: 3, phaseId: 12 },
        options:  { enabledServiceIds: [], serviceConfigurations: {} },
    }]);
});

test("dispatchPhaseHook: does nothing when the phase enables no service", async () => {
    const registry = fakeRegistry();

    const outcomes = await dispatchPhaseHook("chat-message-received", { phaseId: 4 }, {
        registry,
        loadPhaseExternalServices: async () => ({ enabledServiceIds: [], configurations: {} }),
    });

    assert.deepEqual(outcomes, []);
    assert.equal(registry.calls.length, 0);
});

test("dispatchPhaseHook: phase-ended always reaches the registry, which closes room jobs (#833)", async () => {
    const registry = fakeRegistry();
    const originalError = console.error;
    console.error = () => {};
    try {
        await dispatchPhaseHook("phase-ended", { sessionId: 3, phaseId: 4 }, {
            registry,
            loadPhaseExternalServices: async () => ({ enabledServiceIds: [], configurations: {} }),
        });
        await dispatchPhaseHook("phase-ended", { sessionId: 3, phaseId: 5 }, {
            registry,
            loadPhaseExternalServices: async () => { throw new Error("database unavailable"); },
        });
    } finally {
        console.error = originalError;
    }

    assert.deepEqual(registry.calls.map(call => [call.hookName, call.context.phaseId,
        call.options.enabledServiceIds]), [["phase-ended", 4, []], ["phase-ended", 5, []]]);
});
