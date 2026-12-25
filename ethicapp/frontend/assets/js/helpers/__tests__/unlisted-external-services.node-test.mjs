// The AI services a phase enables that the installation does not register
// (#1413, #1458): which ones the design editor lists, when it shows the
// section, and what removing one leaves in the phase. A registered service
// that is not usable now is not unlisted.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    removeExternalService,
    showsExternalServicesSection,
    unlistedServiceIds,
} from "../unlisted-external-services.js";

// The usable services (GET /external-services) and every registered id.
const CATALOG = Object.freeze([{ id: "argumentation-tutor" }]);
const REGISTERED = Object.freeze(["argumentation-tutor", "polyadic-agent"]);

function phaseWith(enabledServiceIds, configurations = {}) {
    return { key: "p1", externalServices: { enabledServiceIds, configurations } };
}

describe("unlistedServiceIds", () => {
    it("lists the enabled ids the installation does not register, in the phase's order", () => {
        const phase = phaseWith([
            "mock-chat-agent", "argumentation-tutor", "mock-ai-response-review",
        ]);

        assert.deepEqual(unlistedServiceIds(phase, REGISTERED),
            ["mock-chat-agent", "mock-ai-response-review"]);
    });

    it("lists nothing when every enabled service is registered", () => {
        const phase = phaseWith(["polyadic-agent", "argumentation-tutor"]);
        assert.deepEqual(unlistedServiceIds(phase, REGISTERED), []);
    });

    it("does not list a registered service that is not usable now (#1458)", () => {
        // polyadic-agent is registered but missing from the usable catalog.
        const phase = phaseWith(["polyadic-agent"]);
        assert.equal(CATALOG.some(service => service.id === "polyadic-agent"), false);
        assert.deepEqual(unlistedServiceIds(phase, REGISTERED), []);
    });

    it("lists every enabled id when the installation registers none", () => {
        const phase = phaseWith(["mock-chat-agent"]);
        assert.deepEqual(unlistedServiceIds(phase, []), ["mock-chat-agent"]);
    });

    it("lists nothing while the registered ids are unknown", () => {
        const phase = phaseWith(["mock-chat-agent"]);
        assert.deepEqual(unlistedServiceIds(phase, null), []);
        assert.deepEqual(unlistedServiceIds(phase, undefined), []);
    });

    it("skips repeats, blanks and values that are not ids", () => {
        const phase = phaseWith(["mock-chat-agent", "", null, 7, "mock-chat-agent"]);
        assert.deepEqual(unlistedServiceIds(phase, REGISTERED), ["mock-chat-agent"]);
    });

    it("lists nothing for a phase without services or with a malformed shape", () => {
        for (const phase of [{}, { externalServices: null }, phaseWith("x"), null]) {
            assert.deepEqual(unlistedServiceIds(phase, REGISTERED), [], JSON.stringify(phase));
        }
    });
});

describe("showsExternalServicesSection", () => {
    it("shows the section when the installation offers services", () => {
        assert.equal(showsExternalServicesSection(phaseWith([]), CATALOG, null), true);
    });

    it("shows the section for unlisted ids, even with an empty catalog", () => {
        assert.equal(
            showsExternalServicesSection(phaseWith(["mock-chat-agent"]), [], REGISTERED), true);
    });

    it("hides the section without services to offer or to remove", () => {
        assert.equal(showsExternalServicesSection(phaseWith([]), [], REGISTERED), false);
        assert.equal(showsExternalServicesSection(phaseWith(["mock-chat-agent"]), [], null), false);
        assert.equal(showsExternalServicesSection(phaseWith(["polyadic-agent"]), [], REGISTERED),
            false, "a registered service that is not usable is not shown (#1458)");
    });
});

describe("removeExternalService", () => {
    it("drops the id and its configuration, keeping the other services", () => {
        const phase = phaseWith(["argumentation-tutor", "mock-chat-agent"], {
            "argumentation-tutor": { tutor_mode: "basic" },
            "mock-chat-agent":     { persona: "skeptic" },
        });
        const enabledServiceIds = phase.externalServices.enabledServiceIds;

        removeExternalService(phase, "mock-chat-agent");

        assert.deepEqual(phase.externalServices, {
            enabledServiceIds: ["argumentation-tutor"],
            configurations:    { "argumentation-tutor": { tutor_mode: "basic" } },
        });
        assert.equal(phase.externalServices.enabledServiceIds, enabledServiceIds,
            "the list is changed in place");
        assert.deepEqual(unlistedServiceIds(phase, REGISTERED), []);
    });

    it("drops every occurrence of a repeated id", () => {
        const phase = phaseWith(["mock-chat-agent", "polyadic-agent", "mock-chat-agent"]);

        removeExternalService(phase, "mock-chat-agent");

        assert.deepEqual(phase.externalServices.enabledServiceIds, ["polyadic-agent"]);
    });

    it("removes a configuration left without its id", () => {
        const phase = phaseWith([], { "mock-chat-agent": { persona: "skeptic" } });

        removeExternalService(phase, "mock-chat-agent");

        assert.deepEqual(phase.externalServices, { enabledServiceIds: [], configurations: {} });
    });

    it("gives a phase without services the expected shape", () => {
        const phase = {};

        removeExternalService(phase, "mock-chat-agent");

        assert.deepEqual(phase.externalServices, { enabledServiceIds: [], configurations: {} });
    });
});
