// The editor's object and the designs API (#1326): built from a listed design,
// split back into the document and the column fields when saved.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    EDITOR_ROW_FIELDS,
    columnsFromEditableDesign,
    documentFromEditableDesign,
    editableDesignFromEntry,
} from "../design-editor-entry.js";

function entry() {
    return {
        design: {
            type:     "semantic_differential",
            valid:    true,
            metainfo: { title: "Design" },
            phases:   [{ mode: "individual", questions: [] }],
        },
        id:             12,
        caseId:         4,
        tags:           [{ id: 1, label: "Privacy" }],
        languageCode:   "es_CL",
        locked:         false,
        userOwned:      true,
        visibility:     "private",
        archived:       false,
        associatedCase: { id: 4, authorEmail: "case.author@example.org" },
        licenseCode:    "CC-BY-SA-4.0",
    };
}

describe("editableDesignFromEntry", () => {
    it("copies the document and adds the row's fields the editor shows", () => {
        const editable = editableDesignFromEntry(entry());

        assert.deepEqual(editable.phases, entry().design.phases);
        assert.equal(editable.id, 12);
        assert.equal(editable.caseId, 4);
        assert.deepEqual(editable.tags, [{ id: 1, label: "Privacy" }]);
        assert.equal(editable.languageCode, "es_CL");
        assert.equal(Object.hasOwn(editable, "associatedCase"), false, "only the editor's fields");
        assert.equal(Object.hasOwn(editable, "licenseCode"), false);
    });

    it("does not share objects with the listed design", () => {
        const listed = entry();
        const editable = editableDesignFromEntry(listed);

        editable.phases[0].mode = "team";
        editable.tags.push({ id: 2 });

        assert.deepEqual(listed, entry());
    });

    it("gives empty tags and no case when the row has none, and null without a design", () => {
        const editable = editableDesignFromEntry({ id: 3, design: { phases: [] } });
        assert.deepEqual(editable.tags, []);
        assert.equal(editable.caseId, null);
        assert.equal(editableDesignFromEntry(null), null);
    });
});

describe("saving the editor's object", () => {
    it("sends the document without any row field", () => {
        const editable = editableDesignFromEntry(entry());
        editable.caseId = 8;

        const document = documentFromEditableDesign(editable);

        assert.deepEqual(document, entry().design);
        for (const field of EDITOR_ROW_FIELDS) {
            assert.equal(Object.hasOwn(document, field), false, field);
        }
    });

    it("sends the case, language and tags as column fields", () => {
        const editable = editableDesignFromEntry(entry());
        editable.caseId = 8;
        editable.languageCode = "en_US";

        assert.deepEqual(columnsFromEditableDesign(editable), {
            caseId:       8,
            languageCode: "en_US",
            tags:         [{ id: 1, label: "Privacy" }],
        });
        assert.deepEqual(columnsFromEditableDesign({}), { caseId: null, languageCode: undefined, tags: [] });
    });
});
