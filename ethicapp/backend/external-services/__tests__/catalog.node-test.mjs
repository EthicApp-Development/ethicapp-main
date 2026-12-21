import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
    AI_ADDITIONS_SERVICE_IDS,
    CASE_ANALYSIS_UNIT,
    catalogWarnings,
    DESIGN_ANALYSIS_UNITS,
    developmentAdaptersEnabled,
    KNOWN_ITEM_TYPES,
    manifestStudentOutputs,
    PARTICIPANT_ACTIVITY_HOOK,
    REPORT_BUILDING_HOOK,
    RESPONSE_HOOKS,
    servicesForItemType,
    validateCatalog,
    validateCatalogEntry,
} from "../catalog.js";
import { ExternalServicesRegistry } from "../../services/external-services.service.js";
import { captureWarnings } from "../../services/__tests__/capture-warnings.mjs";

function productionEntry(overrides = {}) {
    return {
        id:       "svc-production",
        adapter:  "./adapters/svc.adapter.js",
        requires: ["polyadic-agent"],
        ...overrides,
    };
}

function developmentEntry(overrides = {}) {
    return {
        id:          "svc-development",
        adapter:     "./adapters/mock.adapter.js",
        development: true,
        requires:    [],
        ...overrides,
    };
}

function assertProblem(entry, fragment) {
    const problems = validateCatalogEntry(entry);
    assert.ok(
        problems.some(problem => problem.includes(fragment)),
        `expected a problem with "${fragment}", got ${JSON.stringify(problems)}`
    );
}

// ─── validateCatalogEntry ────────────────────────────────────────────────────

test("AI_ADDITIONS_SERVICE_IDS: the AI Additions services adapters may require", () => {
    assert.deepEqual(AI_ADDITIONS_SERVICE_IDS, ["polyadic-agent", "argumentation-tutor", "case-analyst"]);
});

test("validateCatalogEntry: accepts production and development adapters", () => {
    assert.deepEqual(validateCatalogEntry(productionEntry()), []);
    assert.deepEqual(validateCatalogEntry(productionEntry({
        requires: ["polyadic-agent", "case-analyst"],
    })), []);
    assert.deepEqual(validateCatalogEntry(productionEntry({
        requires:   ["argumentation-tutor"],
        descriptor: { path: "/argumentation-tutor/api/capabilities" },
    })), []);
    assert.deepEqual(validateCatalogEntry(developmentEntry()), []);
});

test("validateCatalogEntry: rejects a missing requires", () => {
    for (const requires of [undefined, null, "polyadic-agent", { id: "polyadic-agent" }]) {
        assertProblem(productionEntry({ requires }), "`requires` is missing");
    }
    const { requires, ...withoutRequires } = developmentEntry();
    assert.deepEqual(requires, []);
    assertProblem(withoutRequires, "`requires` is missing");
});

test("validateCatalogEntry: rejects unknown or repeated AI Additions services", () => {
    assertProblem(productionEntry({ requires: ["polyadic-agents"] }), "unknown AI Additions services (polyadic-agents)");
    assertProblem(productionEntry({ requires: ["polyadic-agent", 7] }), "unknown AI Additions services (7)");
    assertProblem(productionEntry({ requires: ["case-analyst", "case-analyst"] }), "more than once");
});

test("validateCatalogEntry: a production adapter requires at least one service", () => {
    assertProblem(productionEntry({ requires: [] }), "only development adapters require no");
    assertProblem(productionEntry({ requires: [], development: false }), "only development adapters require no");
});

test("validateCatalogEntry: a development adapter requires no service", () => {
    assertProblem(developmentEntry({ requires: ["polyadic-agent"] }), "must declare `requires: []`");
    assertProblem(developmentEntry({ development: "true" }), "`development` must be a boolean");
});

test("validateCatalogEntry: rejects the removed enabled key", () => {
    for (const enabled of [true, false]) {
        assertProblem(productionEntry({ enabled }), "`enabled` is removed");
    }
});

test("validateCatalogEntry: a descriptor belongs to exactly one required service", () => {
    assertProblem(productionEntry({
        requires:   ["polyadic-agent", "case-analyst"],
        descriptor: { path: "/polyadic-agent/api/capabilities" },
    }), "exactly one service");
    assertProblem(productionEntry({
        descriptor: { serviceId: "polyadic-agent", path: "/polyadic-agent/api/capabilities" },
    }), "`descriptor.serviceId` is replaced by `requires`");
});

test("validateCatalogEntry: requires an id and an adapter", () => {
    assertProblem(productionEntry({ id: "" }), "`id`");
    assertProblem(productionEntry({ adapter: undefined }), "`adapter`");
    assert.deepEqual(validateCatalogEntry(null), ["must be an object"]);
});

// ─── produces and consumes (#863) ────────────────────────────────────────────

const TYPOLOGY_PER_QUESTION = Object.freeze({ documentSchema: "claim-typology/v1", unit: "question" });

test("DESIGN_ANALYSIS_UNITS: questions are the one unit so far", () => {
    assert.deepEqual(DESIGN_ANALYSIS_UNITS, ["question"]);
});

test("validateCatalogEntry: accepts design analysis producers and consumers", () => {
    assert.deepEqual(validateCatalogEntry(productionEntry({
        requires: ["case-analyst"],
        scopes:   ["design"],
        produces: [TYPOLOGY_PER_QUESTION],
    })), []);
    assert.deepEqual(validateCatalogEntry(productionEntry({
        scopes:   ["response"],
        consumes: [TYPOLOGY_PER_QUESTION, { documentSchema: "argument-map/v12", unit: "question" }],
    })), []);
    assert.deepEqual(validateCatalogEntry(developmentEntry({ produces: [], consumes: [] })), []);
});

test("validateCatalogEntry: rejects malformed produces and consumes", () => {
    for (const key of ["produces", "consumes"]) {
        const entry = items => productionEntry({ scopes: ["design"], [key]: items });

        for (const declaration of [null, "claim-typology/v1", TYPOLOGY_PER_QUESTION]) {
            assertProblem(entry(declaration), `\`${key}\` must be a list`);
        }
        assertProblem(entry(["claim-typology/v1"]), `\`${key}[0]\` must be an object`);
        assertProblem(entry([null]), `\`${key}[0]\` must be an object`);
        assertProblem(entry([TYPOLOGY_PER_QUESTION, { unit: "question" }]), `\`${key}[1]\`.documentSchema`);
        for (const documentSchema of ["", "claim-typology", "Claim-Typology/v1", "claim-typology/v0", 7]) {
            assertProblem(entry([{ documentSchema, unit: "question" }]), `\`${key}[0]\`.documentSchema`);
        }
        for (const unit of [undefined, "", "phase", "QUESTION"]) {
            assertProblem(entry([{ documentSchema: "claim-typology/v1", unit }]), `\`${key}[0]\`.unit must be one of question`);
        }
        assertProblem(entry([{ ...TYPOLOGY_PER_QUESTION, serviceId: "x" }]), `\`${key}[0]\` has unknown keys (serviceId)`);
        assertProblem(entry([TYPOLOGY_PER_QUESTION, { ...TYPOLOGY_PER_QUESTION }]), "claim-typology/v1 per question more than once");
    }
});

test("validateCatalogEntry: a producer needs the design scope", () => {
    for (const scopes of [undefined, [], ["case"], "design"]) {
        assertProblem(
            productionEntry({ scopes, produces: [TYPOLOGY_PER_QUESTION] }),
            "`produces` design analyses needs the `design` scope"
        );
    }
    assert.deepEqual(validateCatalogEntry(productionEntry({ produces: [] })), []);
});

// ─── case analysis documents (#1220) ─────────────────────────────────────────

const TOPIC_LISTING_PER_CASE = Object.freeze({ documentSchema: "topic-listing/v1", unit: "case" });

test("CASE_ANALYSIS_UNIT: a case analysis holds one document per case", () => {
    assert.equal(CASE_ANALYSIS_UNIT, "case");
});

test("validateCatalogEntry: a case-scoped adapter declares the document of its case analysis", () => {
    assert.deepEqual(validateCatalogEntry(productionEntry({
        requires: ["case-analyst"],
        scopes:   ["case"],
        produces: [TOPIC_LISTING_PER_CASE],
    })), []);
    assert.deepEqual(validateCatalogEntry(developmentEntry({
        scopes:   ["case", "design"],
        produces: [TOPIC_LISTING_PER_CASE, TYPOLOGY_PER_QUESTION],
    })), []);
});

test("validateCatalogEntry: a case analysis needs the case scope and is one document", () => {
    for (const scopes of [undefined, [], ["design"], "case"]) {
        assertProblem(
            productionEntry({ scopes, produces: [TOPIC_LISTING_PER_CASE] }),
            "`produces` a case analysis needs the `case` scope"
        );
    }
    assertProblem(
        productionEntry({
            scopes:   ["case"],
            produces: [TOPIC_LISTING_PER_CASE, { documentSchema: "evidence-inventory/v1", unit: "case" }],
        }),
        "`produces` at most one case analysis document"
    );
});

test("validateCatalogEntry: consumes names design units only", () => {
    assertProblem(
        productionEntry({ scopes: ["chat"], consumes: [TOPIC_LISTING_PER_CASE] }),
        "`consumes[0]`.unit must be one of question"
    );
});

test("getCaseAnalysisProducerIds: the registered adapters whose case analysis holds the schema", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ethicapp-catalog-"));
    const manifestPath = path.join(directory, "manifest.json");

    try {
        await fs.writeFile(manifestPath, JSON.stringify({
            services: [
                productionEntry({ id: "topics-a", requires: ["case-analyst"], scopes: ["case"], produces: [TOPIC_LISTING_PER_CASE] }),
                productionEntry({ id: "typology", requires: ["case-analyst"], scopes: ["design"], produces: [TYPOLOGY_PER_QUESTION] }),
                productionEntry({ id: "topics-b", requires: ["case-analyst"], scopes: ["case"], produces: [TOPIC_LISTING_PER_CASE] }),
                productionEntry({ id: "plain", scopes: ["chat"] }),
            ],
        }));
        const registry = new ExternalServicesRegistry({
            jobsService:   {},
            importAdapter: async () => ({ register: async () => {} }),
        });
        await captureWarnings(async () => {
            const originalInfo = console.info;
            console.info = () => {};
            try {
                await registry.initialize(manifestPath);
            } finally {
                console.info = originalInfo;
            }
        });

        assert.deepEqual(registry.getCaseAnalysisProducerIds("topic-listing/v1"), ["topics-a", "topics-b"]);
        assert.deepEqual(registry.getCaseAnalysisProducerIds("claim-typology/v1"), [],
            "a design analysis is not a case analysis");
        assert.deepEqual(registry.getCaseAnalysisProducerIds("glossary/v1"), []);
        assert.deepEqual(registry.getDesignAnalysisConsumerIds("topics-a"), [],
            "a case analysis has no design analysis consumers");
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("catalogWarnings: a consumption without a producer of the same unit", () => {
    const producer = productionEntry({ id: "producer", scopes: ["design"], produces: [TYPOLOGY_PER_QUESTION] });
    const consumer = productionEntry({ id: "consumer", consumes: [TYPOLOGY_PER_QUESTION] });
    const orphan = productionEntry({
        id:       "orphan",
        consumes: [TYPOLOGY_PER_QUESTION, { documentSchema: "argument-map/v1", unit: "question" }],
    });

    assert.deepEqual(catalogWarnings({ services: [producer, consumer] }), []);
    assert.deepEqual(catalogWarnings({ services: [consumer] }), [
        "consumer: consumes claim-typology/v1 per question, which no adapter in the catalog produces",
    ]);
    assert.deepEqual(catalogWarnings({ services: [producer, orphan] }), [
        "orphan: consumes argument-map/v1 per question, which no adapter in the catalog produces",
    ]);
    assert.deepEqual(catalogWarnings({ services: [producer] }), [], "a producer without consumers is fine");
    assert.deepEqual(catalogWarnings({}), []);
});

test("initialize: a consumption without a producer is a warning, not an error", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ethicapp-catalog-"));
    const manifestPath = path.join(directory, "manifest.json");

    try {
        await fs.writeFile(manifestPath, JSON.stringify({
            services: [productionEntry({ scopes: ["response"], consumes: [TYPOLOGY_PER_QUESTION] })],
        }));
        const registry = new ExternalServicesRegistry({
            jobsService:   {},
            importAdapter: async () => ({ register: async () => {} }),
        });

        const { warnings } = await captureWarnings(async () => {
            const originalInfo = console.info;
            console.info = () => {};
            try {
                await registry.initialize(manifestPath);
            } finally {
                console.info = originalInfo;
            }
        });

        assert.equal(registry.initialized, true);
        assert.ok(
            warnings.some(warning => warning.includes("svc-production: consumes claim-typology/v1 per question")),
            JSON.stringify(warnings)
        );
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("initialize: a malformed produces rejects the catalog", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ethicapp-catalog-"));
    const manifestPath = path.join(directory, "manifest.json");

    try {
        await fs.writeFile(manifestPath, JSON.stringify({
            services: [productionEntry({ scopes: ["design"], produces: [{ documentSchema: "claim-typology" }] })],
        }));
        const registry = new ExternalServicesRegistry({
            jobsService:   {},
            importAdapter: async () => assert.fail("nothing is imported from an invalid catalog"),
        });

        await assert.rejects(() => registry.initialize(manifestPath), /svc-production: `produces\[0\]`\.documentSchema/);
        assert.equal(registry.initialized, false);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

// ─── studentOutputs of development adapters (#1134) ──────────────────────────

function mockReviewOutput(overrides = {}) {
    return {
        id:             "mock-review",
        documentSchema: "student-result/v1",
        scopes:         ["response"],
        label:          "Mock review",
        description:    "Development review of each response.",
        ...overrides,
    };
}

test("manifestStudentOutputs: a development adapter declares its student outputs, normalized", () => {
    const entry = developmentEntry({ scopes: ["response", "chat"], studentOutputs: [mockReviewOutput()] });

    assert.deepEqual(validateCatalogEntry(entry), []);
    assert.deepEqual(manifestStudentOutputs(entry), {
        studentOutputs: [mockReviewOutput()],
        problems:       [],
    });
    assert.deepEqual(manifestStudentOutputs(developmentEntry()), { studentOutputs: null, problems: [] });
    assert.deepEqual(
        manifestStudentOutputs(developmentEntry({ scopes: ["response"], studentOutputs: [] })),
        { studentOutputs: [], problems: [] }
    );
});

test("validateCatalogEntry: a production adapter cannot declare student outputs in the catalog", () => {
    for (const entry of [
        productionEntry({ scopes: ["response"], studentOutputs: [mockReviewOutput()] }),
        productionEntry({ scopes: ["response"], development: false, studentOutputs: [] }),
        productionEntry({
            requires:       ["argumentation-tutor"],
            scopes:         ["response"],
            descriptor:     { path: "/argumentation-tutor/api/capabilities" },
            studentOutputs: [mockReviewOutput()],
        }),
    ]) {
        assertProblem(entry, "`studentOutputs` is only for development adapters");
        assert.equal(manifestStudentOutputs(entry).studentOutputs, null);
    }
});

test("validateCatalogEntry: rejects malformed student outputs of a development adapter", () => {
    const entry = studentOutputs => developmentEntry({ scopes: ["response"], studentOutputs });

    assertProblem(entry({ id: "mock-review" }), "`studentOutputs` must be a list");
    assertProblem(entry(["mock-review"]), "`studentOutputs[0]` must be an object");
    assertProblem(entry([mockReviewOutput({ display: {} })]), "`studentOutputs[0]` has unknown keys (display)");
    assertProblem(entry([mockReviewOutput({ id: "Mock Review" })]), "`studentOutputs[0]` has no valid id");
    assertProblem(
        entry([mockReviewOutput({ documentSchema: "student-result" })]),
        "`studentOutputs[0]` has no valid documentSchema"
    );
    assertProblem(entry([mockReviewOutput({ scopes: ["case"] })]), "declares no student scope");
    assertProblem(
        entry([mockReviewOutput({ scopes: ["response", "case"] })]),
        "`studentOutputs[0]` has scopes other than response and chat"
    );
    assertProblem(entry([mockReviewOutput({ label: " " })]), "`studentOutputs[0]` has no label and description");
    assertProblem(
        entry([mockReviewOutput({ scopes: ["response", "chat"] })]),
        "`studentOutputs[0]` uses scopes the adapter does not declare (chat)"
    );
    assertProblem(
        entry([mockReviewOutput(), mockReviewOutput()]),
        "`studentOutputs[1]` repeats the id mock-review"
    );
});

test("initialize: a production adapter that declares student outputs rejects the catalog", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ethicapp-catalog-"));
    const manifestPath = path.join(directory, "manifest.json");

    try {
        await fs.writeFile(manifestPath, JSON.stringify({
            services: [productionEntry({ scopes: ["response"], studentOutputs: [mockReviewOutput()] })],
        }));
        const registry = new ExternalServicesRegistry({
            jobsService:   {},
            importAdapter: async () => assert.fail("nothing is imported from an invalid catalog"),
        });

        await assert.rejects(
            () => registry.initialize(manifestPath),
            /svc-production: `studentOutputs` is only for development adapters/
        );
        assert.equal(registry.initialized, false);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("registerService: a development adapter keeps its normalized student outputs", async () => {
    const registry = new ExternalServicesRegistry({
        jobsService:         {},
        developmentAdapters: true,
        importAdapter:       async () => ({ register: async () => {} }),
    });
    const originalInfo = console.info;
    console.info = () => {};
    try {
        await registry.registerService(
            developmentEntry({ scopes: ["response"], studentOutputs: [mockReviewOutput()] }),
            "/catalog/manifest.json"
        );
        await registry.registerService(
            { ...developmentEntry({ scopes: ["response"] }), id: "svc-silent" },
            "/catalog/manifest.json"
        );
    } finally {
        console.info = originalInfo;
    }

    assert.deepEqual(registry.services.get("svc-development").studentOutputs, [mockReviewOutput()]);
    assert.equal(registry.services.get("svc-silent").studentOutputs, null);
});

// ─── participant-activity (#654) ─────────────────────────────────────────────

test("validateCatalogEntry: accepts participant-activity like any other declared hook", () => {
    assert.equal(PARTICIPANT_ACTIVITY_HOOK, "participant-activity");
    assert.deepEqual(validateCatalogEntry(productionEntry({
        hooks:  ["chat-message-received", PARTICIPANT_ACTIVITY_HOOK],
        scopes: ["chat"],
    })), []);
    assert.deepEqual(validateCatalogEntry(developmentEntry({ hooks: [PARTICIPANT_ACTIVITY_HOOK] })), []);
});

test("registerService: an adapter that lists participant-activity keeps it and subscribes to it", async () => {
    const handler = async () => {};
    const registry = new ExternalServicesRegistry({
        jobsService:   {},
        importAdapter: async () => ({
            register: async ({ subscribe }) => subscribe(PARTICIPANT_ACTIVITY_HOOK, handler),
        }),
    });

    const { warnings } = await captureWarnings(() => registry.registerService(
        productionEntry({ hooks: [PARTICIPANT_ACTIVITY_HOOK], scopes: ["chat"] }),
        "/catalog/manifest.json"
    ));

    assert.deepEqual(warnings, []);
    assert.deepEqual(registry.services.get("svc-production").hooks, [PARTICIPANT_ACTIVITY_HOOK]);
    assert.deepEqual(registry.hookSubscribers.get(PARTICIPANT_ACTIVITY_HOOK), [
        { serviceId: "svc-production", handler },
    ]);
});

test("registerService: a participant-activity handler needs the hook in the catalog entry", async () => {
    const registry = new ExternalServicesRegistry({
        jobsService:   {},
        importAdapter: async () => ({
            register: async ({ subscribe }) => subscribe(PARTICIPANT_ACTIVITY_HOOK, async () => {}),
        }),
    });

    const { warnings } = await captureWarnings(() => registry.registerService(
        productionEntry({ hooks: ["chat-message-received"], scopes: ["chat"] }),
        "/catalog/manifest.json"
    ));

    assert.equal(registry.hookSubscribers.has(PARTICIPANT_ACTIVITY_HOOK), false);
    assert.ok(warnings.some(warning => warning.includes("its catalog entry must list the hook")), warnings.join("\n"));
});

// ─── validateCatalog ─────────────────────────────────────────────────────────

test("validateCatalog: prefixes problems with the entry and rejects duplicate ids", () => {
    const problems = validateCatalog({
        services: [
            productionEntry(),
            productionEntry(),
            productionEntry({ id: "svc-broken", requires: undefined }),
        ],
    });

    assert.deepEqual(problems.map(problem => problem.split(":")[0]), ["svc-production", "svc-broken"]);
    assert.ok(problems[0].includes("duplicate id"));
    assert.deepEqual(validateCatalog({}), ["`services` must be an array"]);
});

test("validateCatalogEntry: an adapter that lists report-building declares its column prefix", () => {
    assert.equal(REPORT_BUILDING_HOOK, "report-building");
    assert.deepEqual(validateCatalogEntry(productionEntry({
        hooks:  [REPORT_BUILDING_HOOK],
        report: { columnPrefix: "ats_" },
    })), []);
    assert.deepEqual(validateCatalogEntry(productionEntry({ report: { columnPrefix: "pa2_" } })), []);

    assertProblem(productionEntry({ hooks: [REPORT_BUILDING_HOOK] }), "needs `report.columnPrefix`");
    assertProblem(productionEntry({ report: "ats_" }), "`report` must be an object");
    assertProblem(productionEntry({ report: { columnPrefix: "ats_", label: "x" } }), "unknown keys (label)");
    for (const columnPrefix of ["ats", "Ats_", "_ats_", "ats-", "", 5]) {
        assertProblem(productionEntry({ report: { columnPrefix } }), "`report.columnPrefix` must be");
    }
});

test("validateCatalog: report column prefixes are unique", () => {
    const problems = validateCatalog({
        services: [
            productionEntry({ id: "svc-a", report: { columnPrefix: "ats_" } }),
            productionEntry({ id: "svc-b", report: { columnPrefix: "ats_" } }),
            productionEntry({ id: "svc-c", report: { columnPrefix: "pa_" } }),
            productionEntry({ id: "svc-d", report: { columnPrefix: "pax_" } }),
        ],
    });

    assert.deepEqual(problems, ["svc-b: `report.columnPrefix` ats_ is also declared by svc-a"]);
});

// ─── The registry refuses an invalid catalog ─────────────────────────────────

test("registerService: throws on an invalid entry and registers nothing", async () => {
    const registry = new ExternalServicesRegistry({
        jobsService:   {},
        importAdapter: async () => assert.fail("an invalid entry must not be imported"),
    });

    await assert.rejects(
        () => registry.registerService(productionEntry({ requires: ["unknown-service"] }), "/x/manifest.json"),
        /Invalid adapter catalog \/x\/manifest\.json:\n- svc-production: `requires` names unknown/
    );
    assert.equal(registry.services.size, 0);
});

test("initialize: throws on a catalog with a missing requires and stays uninitialized", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ethicapp-catalog-"));
    const manifestPath = path.join(directory, "manifest.json");

    try {
        await fs.writeFile(manifestPath, JSON.stringify({
            services: [productionEntry({ requires: undefined })],
        }));
        const registry = new ExternalServicesRegistry({
            jobsService:   {},
            importAdapter: async () => assert.fail("nothing is imported from an invalid catalog"),
        });

        await assert.rejects(() => registry.initialize(manifestPath), /`requires` is missing/);
        assert.equal(registry.initialized, false);
        assert.equal(registry.services.size, 0);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("initialize: throws when the catalog file is missing", async () => {
    const registry = new ExternalServicesRegistry({ jobsService: {} });

    await assert.rejects(() => registry.initialize("/nonexistent/manifest.json"), { code: "ENOENT" });
    assert.equal(registry.initialized, false);
});

// ─── EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS ──────────────────────────────────

test("developmentAdaptersEnabled: only an explicit true enables development adapters", () => {
    for (const value of ["true", "TRUE", " true "]) {
        assert.equal(developmentAdaptersEnabled({ EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS: value }), true, value);
    }
    for (const value of [undefined, "", "false", "1", "yes", "on"]) {
        assert.equal(developmentAdaptersEnabled({ EXTERNAL_SERVICES_DEVELOPMENT_ADAPTERS: value }), false, value);
    }
});

// ─── supportedItemTypes (#1367, epic #1364) ──────────────────────────────────

test("KNOWN_ITEM_TYPES and RESPONSE_HOOKS: the item type registry's types and the hooks they filter", () => {
    assert.deepEqual(KNOWN_ITEM_TYPES, ["semantic-differential", "rankable-list"]);
    assert.deepEqual(RESPONSE_HOOKS, ["student-response-submitted"]);
});

test("validateCatalogEntry: accepts supportedItemTypes on an adapter that lists a response hook", () => {
    const hooks = ["student-response-submitted", "callback-received"];

    assert.deepEqual(validateCatalogEntry(productionEntry({
        hooks, scopes: ["response"], supportedItemTypes: ["semantic-differential"],
    })), []);
    assert.deepEqual(validateCatalogEntry(developmentEntry({
        hooks, scopes: ["response"], supportedItemTypes: ["semantic-differential", "rankable-list"],
    })), []);
    // Absent is valid: such an adapter receives no response hook once
    // dispatch filters by item type; the shipped catalog requires it.
    assert.deepEqual(validateCatalogEntry(productionEntry({ hooks, scopes: ["response"] })), []);
});

test("validateCatalogEntry: rejects a malformed supportedItemTypes", () => {
    const entry = supportedItemTypes => productionEntry({
        hooks: ["student-response-submitted"], scopes: ["response"], supportedItemTypes,
    });

    for (const value of ["semantic-differential", [], null, { type: "semantic-differential" }]) {
        assertProblem(entry(value), "`supportedItemTypes` must be a non-empty list of item type ids");
    }
    assertProblem(entry(["semantic_differential"]), "unknown item types (semantic_differential)");
    assertProblem(entry(["semantic-differential", 7]), "unknown item types (7)");
    assertProblem(entry(["semantic-differential", "semantic-differential"]), "more than once");
});

test("validateCatalogEntry: supportedItemTypes is only for adapters that list a response hook", () => {
    for (const hooks of [undefined, [], ["chat-message-received", PARTICIPANT_ACTIVITY_HOOK]]) {
        assertProblem(
            productionEntry({ hooks, scopes: ["chat"], supportedItemTypes: ["semantic-differential"] }),
            "`supportedItemTypes` is only for adapters that list student-response-submitted"
        );
    }
});

test("initialize: a malformed supportedItemTypes rejects the catalog", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ethicapp-catalog-"));
    const manifestPath = path.join(directory, "manifest.json");

    try {
        await fs.writeFile(manifestPath, JSON.stringify({
            services: [productionEntry({
                hooks:              ["student-response-submitted"],
                scopes:             ["response"],
                supportedItemTypes: ["semantic_differential"],
            })],
        }));
        const registry = new ExternalServicesRegistry({
            jobsService:   {},
            importAdapter: async () => assert.fail("nothing is imported from an invalid catalog"),
        });

        await assert.rejects(
            () => registry.initialize(manifestPath),
            /svc-production: `supportedItemTypes` names unknown item types/
        );
        assert.equal(registry.initialized, false);
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("registerService: a registered service keeps its supportedItemTypes, [] when undeclared", async () => {
    const registry = new ExternalServicesRegistry({
        jobsService:   {},
        importAdapter: async () => ({ register: async () => {} }),
    });

    await registry.registerService(productionEntry({
        id:                 "tutor",
        requires:           ["argumentation-tutor"],
        hooks:              ["student-response-submitted"],
        scopes:             ["response"],
        supportedItemTypes: ["semantic-differential"],
    }), "/catalog/manifest.json");
    await registry.registerService(productionEntry({
        id: "room", hooks: ["chat-message-received"], scopes: ["chat"],
    }), "/catalog/manifest.json");

    assert.deepEqual(registry.getServiceById("tutor").supportedItemTypes, ["semantic-differential"]);
    assert.deepEqual(registry.getServiceById("room").supportedItemTypes, []);
    assert.deepEqual(
        servicesForItemType([registry.getServiceById("tutor"), registry.getServiceById("room")],
            "semantic-differential").map(service => service.id),
        ["tutor"]
    );
});

test("servicesForItemType: the services that declare the item type, in order", () => {
    const services = [
        { id: "a", supportedItemTypes: ["semantic-differential"] },
        { id: "b" },
        { id: "c", supportedItemTypes: ["rankable-list", "semantic-differential"] },
        { id: "d", supportedItemTypes: ["rankable-list"] },
        { id: "e", supportedItemTypes: "semantic-differential" },
        null,
    ];

    assert.deepEqual(servicesForItemType(services, "semantic-differential").map(s => s.id), ["a", "c"]);
    assert.deepEqual(servicesForItemType(services, "rankable-list").map(s => s.id), ["c", "d"]);
    assert.deepEqual(servicesForItemType(services, "open-response"), []);
    assert.deepEqual(servicesForItemType(services, ""), []);
    assert.deepEqual(servicesForItemType(services, null), []);
    assert.deepEqual(servicesForItemType(undefined, "semantic-differential"), []);
});
