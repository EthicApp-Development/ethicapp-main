import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { URL } from "node:url";
import { buildDesignCopyDocument } from "../design-copy.js";
import { ROW_DERIVED_DESIGN_FIELDS } from "../design-document.js";

const V2_EXAMPLE = JSON.parse(fs.readFileSync(new URL(
    "../../../../canonical-schemas/design/examples/ethicapp-design-v2/valid/mixed-item-types.json",
    import.meta.url
), "utf8"));

// A v2 document (#1326, epic #1321): keyed phases and items, a rankable list
// with keyed elements, and a phase with AI service settings.
function sourceDesign() {
    const document = JSON.parse(JSON.stringify(V2_EXAMPLE));
    document.phases[0].externalServices = {
        enabledServiceIds: ["polyadic-devils-advocate"],
        configurations:    {
            "polyadic-devils-advocate": {
                pipeline_type: "devilsAdvocate",
                llm_tier:      "basic",
            },
            "argumentation-tutor-system": { llm_tier: "advanced" },
        },
        contextItemKeys: [document.phases[0].items[0].key],
    };
    return document;
}

function allKeys(document) {
    return document.phases.flatMap(phase => [
        phase.key,
        ...phase.items.flatMap(item => [
            item.key,
            ...(item.definition.elements ?? []).map(element => element.key),
        ]),
    ]);
}

test("buildDesignCopyDocument keeps every phase, item and rankable-list element key (#1326)", () => {
    const source = sourceDesign();

    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    assert.deepEqual(allKeys(copy), allKeys(source));
    assert.equal(allKeys(source).length, 9);
    assert.deepEqual(copy.phases[1].prevPhasesResponse, source.phases[1].prevPhasesResponse);
    assert.deepEqual(copy.phases[0].externalServices.contextItemKeys,
        source.phases[0].externalServices.contextItemKeys);
});

test("buildDesignCopyDocument changes the root title and nothing else", () => {
    const copy = buildDesignCopyDocument(sourceDesign(), { title: "Reporting a colleague (copia)" });

    assert.deepEqual(copy, { ...sourceDesign(), title: "Reporting a colleague (copia)" });
    assert.equal(Object.hasOwn(copy, "metainfo"), false, "no metainfo is written");
});

test("buildDesignCopyDocument keeps phase external service configurations (#729)", () => {
    const copy = buildDesignCopyDocument(sourceDesign(), { title: "Copy" });

    assert.deepEqual(copy.phases, sourceDesign().phases);
});

test("buildDesignCopyDocument does not share or modify the source document", () => {
    const source = sourceDesign();
    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    const { configurations } = copy.phases[0].externalServices;
    configurations["polyadic-devils-advocate"].llm_tier = "advanced";
    copy.phases[1].items[0].definition.elements[0].name = "Changed";

    assert.deepEqual(source, sourceDesign());
});

// Comparing modes in a study (#870): the copy keeps the phase's tutor mode,
// and changing it in the copy leaves the source as it was.
test("buildDesignCopyDocument keeps the tutor's evaluation mode, independently of the source", () => {
    const source = sourceDesign();
    source.phases[0].externalServices.enabledServiceIds.push("argumentation-tutor-system");
    source.phases[0].externalServices.configurations["argumentation-tutor-system"] = {
        llm_tier:        "advanced",
        evaluation_mode: "basic",
    };

    const copy = buildDesignCopyDocument(source, { title: "Copy" });
    const tutorConfiguration = () => copy.phases[0].externalServices
        .configurations["argumentation-tutor-system"];

    assert.equal(tutorConfiguration().evaluation_mode, "basic");
    tutorConfiguration().evaluation_mode = "enhanced";
    assert.equal(source.phases[0].externalServices
        .configurations["argumentation-tutor-system"].evaluation_mode, "basic");
});

// Durations survive duplicating and importing a design (#1107): the copy
// keeps each phase's durationMinutes and phases without one stay untimed.
test("buildDesignCopyDocument keeps each phase's duration", () => {
    const source = sourceDesign();

    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    assert.equal(copy.phases[0].durationMinutes, 15);
    assert.equal(Object.hasOwn(copy.phases[1], "durationMinutes"), false);
});

// A v1 document the cutover has not converted yet (#1355): the copy is the
// one made before #1326 (via #1351). Addresses are placeholders.
function sourceDesignV1() {
    return {
        id:                 42,
        // A document saved from the listed design carries its UUID (#1297).
        uuid:               "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        type:               "semantic_differential",
        public:             true,
        visibility:         "public",
        locked:             true,
        complete:           true,
        // The row-derived fields of the listed design, its case author's
        // email included (epic #1296).
        associatedCase:     { id: 9, authorEmail: "case-author@example.org" },
        sourceDesignAuthor: "Source Author",
        metainfo:           {
            title:  "Reporting a colleague",
            author: "Source Author",
            email:  "source-author@example.org",
        },
        phases:             [{
            mode:             "individual",
            durationMinutes:  25,
            externalServices: {
                enabledServiceIds: ["polyadic-devils-advocate"],
                configurations:    { "polyadic-devils-advocate": { llm_tier: "basic" } },
            },
        }],
    };
}

test("buildDesignCopyDocument: a v1 copy holds no email and no row-derived field (#1355)", () => {
    const copy = buildDesignCopyDocument(sourceDesignV1(), { title: "Reporting a colleague (copy)" });

    for (const field of ROW_DERIVED_DESIGN_FIELDS) {
        assert.equal(Object.hasOwn(copy, field), false, field);
    }
    assert.equal(JSON.stringify(copy).includes("@"), false, "no address is left anywhere");
    assert.deepEqual(copy, {
        type:     "semantic_differential",
        title:    "Reporting a colleague (copy)",
        public:   false,
        locked:   false,
        metainfo: { title: "Reporting a colleague (copy)", author: "Source Author" },
        phases:   sourceDesignV1().phases,
    });
});

test("buildDesignCopyDocument: a v1 copy without metainfo gets the title in a new one", () => {
    const source = sourceDesignV1();
    delete source.metainfo;

    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    assert.deepEqual(copy.metainfo, { title: "Copy" });
    assert.equal(copy.title, "Copy");
});

test("buildDesignCopyDocument: a v1 copy does not change its source", () => {
    const source = sourceDesignV1();
    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    copy.phases[0].externalServices.configurations["polyadic-devils-advocate"].llm_tier = "advanced";

    assert.deepEqual(source, sourceDesignV1());
});

test("buildDesignCopyDocument: a v2 copy keeps every field and key of its source, and adds none (#1355)", () => {
    const source = sourceDesign();

    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    assert.deepEqual(Object.keys(copy).sort(), Object.keys(source).sort());
    assert.deepEqual(allKeys(copy), allKeys(source));
    for (const field of ["public", "locked", "metainfo"]) {
        assert.equal(Object.hasOwn(copy, field), false, field);
    }
});
