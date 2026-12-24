// The AI services a phase enables that the installation does not register
// (#1413): which ones the design editor lists, when it shows the section,
// and what removing one leaves in the phase.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    removeExternalService,
    showsExternalServicesSection,
    unlistedServiceIds,
} from "../unlisted-external-services.js";

const CATALOG = Object.freeze([{ id: "argumentation-tutor" }, { id: "polyadic-agent" }]);

function phaseWith(enabledServiceIds, configurations = {}) {
    return { key: "p1", externalServices: { enabledServiceIds, configurations } };
}

describe("unlistedServiceIds", () => {
    it("lists the enabled ids the catalog does not return, in the phase's order", () => {
        const phase = phaseWith([
            "mock-chat-agent", "argumentation-tutor", "mock-ai-response-review",
        ]);

        assert.deepEqual(unlistedServiceIds(phase, CATALOG),
            ["mock-chat-agent", "mock-ai-response-review"]);
    });

    it("lists nothing when every enabled service is in the catalog", () => {
        const phase = phaseWith(["polyadic-agent", "argumentation-tutor"]);
        assert.deepEqual(unlistedServiceIds(phase, CATALOG), []);
    });

    it("lists every enabled id when the catalog is empty", () => {
        const phase = phaseWith(["mock-chat-agent"]);
        assert.deepEqual(unlistedServiceIds(phase, []), ["mock-chat-agent"]);
    });

    it("lists nothing while the catalog is unknown", () => {
        const phase = phaseWith(["mock-chat-agent"]);
        assert.deepEqual(unlistedServiceIds(phase, null), []);
        assert.deepEqual(unlistedServiceIds(phase, undefined), []);
    });

    it("skips repeats, blanks and values that are not ids", () => {
        const phase = phaseWith(["mock-chat-agent", "", null, 7, "mock-chat-agent"]);
        assert.deepEqual(unlistedServiceIds(phase, CATALOG), ["mock-chat-agent"]);
    });

    it("lists nothing for a phase without services or with a malformed shape", () => {
        for (const phase of [{}, { externalServices: null }, phaseWith("x"), null]) {
            assert.deepEqual(unlistedServiceIds(phase, CATALOG), [], JSON.stringify(phase));
        }
    });
});

describe("showsExternalServicesSection", () => {
    it("shows the section when the installation offers services", () => {
        assert.equal(showsExternalServicesSection(phaseWith([]), CATALOG), true);
    });

    it("shows the section for unlisted ids, even with an empty catalog", () => {
        assert.equal(showsExternalServicesSection(phaseWith(["mock-chat-agent"]), []), true);
    });

    it("hides the section without services to offer or to remove", () => {
        assert.equal(showsExternalServicesSection(phaseWith([]), []), false);
        assert.equal(showsExternalServicesSection(phaseWith(["mock-chat-agent"]), null), false);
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
        assert.deepEqual(unlistedServiceIds(phase, CATALOG), []);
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
