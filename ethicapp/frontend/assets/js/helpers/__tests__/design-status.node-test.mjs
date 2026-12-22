// The designs table's status helper (#974, epic #966): status, error and
// activity counts, the shared and archived flags, and the imported copy of a
// shared design.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    activityCountsByDesign,
    countDesignErrors,
    deriveDesignStatus,
    deriveImportState,
    findImportedCopy,
    importedCopiesBySource,
} from "../design-status.js";
import { listedDesign } from "./fake-listed-design.mjs";

function design(id, overrides = {}) {
    return listedDesign({
        id,
        userOwned:            true,
        archived:             false,
        valid:                true,
        inUse:                false,
        public:               false,
        visibility:           "private",
        originalDesignId:     null,
        importedFromDesignId: null,
        title:                `Design ${id}`,
        phases:               [],
        ...overrides,
    });
}

// A design stored incomplete with three completeness errors (#1325), as
// GET /designs/:id returns them.
function designWithThreeErrors(id, overrides = {}) {
    return design(id, {
        valid:              false,
        completenessErrors: [
            { code: "empty-text", path: "/phases/0/items/0/definition/q_text" },
            { code: "empty-text", path: "/phases/0/items/0/definition/r_pole" },
            { code: "empty-text", path: "/phases/1/instructions" },
        ],
        ...overrides,
    });
}

describe("countDesignErrors (#974, #1325)", () => {
    it("counts nothing for a complete design", () => {
        assert.equal(countDesignErrors(design(1)), 0);
    });

    it("counts the stored completeness errors", () => {
        assert.equal(countDesignErrors(designWithThreeErrors(1)), 3);
    });

    it("counts nothing when the answer carries no errors, as the list", () => {
        assert.equal(countDesignErrors(design(1, { valid: false })), 0);
    });
});

describe("activityCountsByDesign (#974)", () => {
    it("counts the activities of each design, in either spelling", () => {
        const counts = activityCountsByDesign([
            { id: 1, designId: 10 },
            { id: 2, designId: 10 },
            { id: 3, designid: "11" },
            { id: 4, designId: null },
        ]);
        assert.equal(counts.get(10), 2);
        assert.equal(counts.get(11), 1);
        assert.equal(counts.size, 2);
    });

    it("is empty without activities", () => {
        assert.equal(activityCountsByDesign(undefined).size, 0);
    });
});

describe("deriveDesignStatus (#974)", () => {
    it("says a valid design is ready", () => {
        assert.deepEqual(deriveDesignStatus(design(1)), {
            status:        "ready",
            errorCount:    0,
            activityCount: 0,
            inUse:         false,
            shared:        false,
            archived:      false,
            own:           true,
        });
    });

    it("says a design with errors has errors, with their number", () => {
        const status = deriveDesignStatus(designWithThreeErrors(1));
        assert.equal(status.status, "errors");
        assert.equal(status.errorCount, 3);
    });

    it("follows the stored completeness, as the launch wizard does", () => {
        // The list carries no errors: "With errors" without a number.
        const listed = deriveDesignStatus(design(1, { valid: false }));
        assert.equal(listed.status, "errors");
        assert.equal(listed.errorCount, 0);

        // A design not yet saved as v2 has no completeness.
        const missing = deriveDesignStatus(design(1, { valid: null }));
        assert.equal(missing.status, "errors");

        // The document's v1 `valid` flag is not read.
        const v1Flag = deriveDesignStatus({ ...design(1, { valid: null }), design: { valid: true } });
        assert.equal(v1Flag.status, "errors");
    });

    it("says a design used by activities is in use, with their number", () => {
        const counts = activityCountsByDesign([{ designId: 1 }, { designId: 1 }, { designId: 2 }]);
        const status = deriveDesignStatus(design(1, { inUse: true }), counts);
        assert.equal(status.status, "in-use");
        assert.equal(status.activityCount, 2);
        assert.equal(status.errorCount, 0);
    });

    // An edit can leave a launched design incomplete (#1368); the launch
    // wizard leaves it out, so "With errors" lists it.
    it("puts errors before in use, and keeps whether it is in use", () => {
        const counts = activityCountsByDesign([{ designId: 1 }]);
        const status = deriveDesignStatus(designWithThreeErrors(1), counts);
        assert.equal(status.status, "errors");
        assert.equal(status.errorCount, 3);
        assert.equal(status.inUse, true);
        assert.equal(status.activityCount, 1);
    });

    it("says a design the server reports in use is in use even without activities of this teacher", () => {
        const status = deriveDesignStatus(design(1, { inUse: true }));
        assert.equal(status.status, "in-use");
        assert.equal(status.activityCount, 0);
    });

    it("flags a shared design and keeps its status", () => {
        const status = deriveDesignStatus(design(1, { public: true, visibility: "public" }));
        assert.equal(status.shared, true);
        assert.equal(status.status, "ready");
    });

    it("flags an archived design and keeps its status", () => {
        const status = deriveDesignStatus(designWithThreeErrors(1, { archived: true }));
        assert.equal(status.archived, true);
        assert.equal(status.status, "errors");
        assert.equal(status.errorCount, 3);
    });

    it("says whether the design is the teacher's own", () => {
        assert.equal(deriveDesignStatus(design(1, { userOwned: false })).own, false);
    });
});

// A converted ranking design (#1331): the server says `available: false`, and
// stores it incomplete.
describe("deriveDesignStatus, a design not available yet (#1331)", () => {
    function unavailable(id, overrides = {}) {
        return design(id, { valid: false, available: false, ...overrides });
    }

    it("says it is unavailable, not with errors", () => {
        const status = deriveDesignStatus(unavailable(1));
        assert.equal(status.status, "unavailable");
        assert.equal(status.errorCount, 0);
        assert.equal(status.inUse, false);
    });

    it("puts unavailable before in use, and keeps whether it is in use", () => {
        const counts = activityCountsByDesign([{ designId: 1 }, { designId: 1 }]);
        const status = deriveDesignStatus(unavailable(1, { inUse: true }), counts);
        assert.equal(status.status, "unavailable");
        assert.equal(status.inUse, true);
        assert.equal(status.activityCount, 2);
    });

    it("keeps the archived flag", () => {
        const status = deriveDesignStatus(unavailable(1, { archived: true }));
        assert.equal(status.status, "unavailable");
        assert.equal(status.archived, true);
    });

    it("does not mark a design whose answer says nothing about availability", () => {
        assert.equal(deriveDesignStatus(design(1, { available: null })).status, "ready");
        assert.equal(deriveDesignStatus(design(1)).status, "ready");
        assert.equal(deriveDesignStatus(design(1, { available: true })).status, "ready");
    });
});

describe("importedCopiesBySource and findImportedCopy (#974)", () => {
    const shared = design(50, {
        userOwned: false, public: true, visibility: "public", importable: true,
    });

    it("finds the teacher's import of a shared design", () => {
        const copy = design(60, { importedFromDesignId: 50, originalDesignId: 50 });
        const copies = importedCopiesBySource([shared, copy, design(61)]);
        assert.equal(findImportedCopy(shared, copies), copy);
    });

    it("finds a copy of the teacher's copy through originalDesignId", () => {
        const copyOfCopy = design(62, { importedFromDesignId: 60, originalDesignId: 50 });
        const copies = importedCopiesBySource([shared, copyOfCopy]);
        assert.equal(findImportedCopy(shared, copies), copyOfCopy);
    });

    it("prefers the direct import, then an active copy, then the newest", () => {
        const direct = design(60, { importedFromDesignId: 50, originalDesignId: 50 });
        const copyOfCopy = design(70, { importedFromDesignId: 60, originalDesignId: 50 });
        assert.equal(
            findImportedCopy(shared, importedCopiesBySource([copyOfCopy, direct])),
            direct,
        );

        const archived = design(80, { importedFromDesignId: 50, archived: true });
        assert.equal(
            findImportedCopy(shared, importedCopiesBySource([archived, direct])),
            direct,
        );

        const newer = design(90, { importedFromDesignId: 50 });
        assert.equal(
            findImportedCopy(shared, importedCopiesBySource([direct, newer])),
            newer,
        );
    });

    it("ignores other teachers' designs and copies whose source was deleted", () => {
        const othersCopy = design(60, { userOwned: false, importedFromDesignId: 50 });
        const orphan = design(61, { importedFromDesignId: null, originalDesignId: null });
        const copies = importedCopiesBySource([shared, othersCopy, orphan]);
        assert.equal(findImportedCopy(shared, copies), null);
    });
});

describe("deriveImportState (#974)", () => {
    const shared = (overrides) => design(50, {
        userOwned: false, public: true, visibility: "public", ...overrides,
    });

    it("offers import for an importable design", () => {
        assert.deepEqual(
            deriveImportState(shared({ importable: true }), new Map()),
            { state: "importable", copy: null },
        );
    });

    it("says a design whose case stopped being public cannot be imported", () => {
        assert.deepEqual(
            deriveImportState(shared({ importable: false }), new Map()),
            { state: "not-importable", copy: null },
        );
    });

    it("shows the copy of a design already imported, even if not importable", () => {
        const copy = design(60, { importedFromDesignId: 50 });
        const copies = importedCopiesBySource([copy]);
        assert.deepEqual(
            deriveImportState(shared({ importable: false }), copies),
            { state: "imported", copy },
        );
    });
});
