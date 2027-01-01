// The designs API returns the stored document beside the row's fields
// (#1326, epic #1321), and merges nothing into the document.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { designFromOwnRow, normalizeDesignRow } from "../design-listing.js";

const DOCUMENT = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Design",
    phases:        [],
});

describe("normalizeDesignRow (#1326)", () => {
    it("returns the stored document as it is, parsed when stored as text", () => {
        const listed = normalizeDesignRow({ id: 1, design: JSON.stringify(DOCUMENT), user_owned: true });

        assert.deepEqual(listed.design, DOCUMENT);
    });

    it("does not let the document's fields reach the top level", () => {
        const listed = normalizeDesignRow({
            id:         1,
            design:     { ...DOCUMENT, id: 99, caseId: 5, visibility: "public" },
            visibility: "private",
            case_id:    null,
            user_owned: true,
        });

        assert.equal(listed.id, 1);
        assert.equal(listed.caseId, null);
        assert.equal(listed.visibility, "private");
        assert.equal(listed.design.id, 99, "the document itself is untouched");
    });

    it("leaves the stored object unchanged", () => {
        const stored = JSON.parse(JSON.stringify(DOCUMENT));

        normalizeDesignRow({ id: 1, design: stored, user_owned: false, creator_name: "Ana" });

        assert.deepEqual(stored, DOCUMENT);
    });
});

describe("designFromOwnRow (#1326)", () => {
    const row = {
        id:                  4,
        design_uuid:         "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        design:              DOCUMENT,
        creator:             7,
        visibility:          "public",
        archived:            false,
        case_id:             9,
        language_code:       null,
        license_code:        null,
        created_at:          new Date("2026-04-01T12:00:00Z"),
        complete:            true,
        completeness_errors: [],
    };

    it("gives the document and the row's own columns", () => {
        assert.deepEqual(designFromOwnRow(row, 7), {
            design:             DOCUMENT,
            id:                 4,
            uuid:               "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
            public:             true,
            visibility:         "public",
            archived:           false,
            caseId:             9,
            languageCode:       "es_CL",
            licenseCode:        "CC-BY-SA-4.0",
            attributionText:    null,
            userOwned:          true,
            createdAt:          "2026-04-01T12:00:00.000Z",
            complete:           true,
            completenessErrors: [],
            available:          true,
            inUse:              false,
        });
    });

    it("says whether activities use the design (epic #1364)", () => {
        assert.equal(designFromOwnRow({ ...row, in_use: true }, 7).inUse, true);
        assert.equal(designFromOwnRow({ ...row, in_use: false }, 7).inUse, false);
    });

    it("says whether the reader created the design", () => {
        assert.equal(designFromOwnRow(row, 8).userOwned, false);
        assert.equal(designFromOwnRow({ ...row, creator: null }, 7).userOwned, false);
    });
});
