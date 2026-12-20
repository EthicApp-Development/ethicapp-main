// The takeout package fills a design document's empty `metainfo.institution`
// with the installation's name before validating it (#1341): designs created
// before POST /designs filled it were stored with "". The name is read once
// per package. A non-empty institution, such as an imported copy's, goes out
// as stored, and without an installation name nothing is filled. The database
// is a fake that answers by matching the SQL.
/* global structuredClone */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { OWN_DESIGNS_SQL, TEACHER_EMAIL_SQL, buildDesignEntries } from "../content-designs.js";
import { INSTALLATION_NAME_SQL } from "../../../helpers/design-institution.js";

const TEACHER = 7;
const INSTALLATION_NAME = "Universidad de los Andes";

const UUID = {
    empty:    "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d",
    missing:  "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c",
    imported: "d5b2f8c3-7a4e-4b9f-8c1d-3e2f4a5b6c7d",
};

function storedDesign(institution) {
    const metainfo = {
        title:         "Bridge dilemma",
        author:        "Ana Rojas",
        creation_date: 1767225600000,
        email:         "ana@example.org",
    };
    if (institution !== undefined) {
        metainfo.institution = institution;
    }
    return {
        type:     "semantic_differential",
        valid:    true,
        public:   false,
        metainfo,
        phases:   [{
            chat:               false,
            mode:               "individual",
            anonymous:          false,
            stdntAmount:        1,
            grouping_algorithm: null,
            prevPhasesResponse: [],
            questions:          [{
                q_text:     "Should she report it?",
                ans_format: {
                    l_pole:                                "Yes",
                    r_pole:                                "No",
                    values:                                7,
                    just_required:                         false,
                    justification_minimum_length_required: false,
                    min_just_length:                       0,
                },
            }],
        }],
    };
}

function designRow(designUuid, design) {
    return {
        id:                         1,
        design_uuid:                designUuid,
        design,
        language_code:              "es_CL",
        license_code:               "CC-BY-SA-4.0",
        attribution_text:           null,
        archived:                   false,
        created_at:                 new Date("2026-04-01T12:00:00Z"),
        original_design_uuid:       null,
        imported_from_design_uuid:  null,
        source_design_title:        null,
        source_design_author:       null,
        source_design_license_code: null,
        case_uuid:                  null,
        case_is_own:                null,
        case_title:                 null,
        case_attribution_text:      null,
        case_license_code:          null,
        tags:                       [],
    };
}

function fakeDb({ designs, installationName }) {
    const calls = [];
    async function dbQuery(sql, params) {
        calls.push({ sql, params });
        if (sql === OWN_DESIGNS_SQL) {
            return structuredClone(designs);
        }
        if (sql === INSTALLATION_NAME_SQL) {
            return [{ name: installationName }];
        }
        if (sql === TEACHER_EMAIL_SQL) {
            // The designs are the teacher's own, so their address stays (#1342).
            return [{ mail: "ana@example.org" }];
        }
        throw new Error("unexpected query");
    }
    return { dbQuery, calls };
}

async function build(designs, installationName = INSTALLATION_NAME) {
    const db = fakeDb({ designs, installationName });
    const result = await buildDesignEntries({ userId: TEACHER, dbQuery: db.dbQuery });
    const documents = Object.fromEntries(result.entries
        .filter(entry => entry.kind === "design_document")
        .map(entry => [entry.path.split("/")[1], entry.document]));
    const validations = Object.fromEntries(result.designValidations
        .map(validation => [validation.designUuid, validation]));
    return { documents, validations, calls: db.calls };
}

describe("the institution of a design in a takeout package (#1341)", () => {
    it("fills an empty or missing institution with the installation's name, and the design validates", async () => {
        const rows = [
            designRow(UUID.empty, storedDesign("")),
            designRow(UUID.missing, storedDesign(undefined)),
        ];
        const { documents, validations } = await build(rows);

        for (const uuid of [UUID.empty, UUID.missing]) {
            assert.equal(documents[uuid].metainfo.institution, INSTALLATION_NAME);
            assert.deepEqual(validations[uuid], {
                designUuid: uuid,
                document:   `designs/${uuid}/design.json`,
                schema:     "ethicapp-v1.schema.json",
                valid:      true,
                errors:     [],
            });
        }
        assert.deepEqual(documents[UUID.empty], {
            ...storedDesign(""),
            metainfo: { ...storedDesign("").metainfo, institution: INSTALLATION_NAME },
        }, "nothing else changes");
    });

    it("keeps a non-empty institution, such as an imported copy's", async () => {
        const { documents, validations } = await build([
            designRow(UUID.imported, storedDesign("Pontificia Universidad Católica")),
        ]);

        assert.deepEqual(documents[UUID.imported], storedDesign("Pontificia Universidad Católica"));
        assert.equal(validations[UUID.imported].valid, true);
    });

    it("leaves an empty institution, and its validation error, when the installation has no name", async () => {
        for (const installationName of ["", "   "]) {
            const { documents, validations } = await build(
                [designRow(UUID.empty, storedDesign(""))],
                installationName
            );

            assert.deepEqual(documents[UUID.empty], storedDesign(""));
            assert.equal(validations[UUID.empty].valid, false);
            assert.ok(validations[UUID.empty].errors.some(error =>
                error.instanceLocation === "#/metainfo/institution"));
        }
    });

    it("reads the installation's name once per package", async () => {
        const { calls } = await build([
            designRow(UUID.empty, storedDesign("")),
            designRow(UUID.missing, storedDesign(undefined)),
            designRow(UUID.imported, storedDesign("Pontificia Universidad Católica")),
        ]);

        assert.equal(calls.filter(call => call.sql === INSTALLATION_NAME_SQL).length, 1);
        assert.deepEqual(calls.map(call => call.sql),
            [OWN_DESIGNS_SQL, TEACHER_EMAIL_SQL, INSTALLATION_NAME_SQL]);
    });

    it("does not change the stored document it reads", async () => {
        const rows = [designRow(UUID.empty, storedDesign(""))];
        const db = fakeDb({ designs: rows, installationName: INSTALLATION_NAME });
        const stored = rows[0].design;

        await buildDesignEntries({
            userId:  TEACHER,
            dbQuery: async (sql, params) => (sql === OWN_DESIGNS_SQL ? rows : db.dbQuery(sql, params)),
        });

        assert.equal(stored.metainfo.institution, "");
    });
});
