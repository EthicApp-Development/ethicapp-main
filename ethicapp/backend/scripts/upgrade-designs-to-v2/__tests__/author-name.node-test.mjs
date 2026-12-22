// The name the cutover keeps for a forgotten teacher's design (#1350,
// decision F): `metainfo.author`, trimmed; nothing for a blank author, and
// never an email.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AUTHOR_NAME_OUTCOMES, keptAuthorName } from "../author-name.js";

const withAuthor = author => ({ type: "semantic_differential", metainfo: { author } });

describe("keptAuthorName", () => {
    it("keeps metainfo.author, trimmed", () => {
        assert.deepEqual(keptAuthorName(withAuthor("  Ana Pérez \n")), {
            outcome: AUTHOR_NAME_OUTCOMES.FROM_METAINFO,
            name:    "Ana Pérez",
        });
    });

    it("keeps nothing for a missing, blank or non-text author", () => {
        for (const document of [
            withAuthor(""),
            withAuthor("   "),
            withAuthor(42),
            withAuthor(null),
            { metainfo: {} },
            { metainfo: "Ana" },
            {},
            null,
            [],
        ]) {
            assert.deepEqual(keptAuthorName(document), {
                outcome: AUTHOR_NAME_OUTCOMES.BLANK,
                name:    null,
            });
        }
    });

    it("never keeps an email, nor reads metainfo.email", () => {
        for (const author of ["ana@example.org", " Ana Pérez <ana@example.org> ", "x@y.cl"]) {
            assert.deepEqual(keptAuthorName(withAuthor(author)), {
                outcome: AUTHOR_NAME_OUTCOMES.EMAIL,
                name:    null,
            });
        }
        assert.deepEqual(keptAuthorName({ metainfo: { email: "ana@example.org" } }), {
            outcome: AUTHOR_NAME_OUTCOMES.BLANK,
            name:    null,
        });
    });

    it("keeps a name with an at sign that is not an address", () => {
        assert.equal(keptAuthorName(withAuthor("Equipo @ UAndes")).name, "Equipo @ UAndes");
    });
});
