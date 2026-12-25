// The design editor over ethicapp-design/v2 documents (#1329, epic #1321):
// what it loads, what it saves, the completeness it reads back and shows by
// key, the refused saves, and the designs it does not open. AngularJS
// services are fakes.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import console from "node:console";
import { setImmediate } from "node:timers";

import { readFileSync } from "node:fs";
import { URL } from "node:url";

import { DesignEditorController } from "../design-editor.controller.js";
import itemDuplicatorComponent from "../../../components/item-duplicator.component.js";
import itemMoverComponent from "../../../components/item-mover.component.js";

const clone = value => JSON.parse(JSON.stringify(value));

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const I1 = "33333333-3333-4333-8333-333333333333";
const I2 = "44444444-4444-4444-8444-444444444444";

function sdItem(key) {
    return {
        key,
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       { q_text: "", l_pole: "", r_pole: "", points: 7, just_required: false,
            justification_minimum_length_required: false, min_just_length: 0 },
    };
}

function phase(key, items, extra = {}) {
    return {
        key, mode: "individual", chat: true, anonymous: true, stdntAmount: 3,
        grouping_algorithm: null, instructions: "", prevPhasesResponse: [], items,
        externalServices: { enabledServiceIds: [], configurations: {} }, ...extra,
    };
}

function storedDocument() {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Design",
        phases:        [phase(P1, [sdItem(I1)]), phase(P2, [sdItem(I2)], { prevPhasesResponse: [P1] })],
    };
}

const STORED_ERRORS = [
    { code: "empty-text", path: "/phases/0/instructions", phaseKey: P1 },
    { code: "empty-text", path: "/phases/1/items/0/definition/q_text", phaseKey: P2, itemKey: I2 },
];

function createEditor({
    document = storedDocument(),
    detail,
    update = async () => true,
    detailAfterSave,
    listedInUse = false,
    getServices = async () => [],
    getRegisteredServiceIds = async () => [],
} = {}) {
    const calls = { updates: [], details: 0, toasts: [], navigations: [], caseReads: 0, listReloads: 0 };
    const listed = { design: document, id: 8, caseId: 4, languageCode: "es_CL",
        tags: [{ id: 2, label: "Privacy" }], inUse: listedInUse, complete: false };
    let detailAnswer = detail ?? { design: document, id: 8, caseId: 4, languageCode: "es_CL",
        inUse: false, complete: false, completenessErrors: STORED_ERRORS };
    const $scope = {
        $watch() {},
        $on() {},
        $applyAsync(fn) {
            fn?.();
        },
        navigateTo(path) {
            calls.navigations.push(path);
        },
    };
    const DesignCatalogService = {
        async getDesignById(id, reload = false) {
            calls.listReloads += reload ? 1 : 0;
            return listed;
        },
        async getDesignDetail() {
            calls.details += 1;
            if (detailAnswer instanceof Error) {
                throw detailAnswer;
            }
            return clone(detailAnswer);
        },
        async updateDesign(id, sentDocument, columns, options = {}) {
            calls.updates.push({ id, document: clone(sentDocument), columns: clone(columns),
                options: clone(options) });
            const result = await update();
            if (detailAfterSave) {
                detailAnswer = detailAfterSave;
            }
            return result;
        },
        checkCaseInputs: async () => ({ inputs: [] }),
    };
    const vm = {};
    DesignEditorController.call(vm,
        $scope,
        (key, params) => Promise.resolve(params ? `${key}:${JSON.stringify(params)}` : key),
        Object.assign(fn => fn, { cancel() {} }),
        { id: "8" },
        { setDesign: async () => {} },
        DesignCatalogService,
        {
            async getCaseByDesignId() {
                calls.caseReads += 1;
                return { id: 4, title: "Case", videos: [] };
            },
        },
        {
            getLanguages:              async () => [],
            getDefaultLanguageCode:    (languages, fallback) => fallback,
            getCurrentUiLanguageCode:  () => "en_US",
        },
        { getServices, getRegisteredServiceIds },
        { create: toast => calls.toasts.push(toast) },
        { $on: () => () => {} });
    return { vm, calls };
}

async function quietly(action) {
    const originalError = console.error;
    console.error = () => {};
    try {
        return await action();
    } finally {
        console.error = originalError;
    }
}

async function settle() {
    await new Promise(resolve => setImmediate(resolve));
}

describe("DesignEditorController loading (#1329)", () => {
    it("edits the v2 document, with the column fields beside it", async () => {
        const { vm } = createEditor();
        await vm.ready;

        assert.equal(vm.design.schemaVersion, "ethicapp-design/v2");
        assert.equal(vm.design.title, "Design");
        assert.deepEqual(vm.columns, { caseId: 4, tags: [{ id: 2, label: "Privacy" }], languageCode: "es_CL" });
        for (const field of ["caseId", "tags", "languageCode", "inUse", "id"]) {
            assert.equal(Object.hasOwn(vm.design, field), false, field);
        }
        assert.equal(vm.support.editable, true);
        assert.deepEqual(vm.accordionState, { [P1]: true, [P2]: true });
    });

    it("shows the stored completeness errors on the phase and item they name", async () => {
        const { vm } = createEditor();
        await vm.ready;

        assert.equal(vm.isCompletenessKnown(), true);
        assert.equal(vm.errorView.count, 2);
        assert.deepEqual(vm.phaseErrors(vm.design.phases[0]).map(error => error.key),
            ["error_phase_instructions_required"]);
        assert.deepEqual(vm.itemErrors(vm.design.phases[1].items[0]).map(error => error.key),
            ["edit_error_sd_missing_question_text"]);
        assert.deepEqual(vm.itemErrors(vm.design.phases[0].items[0]), []);
    });

    it("does not open a design it cannot edit, and says why", async () => {
        const ranking = storedDocument();
        ranking.phases[0].items = [{ key: I1, type: "rankable-list", definitionSchema: "rankable-list/v1",
            definition: { elements: [] } }];
        const { vm, calls } = createEditor({ document: ranking, detail: { design: ranking, id: 8 } });
        await vm.ready;

        assert.deepEqual(vm.support, {
            editable:  false,
            reasonKey: "designs_unavailable_tooltip",
            badgeKey:  "designs_status_unavailable",
        });
        assert.equal(vm.loaded, true);
        await vm.saveDesign();
        assert.equal(calls.updates.length, 0, "nothing is saved");
    });

    it("does not open a v1 document", async () => {
        const v1 = { type: "semantic_differential", metainfo: { title: "Old" }, phases: [] };
        const { vm } = createEditor({ document: v1, detail: { design: v1, id: 8 } });
        await vm.ready;

        assert.deepEqual(vm.support, { editable: false, reasonKey: "design_editor_not_v2" });
    });

    it("opens the design from the list when the detail cannot be read", async () => {
        const { vm } = await quietly(async () => {
            const editor = createEditor({ detail: new Error("offline") });
            await editor.vm.ready;
            return editor;
        });

        assert.equal(vm.support.editable, true);
        assert.equal(vm.completeness.complete, false);
        assert.equal(vm.completeness.errors, null);
    });
});

describe("DesignEditorController saving (#1329)", () => {
    it("sends the v2 document alone and the column fields beside it", async () => {
        const { vm, calls } = createEditor();
        await vm.ready;
        vm.design.title = "Renamed";

        await vm.saveDesign();

        const [update] = calls.updates;
        assert.equal(update.id, 8);
        assert.equal(update.document.title, "Renamed");
        assert.deepEqual(Object.keys(update.document).sort(), ["phases", "schemaVersion", "title"]);
        for (const field of ["valid", "public", "metainfo", "type"]) {
            assert.equal(Object.hasOwn(update.document, field), false, field);
        }
        assert.deepEqual(update.columns, { caseId: 4, tags: [{ id: 2, label: "Privacy" }], languageCode: "es_CL" });
    });

    it("reads the completeness back and tells how many errors are left", async () => {
        const remaining = [{ code: "empty-text", path: "/phases/0/instructions", phaseKey: P1 }];
        const { vm, calls } = createEditor({
            detailAfterSave: { design: storedDocument(), id: 8, complete: false, completenessErrors: remaining },
        });
        await vm.ready;
        const detailsBefore = calls.details;

        await vm.saveDesign();
        await settle();

        assert.equal(calls.details, detailsBefore + 1);
        assert.equal(vm.errorView.count, 1);
        assert.deepEqual(vm.itemErrors(vm.design.phases[1].items[0]), []);
        assert.equal(calls.toasts.at(-1).message, "save_design_success_incomplete:{\"count\":1}");
    });

    it("says the design was saved when it is complete", async () => {
        const { vm, calls } = createEditor({
            detailAfterSave: { design: storedDocument(), id: 8, complete: true, completenessErrors: [] },
        });
        await vm.ready;

        await vm.saveDesign();
        await settle();

        assert.equal(vm.errorView.count, 0);
        assert.equal(calls.toasts.at(-1).message, "save_design_success");
    });

    it("lists the reasons of a save refused as INVALID_DESIGN_DOCUMENT", async () => {
        const errors = [{ code: "previous-phase-not-earlier", path: "/phases/1/prevPhasesResponse/0",
            phaseKey: P2, key: P1 }];
        const { vm, calls } = createEditor({
            update: async () => {
                throw { status: 400, data: { code: "INVALID_DESIGN_DOCUMENT", errors } };
            },
        });
        await vm.ready;

        await quietly(() => vm.saveDesign());
        await settle();

        assert.equal(vm.refusalView.count, 1);
        assert.deepEqual(vm.refusalView.list.map(error => [error.key, error.phaseNumber]),
            [["design_error_previous_phase_not_earlier", 2]]);
        assert.equal(calls.toasts.at(-1).message, "save_design_invalid_document");
        assert.equal(vm.errorView.count, 2, "the stored completeness is kept");
    });

    it("does not send a team phase whose group size the server would refuse", async () => {
        const { vm, calls } = createEditor();
        await vm.ready;
        vm.design.phases[0].mode = "team";
        vm.design.phases[0].stdntAmount = null;

        await vm.saveDesign();
        await settle();

        assert.equal(calls.updates.length, 0);
        assert.equal(calls.toasts.at(-1).message, "save_design_invalid_group_size");
    });
});

// Activities read the design's case and language from its row, so a design
// in use keeps them (epic #1364, review of wave 2).
describe("DesignEditorController for a design in use (epic #1364)", () => {
    const inUseDetail = () => ({ design: storedDocument(), id: 8, caseId: 4, languageCode: "es_CL",
        inUse: true, complete: true, completenessErrors: [] });

    it("shows the case and the language read-only, and leaves the rest editable", async () => {
        const { vm, calls } = createEditor({ detail: inUseDetail() });
        await vm.ready;

        assert.equal(vm.columnsLocked, true);
        assert.equal(vm.support.editable, true);
        vm.selectCase({ id: 9, title: "Another case" });
        vm.clearAssociatedCase();
        assert.equal(vm.columns.caseId, 4, "the case picker changes nothing");

        vm.design.title = "Renamed";
        await vm.saveDesign();
        assert.equal(calls.updates.length, 1);
        assert.equal(calls.updates[0].document.title, "Renamed");
        assert.equal(calls.updates[0].columns.caseId, 4);
        assert.equal(calls.updates[0].columns.languageCode, "es_CL");
    });

    it("leaves the case and the language editable for a design without activities", async () => {
        const { vm } = createEditor({ detail: { ...inUseDetail(), inUse: false } });
        await vm.ready;

        assert.equal(vm.columnsLocked, false);
        vm.selectCase({ id: 9, title: "Another case" });
        assert.equal(vm.columns.caseId, 9);
    });

    it("reads the list's inUse when the detail cannot be read", async () => {
        const { vm } = await quietly(async () => {
            const editor = createEditor({ detail: new Error("offline"), listedInUse: true });
            await editor.vm.ready;
            return editor;
        });

        assert.equal(vm.columnsLocked, true);
    });

    it("restores the stored case and language, read-only, when a save is refused as DESIGN_CASE_LOCKED", async () => {
        const { vm, calls } = createEditor({
            update: async () => {
                throw { status: 409, data: { status: "err", code: "DESIGN_CASE_LOCKED" } };
            },
        });
        await vm.ready;
        assert.equal(vm.columnsLocked, false);
        vm.columns.languageCode = "en_US";
        vm.selectCase({ id: 9, title: "Another case", videos: [] });
        const caseReads = calls.caseReads;

        await quietly(() => vm.saveDesign());
        await settle();

        assert.equal(vm.columnsLocked, true);
        assert.equal(vm.columns.languageCode, "es_CL");
        assert.equal(calls.caseReads, caseReads + 1, "the stored case is read again");
        assert.equal(vm.columns.caseId, 4);
        assert.equal(calls.toasts.at(-1).message, "save_design_case_locked");
    });
});

describe("DesignEditorController editing by key (#1329)", () => {
    it("deleting a phase removes it from the later phases' previous phases", async () => {
        const { vm } = createEditor();
        await vm.ready;

        vm.removePhase(0);

        assert.deepEqual(vm.design.phases.map(entry => entry.key), [P2]);
        assert.deepEqual(vm.design.phases[0].prevPhasesResponse, []);
        assert.deepEqual(vm.accordionState, { [P2]: true });
    });

    it("moving phases with the editor's mover keeps keys and earlier previous phases only", async () => {
        const { vm } = createEditor();
        await vm.ready;
        const mover = {};
        itemMoverComponent.controller.call(mover);
        mover.items = vm.design.phases;
        mover.item = vm.design.phases[1];
        mover.onMove = () => vm.handlePhaseMove();

        mover.moveUp();

        assert.deepEqual(vm.design.phases.map(entry => entry.key), [P2, P1]);
        assert.deepEqual(vm.design.phases[0].prevPhasesResponse, [], "phase 1 now comes after it");
        assert.deepEqual(vm.design.phases[0].items.map(item => item.key), [I2]);
    });

    it("adds, copies and deletes items without changing the other keys", async () => {
        const { vm } = createEditor();
        await vm.ready;
        const target = vm.design.phases[0];

        vm.addItemToPhase(target);
        vm.duplicateItem(target, 0);
        const keys = target.items.map(item => item.key);
        assert.equal(keys[0], I1);
        assert.equal(new Set(keys).size, 3);

        vm.removeItem(target, 1);
        assert.deepEqual(target.items.map(item => item.key), [keys[0], keys[2]]);
    });

    it("an individual phase keeps its settings and loses its grouping algorithm", async () => {
        const { vm } = createEditor();
        await vm.ready;
        const target = vm.design.phases[0];
        target.mode = "team";
        target.grouping_algorithm = "random";
        target.mode = "individual";

        vm.updatePhaseMode(target);

        assert.equal(target.grouping_algorithm, null);
        assert.equal(target.stdntAmount, 3);
        assert.equal(target.chat, true);
        assert.equal(target.anonymous, true);
    });

    it("copies a phase with new keys, open like its source", async () => {
        const { vm } = createEditor();
        await vm.ready;

        vm.duplicatePhase(0);

        const copy = vm.design.phases[1];
        assert.notEqual(copy.key, P1);
        assert.notEqual(copy.items[0].key, I1);
        assert.equal(vm.accordionState[copy.key], true);
    });
});

// Epic #1364, decision J (#1397): once a phase holds three semantic
// differentials, the editor stops offering another, with a note that names
// the limit.
describe("DesignEditorController at the limit of items per phase (#1397)", () => {
    const I3 = "55555555-5555-4555-8555-555555555555";
    const I4 = "66666666-6666-4666-8666-666666666666";

    function atLimit() {
        const document = storedDocument();
        document.phases[0].items = [sdItem(I1), sdItem(I3), sdItem(I4)];
        return document;
    }

    it("offers adding and copying while the phase has room", async () => {
        const { vm } = createEditor();
        await vm.ready;
        const target = vm.design.phases[0];

        assert.equal(vm.canAddItem(target), true);
        assert.equal(vm.canDuplicateItem(target, 0), true);
        vm.addItemToPhase(target);
        vm.duplicateItem(target, 0);
        assert.equal(target.items.length, 3);
        assert.equal(vm.canAddItem(target), false, "the phase now holds the limit");
        assert.equal(vm.canAddItem(vm.design.phases[1]), true, "each phase counts its own items");
    });

    it("disables adding and copying at the limit, and adds nothing if asked", async () => {
        const { vm } = createEditor({ document: atLimit() });
        await vm.ready;
        const target = vm.design.phases[0];

        assert.equal(vm.canAddItem(target), false);
        assert.deepEqual([0, 1, 2].map(index => vm.canDuplicateItem(target, index)), [false, false, false]);
        vm.addItemToPhase(target);
        vm.duplicateItem(target, 1);
        assert.deepEqual(target.items.map(item => item.key), [I1, I3, I4]);

        vm.removeItem(target, 2);
        assert.equal(vm.canAddItem(target), true, "deleting an item makes room again");
    });

    it("names the limit in the note it shows", async () => {
        const { vm } = createEditor({ document: atLimit() });
        await vm.ready;

        assert.deepEqual(vm.itemLimitNote,
            { key: "design_item_limit_semantic_differential", params: { limit: 3 } });
    });

    it("wires the button, the note and the duplicator in the editor's template", () => {
        const template = readFileSync(
            new URL("../../../../static/views/teacher/design.edit.html", import.meta.url), "utf8");

        assert.match(template,
            /ng-click="dec\.addItemToPhase\(phase\)"\s+ng-disabled="!dec\.canAddItem\(phase\)"/u);
        assert.match(template,
            /ng-if="!dec\.canAddItem\(phase\)">\s*\{\{ dec\.itemLimitNote\.key \| translate:dec\.itemLimitNote\.params \}\}/u);
        assert.match(template, /can-duplicate="dec\.canDuplicateItem\(phase, \$index\)"/u);
        assert.equal(itemDuplicatorComponent.bindings.canDuplicate, "<?");
        assert.match(itemDuplicatorComponent.template,
            /class="btn btn-default btn-sm"[^>]*ng-disabled="\$ctrl\.canDuplicate === false"/u);
    });
});

describe("DesignEditorController with AI services the installation does not register (#1413)", () => {
    const CATALOG = [{ id: "argumentation-tutor" }];
    const REGISTERED = ["argumentation-tutor", "polyadic-agent"];

    function withServices(enabledServiceIds, configurations = {}) {
        const document = storedDocument();
        document.phases[0].externalServices = { enabledServiceIds, configurations };
        return document;
    }

    function catalogFor(scopes) {
        return scopes.includes("response") ? CATALOG : [];
    }

    it("lists the unlisted ids after the catalog's services, and shows the section", async () => {
        const { vm } = createEditor({
            document:                withServices(["mock-chat-agent", "argumentation-tutor"]),
            getServices:             async ({ scopes }) => catalogFor(scopes),
            getRegisteredServiceIds: async () => REGISTERED,
        });
        await vm.ready;
        const [first, second] = vm.design.phases;

        assert.deepEqual(vm.unlistedServiceIds(first), ["mock-chat-agent"]);
        assert.equal(vm.showsExternalServices(first), true);
        assert.deepEqual(vm.unlistedServiceIds(second), []);
    });

    it("shows the section for unlisted ids with an empty catalog, and hides it without them", async () => {
        const { vm } = createEditor({
            document:                withServices(["mock-chat-agent"]),
            getRegisteredServiceIds: async () => REGISTERED,
        });
        await vm.ready;
        const [first, second] = vm.design.phases;

        assert.equal(vm.showsExternalServices(first), true);
        assert.equal(vm.showsExternalServices(second), false);
    });

    it("removes an unlisted service with its settings, and saves the phase without it", async () => {
        const { vm, calls } = createEditor({
            document: withServices(["mock-chat-agent", "argumentation-tutor"], {
                "mock-chat-agent":     { persona: "skeptic" },
                "argumentation-tutor": { tutor_mode: "basic" },
            }),
            getServices:             async ({ scopes }) => catalogFor(scopes),
            getRegisteredServiceIds: async () => REGISTERED,
        });
        await vm.ready;
        const [first] = vm.design.phases;

        vm.removeUnlistedService(first, "mock-chat-agent");
        await vm.saveDesign();

        assert.deepEqual(vm.unlistedServiceIds(first), []);
        assert.deepEqual(calls.updates[0].document.phases[0].externalServices, {
            enabledServiceIds: ["argumentation-tutor"],
            configurations:    { "argumentation-tutor": { tutor_mode: "basic" } },
        });
    });

    it("calls no id unlisted when the catalog could not be loaded", async () => {
        const { vm } = await quietly(async () => {
            const editor = createEditor({
                document:    withServices(["argumentation-tutor"]),
                getServices: async () => {
                    throw new Error("offline");
                },
                getRegisteredServiceIds: async () => REGISTERED,
            });
            await editor.vm.ready;
            return editor;
        });

        assert.deepEqual(vm.unlistedServiceIds(vm.design.phases[0]), []);
        assert.equal(vm.showsExternalServices(vm.design.phases[0]), false);
    });

    it("calls no id unlisted when the registered ids could not be read (#1458)", async () => {
        const { vm } = await quietly(async () => {
            const editor = createEditor({
                document:                withServices(["mock-chat-agent", "argumentation-tutor"]),
                getServices:             async ({ scopes }) => catalogFor(scopes),
                getRegisteredServiceIds: async () => {
                    throw new Error("offline");
                },
            });
            await editor.vm.ready;
            return editor;
        });

        assert.deepEqual(vm.externalServices, CATALOG, "the catalog still loads");
        assert.deepEqual(vm.unlistedServiceIds(vm.design.phases[0]), []);
    });

    it("neither shows nor drops a registered service that is not usable now, and saves it (#1458)",
        async () => {
            // No usable service: the AI Additions connection is missing, or
            // the policy disables the adapter.
            const { vm, calls } = createEditor({
                document: withServices(["polyadic-agent"], {
                    "polyadic-agent": { persona: "skeptic" },
                }),
                getServices:             async () => [],
                getRegisteredServiceIds: async () => REGISTERED,
            });
            await vm.ready;
            const [first] = vm.design.phases;

            assert.deepEqual(vm.unlistedServiceIds(first), []);
            assert.equal(vm.showsExternalServices(first), false);

            await vm.saveDesign();

            assert.deepEqual(calls.updates[0].document.phases[0].externalServices, {
                enabledServiceIds: ["polyadic-agent"],
                configurations:    { "polyadic-agent": { persona: "skeptic" } },
            });
        });

    it("wires the section and the removal checkbox in the editor's template", () => {
        const template = readFileSync(
            new URL("../../../../static/views/teacher/design.edit.html", import.meta.url), "utf8");

        assert.match(template, /ng-if="dec\.showsExternalServices\(phase\)"/u);
        assert.match(template,
            /ng-repeat="serviceId in dec\.unlistedServiceIds\(phase\) track by serviceId"/u);
        assert.match(template, /ng-click="dec\.removeUnlistedService\(phase, serviceId\)"/u);
        assert.match(template, /'external_services_unlisted_note' \| translate/u);
    });
});

describe("DesignEditorController and the design's content revision (#1438)", () => {
    function detailAt(contentRevision, document = storedDocument()) {
        return { design: document, id: 8, caseId: 4, languageCode: "es_CL", inUse: false,
            complete: true, completenessErrors: [], contentRevision };
    }

    function designChangedError(contentRevision) {
        return Object.assign(new Error("HTTP 409"), {
            status: 409,
            data:   { error: "The design changed…", code: "DESIGN_CHANGED", contentRevision },
        });
    }

    it("sends the revision it loaded, and the one each save answers", async () => {
        const answers = [{ saved: true, contentRevision: 5 }, { saved: true, contentRevision: 5 }];
        const { vm, calls } = createEditor({
            detail: detailAt(4),
            update: async () => answers.shift(),
        });
        await vm.ready;
        assert.equal(vm.contentRevision, 4);

        vm.design.title = "Renamed";
        await vm.saveDesign();
        assert.equal(vm.contentRevision, 5);
        await vm.saveDesign();

        assert.deepEqual(calls.updates.map(update => update.options),
            [{ expectedContentRevision: 4 }, { expectedContentRevision: 5 }]);
    });

    it("sends no revision when it does not know one", async () => {
        const { vm, calls } = createEditor({ update: async () => true });
        await vm.ready;
        assert.equal(vm.contentRevision, null, "the detail has none");

        await vm.saveDesign();

        assert.deepEqual(calls.updates[0].options, {});
        assert.equal(vm.contentRevision, null, "an answer without a revision leaves none");
    });

    it("explains a save refused as DESIGN_CHANGED, keeps the edits, and never saves again on its own",
        async () => {
            const { vm, calls } = await quietly(async () => {
                const editor = createEditor({
                    detail: detailAt(4),
                    update: async () => {
                        throw designChangedError(6);
                    },
                });
                await editor.vm.ready;
                editor.vm.design.title = "Edited here";
                await editor.vm.saveDesign();
                await settle();
                return editor;
            });

            assert.deepEqual(vm.designChanged, { contentRevision: 6 });
            assert.equal(vm.design.title, "Edited here", "the unsaved edits stay until reloaded");
            assert.equal(vm.contentRevision, 4, "the loaded revision stays");
            assert.equal(calls.updates.length, 1);
            assert.equal(calls.toasts.at(-1).message, "save_design_changed");
        });

    it("reloads the stored design on request, discarding the unsaved edits", async () => {
        const carried = storedDocument();
        carried.phases[0].items[0].definition.q_text = "Carried from an activity";
        const detail = detailAt(4);
        const { vm, calls } = await quietly(async () => {
            const editor = createEditor({
                detail,
                update: async () => {
                    throw designChangedError(6);
                },
            });
            await editor.vm.ready;
            editor.vm.design.title = "Edited here";
            await editor.vm.saveDesign();
            await settle();
            return editor;
        });
        // The design as stored now, with the change carried meanwhile.
        Object.assign(detail, detailAt(6, carried));

        await vm.reloadStoredDesign();

        assert.equal(vm.designChanged, null);
        assert.equal(vm.design.title, "Design");
        assert.equal(vm.design.phases[0].items[0].definition.q_text, "Carried from an activity");
        assert.equal(vm.contentRevision, 6);
        assert.equal(calls.listReloads, 1, "the list is read again for the tags");
        assert.equal(calls.updates.length, 1, "nothing is saved");
    });

    it("sends one request for a second save while the first is in flight (#1458)", async () => {
        let answer;
        const { vm, calls } = createEditor({
            detail: detailAt(4),
            update: () => new Promise((resolve) => {
                answer = resolve;
            }),
        });
        await vm.ready;

        vm.design.title = "Renamed";
        const first = vm.saveDesign();
        assert.equal(vm.saving, true);
        await vm.saveDesign();
        assert.equal(calls.updates.length, 1, "the second click sends nothing");

        answer({ saved: true, contentRevision: 5 });
        await first;

        assert.equal(vm.saving, false);
        assert.equal(vm.designChanged, null, "no DESIGN_CHANGED notice");
        assert.equal(vm.contentRevision, 5);
    });

    it("saves again once the first save answered, with its revision (#1458)", async () => {
        const answers = [{ saved: true, contentRevision: 5 }, { saved: true, contentRevision: 6 }];
        const { vm, calls } = createEditor({
            detail: detailAt(4),
            update: async () => answers.shift(),
        });
        await vm.ready;

        await vm.saveDesign();
        vm.design.title = "Typed after the first save";
        await vm.saveDesign();

        assert.deepEqual(calls.updates.map(update => update.options),
            [{ expectedContentRevision: 4 }, { expectedContentRevision: 5 }]);
        assert.equal(vm.contentRevision, 6);
    });

    it("lets the teacher save again after a refused save", async () => {
        let refuse = true;
        const { vm, calls } = await quietly(async () => {
            const editor = createEditor({
                detail: detailAt(4),
                update: async () => {
                    if (refuse) {
                        throw designChangedError(6);
                    }
                    return { saved: true, contentRevision: 7 };
                },
            });
            await editor.vm.ready;
            await editor.vm.saveDesign();
            await settle();
            return editor;
        });

        assert.equal(vm.saving, false);
        refuse = false;
        await vm.saveDesign();
        assert.equal(calls.updates.length, 2);
    });

    it("disables the Save button while a save is in flight (#1458)", () => {
        const template = readFileSync(
            new URL("../../../../static/views/teacher/design.edit.html", import.meta.url), "utf8");

        assert.match(template,
            /<button class="btn btn-default btn-sm" ng-click="dec\.saveDesign\(\)" ng-disabled="dec\.saving">/u);
    });

    it("wires the notice and its reload button in the editor's template", () => {
        const template = readFileSync(
            new URL("../../../../static/views/teacher/design.edit.html", import.meta.url), "utf8");

        assert.match(template, /<div class="row" ng-if="dec\.designChanged">/u);
        assert.match(template, /\{\{ 'design_editor_changed_text' \| translate \}\}/u);
        assert.match(template,
            /class="btn btn-default btn-sm" ng-click="dec\.reloadStoredDesign\(\)"/u);
    });
});
