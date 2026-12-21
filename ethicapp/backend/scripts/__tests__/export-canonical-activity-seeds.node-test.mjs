// The canonical activity export (#1328, epic #1321): it writes a version 2
// manifest, carries each design's UUID, and refuses a design that is not a
// valid ethicapp-design/v2 document. The parts that touch files and the
// database are left to the manual export described in
// database/seeds/canonical-activities/README.md.
/* global console */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import { SeedManifestError, checkSeedManifest } from "../canonical-design-seed.js";
import {
    buildActivityEntry,
    buildManifest,
    checkExportedDesign,
    fetchCanonicalDesigns,
} from "../export-canonical-activity-seeds.js";

const DESIGN_UUID = "31f217fc-c9f8-47da-b82d-4ebf0e4838ff";

function v2Design(qText = "Do you agree?") {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "Caso de prueba (Una fase)",
        phases:        [{
            key:                "00000000-0000-4000-8000-000000000001",
            mode:               "individual",
            chat:               false,
            anonymous:          true,
            stdntAmount:        1,
            grouping_algorithm: null,
            instructions:       "Answer.",
            prevPhasesResponse: [],
            items:              [{
                key:              "00000000-0000-4000-8000-000000000002",
                type:             "semantic-differential",
                definitionSchema: "semantic-differential/v1",
                definition:       {
                    q_text:                                qText,
                    l_pole:                                "No",
                    r_pole:                                "Yes",
                    points:                                4,
                    just_required:                         false,
                    justification_minimum_length_required: false,
                    min_just_length:                       0,
                },
            }],
        }],
    };
}

function row(overrides = {}) {
    return {
        design_id:               5,
        design_uuid:             DESIGN_UUID,
        creator:                 2,
        design:                  v2Design(),
        public:                  false,
        visibility:              "private",
        locked:                  true,
        design_license_code:     "CC-BY-SA-4.0",
        design_attribution_text: null,
        design_language_code:    "es_CL",
        design_archived:         false,
        owner_email:             "owner@example.test",
        case_id:                 null,
        ...overrides,
    };
}

describe("checkExportedDesign", () => {
    it("accepts a valid v2 design", () => {
        checkExportedDesign(row());
    });

    it("refuses a v1 design the cutover has not converted", () => {
        const v1 = { type: "semantic_differential", metainfo: { title: "Old" }, phases: [] };
        assert.throws(() => checkExportedDesign(row({ design: v1 })), error => {
            assert.ok(error instanceof SeedManifestError);
            assert.match(error.message, /^Design 5 is not a valid ethicapp-design\/v2 document/u);
            assert.deepEqual(error.problems, ["/schemaVersion unsupported-schema-version"]);
            return true;
        });
    });

    it("refuses a v2 design with shape errors", () => {
        const design = v2Design();
        design.phases[0].items[0].key = "not-a-key";
        assert.throws(() => checkExportedDesign(row({ design })), SeedManifestError);
    });

    it("exports an incomplete design with a warning", () => {
        const warn = mock.method(console, "warn", () => {});
        try {
            checkExportedDesign(row({ design: v2Design("") }));
            assert.equal(warn.mock.callCount(), 1);
            assert.match(warn.mock.calls[0].arguments[0], /^Design 5 is incomplete/u);
        } finally {
            warn.mock.restore();
        }
    });
});

describe("the exported manifest", () => {
    it("is version 2, with each design's UUID and its document as stored", async () => {
        const entry = await buildActivityEntry(row(), new Set(), "/nonexistent-assets");
        const manifest = buildManifest([entry], new Date("2026-12-21T10:00:00.000Z"));

        assert.equal(manifest.version, 2);
        assert.equal(manifest.exportedAt, "2026-12-21T10:00:00.000Z");
        assert.equal(entry.key, "caso-de-prueba-una-fase");
        assert.equal(entry.title, "Caso de prueba (Una fase)");
        assert.equal(entry.designUuid, DESIGN_UUID);
        assert.equal(entry.sourceDesignId, 5);
        assert.equal(entry.locked, true);
        assert.deepEqual(entry.design, v2Design());
        assert.equal("case" in entry, false);
        // What the export writes, the seed reads.
        checkSeedManifest(manifest);
    });

    it("reads each design's UUID", async () => {
        const statements = [];
        const pool = {
            async query(sql, params) {
                statements.push({ sql, params });
                return { rows: [row()] };
            },
        };

        const rows = await fetchCanonicalDesigns(pool, [5]);

        assert.equal(rows[0].design_uuid, DESIGN_UUID);
        assert.match(statements[0].sql, /d\.design_uuid::text AS design_uuid/u);
        assert.deepEqual(statements[0].params, [[5]]);
    });
});
