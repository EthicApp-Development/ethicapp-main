import assert from "node:assert/strict";
import test from "node:test";
import { buildDesignCopyDocument } from "../design-copy.js";

function sourceDesign() {
    return {
        id:         42,
        // A document saved from the listed design carries its UUID (#1297).
        uuid:       "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        type:       "semantic_differential",
        public:     true,
        visibility: "public",
        locked:     true,
        // And the row-derived fields of the listed design, its case
        // author's email included (epic #1296).
        associatedCase:     { id: 9, authorEmail: "colleague@example.org" },
        sourceDesignAuthor: "Olga Other",
        metainfo:   { title: "Caso Sebastián", author: "Teacher" },
        phases:     [{
            mode:             "individual",
            externalServices: {
                enabledServiceIds: ["polyadic-devils-advocate"],
                configurations:    {
                    "polyadic-devils-advocate": {
                        pipeline_type: "devilsAdvocate",
                        llm_tier:      "basic",
                    },
                    "argumentation-tutor-system": { llm_tier: "advanced" },
                },
            },
        }],
    };
}

test("buildDesignCopyDocument keeps phase external service configurations (#729)", () => {
    const copy = buildDesignCopyDocument(sourceDesign(), { title: "Caso Sebastián (copia)" });

    assert.deepEqual(copy.phases, sourceDesign().phases);
});

test("buildDesignCopyDocument drops the row's fields and resets sharing and title only", () => {
    const copy = buildDesignCopyDocument(sourceDesign(), { title: "Caso Sebastián (copia)" });

    for (const field of ["id", "uuid", "visibility", "associatedCase", "sourceDesignAuthor"]) {
        assert.equal(Object.hasOwn(copy, field), false, field);
    }
    assert.equal(copy.public, false);
    assert.equal(copy.locked, false);
    assert.deepEqual(copy.metainfo, { title: "Caso Sebastián (copia)", author: "Teacher" });
    assert.equal(copy.type, "semantic_differential");
});

test("buildDesignCopyDocument does not share or modify the source document", () => {
    const source = sourceDesign();
    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    const { configurations } = copy.phases[0].externalServices;
    configurations["polyadic-devils-advocate"].llm_tier = "advanced";

    assert.deepEqual(source, sourceDesign());
});

test("buildDesignCopyDocument tolerates designs without metainfo", () => {
    const source = sourceDesign();
    delete source.metainfo;

    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    assert.deepEqual(copy.metainfo, { title: "Copy" });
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
    source.phases[0].durationMinutes = 25;
    source.phases.push({ mode: "team", stdntAmount: 3 });

    const copy = buildDesignCopyDocument(source, { title: "Copy" });

    assert.equal(copy.phases[0].durationMinutes, 25);
    assert.equal(Object.hasOwn(copy.phases[1], "durationMinutes"), false);
});

// An imported copy stores no colleague's address (#1342): the source
// author's `metainfo.email` stays behind, and the author's name stays as
// attribution.
test("buildDesignCopyDocument drops the source author's email and keeps the rest of metainfo", () => {
    const source = sourceDesign();
    source.metainfo = {
        title:         "Caso Sebastián",
        author:        "Olga Other",
        institution:   "Universidad",
        creation_date: 1767225600000,
        email:         "olga.other@example.org",
    };

    const copy = buildDesignCopyDocument(source, { title: "Caso Sebastián (copia)" });

    assert.deepEqual(copy.metainfo, {
        title:         "Caso Sebastián (copia)",
        author:        "Olga Other",
        institution:   "Universidad",
        creation_date: 1767225600000,
    });
    assert.equal(source.metainfo.email, "olga.other@example.org", "the source is unchanged");
});
