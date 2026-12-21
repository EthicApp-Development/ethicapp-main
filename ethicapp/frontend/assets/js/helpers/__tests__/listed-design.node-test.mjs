// A listed design (#1326, epic #1321): the v2 document under `design`, the
// row's fields beside it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    isListedDesignValid,
    launchSessionFields,
    listedDesignDocument,
    listedDesignPhases,
    listedDesignTitle,
    phaseItems,
} from "../listed-design.js";

const ENTRY = {
    id:     4,
    caseId: 9,
    design: {
        schemaVersion: "ethicapp-design/v2",
        title:         "  Reporting a colleague ",
        phases:        [
            { key: "p1", items: [{ key: "i1", type: "semantic-differential" }] },
            { key: "p2", items: [] },
        ],
    },
};

describe("listed design readers", () => {
    it("read the document's root title, trimmed, and its phases", () => {
        assert.equal(listedDesignDocument(ENTRY), ENTRY.design);
        assert.equal(listedDesignTitle(ENTRY), "Reporting a colleague");
        assert.deepEqual(listedDesignPhases(ENTRY).map(phase => phase.key), ["p1", "p2"]);
        assert.deepEqual(phaseItems(ENTRY.design.phases[0]).map(item => item.key), ["i1"]);
    });

    it("read nothing from metainfo or from the row", () => {
        const v1 = { id: 1, title: "Row title", phases: [{}], design: { metainfo: { title: "V1" } } };
        assert.equal(listedDesignTitle(v1), "");
        assert.deepEqual(listedDesignPhases(v1), []);
    });

    it("answer empty values for a missing design or document", () => {
        for (const entry of [null, undefined, {}, { design: null }, { design: [] }]) {
            assert.equal(listedDesignDocument(entry), null);
            assert.equal(listedDesignTitle(entry), "");
            assert.deepEqual(listedDesignPhases(entry), []);
        }
        assert.deepEqual(phaseItems({}), []);
    });

    it("say a design is valid only when its document says so", () => {
        assert.equal(isListedDesignValid({ design: { valid: true } }), true);
        assert.equal(isListedDesignValid({ design: { valid: false } }), false);
        assert.equal(isListedDesignValid({ valid: true, design: {} }), false, "not a row field");
        assert.equal(isListedDesignValid(null), false);
    });
});

describe("launchSessionFields", () => {
    it("names the session after the title, with type T without a rankable list", () => {
        assert.deepEqual(launchSessionFields(ENTRY), { name: "Reporting a colleague", type: "T" });
    });

    it("gives type R to a design with a rankable list", () => {
        const ranking = {
            design: { title: "Order", phases: [{ items: [{ type: "rankable-list" }] }] },
        };
        assert.deepEqual(launchSessionFields(ranking), { name: "Order", type: "R" });
    });
});
