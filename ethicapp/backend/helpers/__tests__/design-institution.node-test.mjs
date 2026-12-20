// The installation's name as a design's institution (#1341): the read of
// `institution.name` and the fill of an empty `metainfo.institution`.
/* global structuredClone */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    INSTALLATION_NAME_SQL,
    readInstallationName,
    withInstallationInstitution,
} from "../design-institution.js";

describe("readInstallationName", () => {
    it("reads the single institution row", async () => {
        const calls = [];
        const name = await readInstallationName(async (sql, params) => {
            calls.push({ sql, params });
            return [{ name: " Universidad de los Andes " }];
        });

        assert.equal(name, "Universidad de los Andes");
        assert.deepEqual(calls, [{ sql: INSTALLATION_NAME_SQL, params: [] }]);
        assert.match(INSTALLATION_NAME_SQL, /FROM institution\s+WHERE id = 1/u);
    });

    it("answers \"\" without a name", async () => {
        for (const rows of [[], [{ name: "" }], [{ name: "  " }], [{ name: null }]]) {
            assert.equal(await readInstallationName(async () => rows), "");
        }
    });
});

describe("withInstallationInstitution", () => {
    const NAME = "Universidad de los Andes";

    it("fills an empty, blank or missing institution without changing the document", () => {
        for (const metainfo of [{ title: "T", institution: "" }, { title: "T", institution: "  " },
            { title: "T" }, { title: "T", institution: null }]) {
            const document = { type: "semantic_differential", metainfo };
            const before = structuredClone(document);

            const filled = withInstallationInstitution(document, NAME);

            assert.deepEqual(filled, { type: "semantic_differential", metainfo: { ...metainfo, institution: NAME } });
            assert.deepEqual(document, before);
        }
    });

    it("keeps a non-empty institution", () => {
        const document = { metainfo: { institution: "Pontificia Universidad Católica" } };
        assert.equal(withInstallationInstitution(document, NAME), document);
    });

    it("changes nothing without an installation name", () => {
        const document = { metainfo: { institution: "" } };
        for (const name of ["", "  ", null, undefined]) {
            assert.equal(withInstallationInstitution(document, name), document);
        }
    });

    it("leaves a document or metainfo that is not an object as it is", () => {
        for (const document of [null, "design", [], { metainfo: null }, { metainfo: "x" }, {}]) {
            assert.equal(withInstallationInstitution(document, NAME), document);
        }
    });
});
