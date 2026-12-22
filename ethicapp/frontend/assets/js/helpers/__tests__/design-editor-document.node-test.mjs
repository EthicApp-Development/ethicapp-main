// What the design editor edits (#1329): the v2 document, and the column
// fields beside it; and the designs it cannot edit.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    designEditorSupport,
    designLayoutSignature,
    editorColumnsFromEntry,
    editorDocumentFromEntry,
} from "../design-editor-document.js";

const clone = value => JSON.parse(JSON.stringify(value));

const DOCUMENT = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Design",
    phases:        [{ key: "p1", items: [{ key: "i1", type: "semantic-differential" }] }],
});

describe("editorDocumentFromEntry (#1329)", () => {
    it("copies the document alone, without the row's fields", () => {
        const entry = { design: clone(DOCUMENT), id: 4, caseId: 2, locked: false };

        const document = editorDocumentFromEntry(entry);

        assert.deepEqual(document, DOCUMENT);
        document.phases[0].key = "changed";
        assert.equal(entry.design.phases[0].key, "p1", "the answer is not changed");
        assert.equal(editorDocumentFromEntry({ design: null }), null);
        assert.equal(editorDocumentFromEntry(null), null);
    });
});

describe("editorColumnsFromEntry (#1329)", () => {
    it("takes the case and language from the detail and the tags from the list", () => {
        const tags = [{ id: 9, label: "Privacy" }];

        const columns = editorColumnsFromEntry({ caseId: 3, languageCode: "es_CL" }, { tags, caseId: 7 });

        assert.deepEqual(columns, { caseId: 3, tags, languageCode: "es_CL" });
        assert.notEqual(columns.tags, tags);
    });

    it("falls back to the list, then to no case, no tags and the default language", () => {
        assert.deepEqual(editorColumnsFromEntry({ caseId: null }, null, "en_US"),
            { caseId: null, tags: [], languageCode: "en_US" });
        assert.deepEqual(editorColumnsFromEntry({}, { caseId: 5, languageCode: "es_CL", tags: [] }),
            { caseId: 5, tags: [], languageCode: "es_CL" });
    });
});

describe("designEditorSupport (#1329)", () => {
    it("edits v2 documents of semantic differential items, empty phases included", () => {
        assert.deepEqual(designEditorSupport(DOCUMENT), { editable: true });
        assert.deepEqual(designEditorSupport({ ...DOCUMENT, phases: [{ key: "p", items: [] }] }),
            { editable: true });
        assert.deepEqual(designEditorSupport({ ...DOCUMENT, phases: [] }), { editable: true });
    });

    it("does not edit a v1 document", () => {
        const v1 = { type: "semantic_differential", metainfo: { title: "D" }, phases: [] };

        assert.deepEqual(designEditorSupport(v1), { editable: false, reasonKey: "design_editor_not_v2" });
        assert.equal(designEditorSupport(null).editable, false);
    });

    it("does not edit a design with rankable-list items, not available yet (decision D)", () => {
        const ranking = { ...DOCUMENT, phases: [{ key: "p", items: [{ key: "i", type: "rankable-list" }] }] };

        // The warning says what the library's badge and its tooltip say (#1331).
        assert.deepEqual(designEditorSupport(ranking), {
            editable:  false,
            reasonKey: "designs_unavailable_tooltip",
            badgeKey:  "designs_status_unavailable",
        });
    });
});

describe("designLayoutSignature (#1329)", () => {
    it("changes when phases or items move, and not when texts change", () => {
        const document = {
            phases: [
                { key: "p1", instructions: "", items: [{ key: "i1" }, { key: "i2" }] },
                { key: "p2", items: [] },
            ],
        };
        const before = designLayoutSignature(document);

        document.phases[0].instructions = "Read";
        assert.equal(designLayoutSignature(document), before);

        document.phases[0].items.reverse();
        assert.notEqual(designLayoutSignature(document), before);
        assert.equal(designLayoutSignature(null), "");
    });
});
