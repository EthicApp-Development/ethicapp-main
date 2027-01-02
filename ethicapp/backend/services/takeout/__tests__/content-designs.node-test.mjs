// The design entries of an ethicapp-takeout/v2 package (#1332, epic #1321),
// with a fake database: designs stored as v2, complete or not, a v1 design
// the cutover left, designs that cannot be exported, a forgotten author's
// name, and the cases they reference. Every document is validated against
// its schema, and the results form a valid manifest.
/* global structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { URL } from "node:url";
import { describe, it } from "node:test";
import { Validator } from "@cfworker/json-schema";

import { createItemTypeRegistry } from "../../item-types/index.js";
import {
    OWN_DESIGNS_SQL,
    STORED_FORMAT,
    UPGRADE_FAILED_CODE,
    buildDesignEntries,
    nameWithoutEmail,
    packageDesignDocument,
    storedFormatOf,
} from "../content-designs.js";
import { leafErrors } from "../content-schemas.js";
import {
    completeDesignV2,
    emailLikeStrings,
    incompleteDesignV2,
    leftoverDesignV1,
    malformedDesignV2,
} from "./takeout-design-fixtures.mjs";

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/", import.meta.url);

function validatorOf(relativePath) {
    const schema = JSON.parse(fs.readFileSync(new URL(relativePath, SCHEMAS_URL), "utf8"));
    return new Validator(schema, "2020-12", false);
}

const validators = {
    envelope: validatorOf("takeout/takeout-design-envelope-v2.schema.json"),
    manifest: validatorOf("takeout/takeout-manifest-v2.schema.json"),
    design:   validatorOf("design/ethicapp-design-v2.schema.json"),
};

function assertValid(validator, document, label) {
    const result = validator.validate(document);
    const errors = leafErrors(result.errors)
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
    assert.equal(result.valid, true, `${label} should be valid:\n${errors}`);
}

const TEACHER = 7;

const UUID = {
    complete:     "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d",
    incomplete:   "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c",
    leftover:     "d5b2f8c3-7a4e-4b9f-8c1d-3e2f4a5b6c7d",
    broken:       "e6c3a9d4-8b5f-4c0a-9d2e-4f3a5b6c7d8e",
    sourceDesign: "f7d4b0e5-9c6a-4d1b-8e3f-5a4b6c7d8e9f",
    ownCase:      "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f",
    otherCase:    "8e7a3b6d-0f9c-4b1a-8dc4-6f708192a3b4",
};

const TAG_ROWS = [{
    taxonomyCode:    "ethics-education",
    taxonomyVersion: "2026.11",
    categoryCode:    "ethical_theme",
    tagCode:         "privacy",
}];

const silentLogger = { info() {}, warn() {}, error() {} };

function recordingLogger() {
    const lines = [];
    const record = (...args) => lines.push(JSON.stringify(args));
    return { lines, info: record, warn: record, error: record };
}

function designRow(overrides = {}) {
    return {
        id:                         21,
        design_uuid:                UUID.complete,
        design:                     completeDesignV2(),
        language_code:              "es_CL",
        license_code:               "CC-BY-SA-4.0",
        attribution_text:           null,
        archived:                   false,
        created_at:                 new Date("2026-04-01T12:00:00Z"),
        author_name:                null,
        creator_firstname:          "Ana",
        creator_lastname:           "Rojas",
        creator_name:               "Ana Rojas",
        creator_anonymized:         false,
        original_design_uuid:       null,
        imported_from_design_uuid:  null,
        source_design_title:        null,
        source_design_author:       null,
        source_design_license_code: null,
        case_uuid:                  UUID.ownCase,
        case_is_own:                true,
        case_title:                 "El caso del puente",
        case_attribution_text:      null,
        case_license_code:          "CC-BY-NC-SA-4.0",
        tags:                       TAG_ROWS,
        ...overrides,
    };
}

function fakeDb(designs) {
    const calls = [];
    async function dbQuery(sql, params) {
        calls.push({ sql, params });
        assert.equal(sql, OWN_DESIGNS_SQL);
        return structuredClone(designs);
    }
    return { dbQuery, calls };
}

function build(rows, options = {}) {
    return buildDesignEntries({ userId: TEACHER, dbQuery: fakeDb(rows).dbQuery, logger: silentLogger, ...options });
}

// Keys in a fixed order, as upgradeDesignV1ToV2 accepts them.
function counterKeys() {
    let next = 0;
    return () => {
        next += 1;
        return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
    };
}

function entryAt(result, entryPath) {
    return result.entries.find(entry => entry.path === entryPath);
}

// The manifest the assembly would write from the result, with the own case's
// envelope listed so that included cases resolve.
function assertValidManifest(result) {
    const manifest = {
        schemaVersion:  "takeout-manifest/v2",
        kind:           "ethicapp_takeout_manifest",
        format:         "ethicapp-takeout/v2",
        generatedAt:    "2026-12-21T10:15:00.000Z",
        source:         { baseUrl: "https://ethicapp.example.org" },
        teacher:        { name: "Ana Rojas" },
        activityFormat: "ethicapp-activity-export/v2",
        entries:        result.entries
            .map(({ path: entryPath, kind, mediaType }) => ({ path: entryPath, kind, mediaType })),
        designs: result.designs,
    };
    assertValid(validators.manifest, manifest, "the manifest");
    for (const entry of result.entries) {
        const validator = entry.kind === "design_envelope" ? validators.envelope : validators.design;
        assertValid(validator, entry.document, entry.path);
    }
    const exported = result.designs.filter(design => design.exported).map(design => design.document);
    const documents = result.entries.filter(entry => entry.kind === "design_document")
        .map(entry => entry.path);
    assert.deepEqual(exported, documents, "one result per design document, in order");
    return manifest;
}

describe("takeout v2 design entries (#1332)", () => {
    it("queries the teacher's designs, archived ones included, and no email", async () => {
        const { dbQuery, calls } = fakeDb([]);
        assert.deepEqual(await buildDesignEntries({ userId: TEACHER, dbQuery }), { entries: [], designs: [] });
        assert.deepEqual(calls, [{ sql: OWN_DESIGNS_SQL, params: [TEACHER] }]);
        assert.match(OWN_DESIGNS_SQL, /WHERE d\.creator = \$1/u);
        assert.doesNotMatch(OWN_DESIGNS_SQL, /archived\s*=\s*false|NOT\s+d\.archived/iu);
        assert.doesNotMatch(OWN_DESIGNS_SQL, /mail/iu, "no email is read");
        await assert.rejects(buildDesignEntries({ userId: 0, dbQuery }), TypeError);
    });

    it("exports a design stored as v2 exactly as stored, with its envelope and completeness", async () => {
        const row = designRow({ archived: true });
        const result = await build([row]);

        const directory = `designs/${UUID.complete}`;
        assert.deepEqual(result.entries.map(entry => [entry.path, entry.kind, entry.mediaType]), [
            [`${directory}/envelope.json`, "design_envelope", "application/json"],
            [`${directory}/design.json`, "design_document", "application/json"],
        ]);
        assert.deepEqual(entryAt(result, `${directory}/design.json`).document, completeDesignV2());
        assert.notEqual(entryAt(result, `${directory}/design.json`).document, row.design);

        const envelope = entryAt(result, `${directory}/envelope.json`).document;
        assert.deepEqual(envelope, {
            schemaVersion: "takeout-design-envelope/v2",
            kind:          "ethicapp_takeout_design_envelope",
            designUuid:    UUID.complete,
            title:         "Reporting a colleague",
            author:        "Ana Rojas",
            case:          {
                caseUuid: UUID.ownCase,
                included: true,
                envelope: `cases/${UUID.ownCase}/envelope.json`,
            },
            languageCode: "es_CL",
            licenseCode:  "CC-BY-SA-4.0",
            attribution:  null,
            tags:         TAG_ROWS,
            archived:     true,
            createdAt:    "2026-04-01T12:00:00.000Z",
            lineage:      {
                originalDesignUuid:     null,
                importedFromDesignUuid: null,
                sourceTitle:            null,
                sourceAuthor:           null,
                sourceLicenseCode:      null,
            },
            document: `${directory}/design.json`,
        });
        assert.deepEqual(result.designs, [{
            designUuid:         UUID.complete,
            title:              "Reporting a colleague",
            exported:           true,
            document:           `${directory}/design.json`,
            storedFormat:       STORED_FORMAT.V2,
            upgradeWarnings:    [],
            complete:           true,
            completenessErrors: [],
        }]);
        assertValidManifest(result);
    });

    it("records an incomplete design's completeness errors by code and path", async () => {
        const result = await build([designRow({ design_uuid: UUID.incomplete, design: incompleteDesignV2() })]);

        const [design] = result.designs;
        assert.equal(design.exported, true);
        assert.equal(design.title, "");
        assert.equal(design.complete, false);
        assert.deepEqual(design.completenessErrors, [
            { code: "empty-text", path: "/title" },
            { code: "empty-text", path: "/phases/0/instructions" },
        ]);
        assert.equal(entryAt(result, `designs/${UUID.incomplete}/envelope.json`).document.title, "");
        assertValidManifest(result);
    });

    it("converts a design the cutover left as v1, with its warnings and without its metainfo", async () => {
        const stored = leftoverDesignV1({ email: "teacher@example.org" });
        const row = designRow({ design_uuid: UUID.leftover, design: stored });
        const result = await build([row], { newKey: counterKeys() });

        const document = entryAt(result, `designs/${UUID.leftover}/design.json`).document;
        assert.equal(document.schemaVersion, "ethicapp-design/v2");
        assert.equal(document.title, "Bridge dilemma");
        assert.equal(document.phases[0].key, "00000000-0000-4000-8000-000000000001");
        assert.equal(document.phases[0].items[0].key, "00000000-0000-4000-8000-000000000002");
        assert.equal(Object.hasOwn(document, "metainfo"), false);
        assert.equal(Object.hasOwn(document, "caseId"), false);
        assert.deepEqual(emailLikeStrings(result.entries.map(entry => entry.document)), [],
            "the v1 metainfo.email does not reach the package");

        const [design] = result.designs;
        assert.equal(design.storedFormat, STORED_FORMAT.V1);
        assert.equal(design.title, "Bridge dilemma");
        assert.ok(design.upgradeWarnings.length > 0);
        for (const warning of design.upgradeWarnings) {
            assert.deepEqual(Object.keys(warning).sort(), ["code", "path"], "no value of the document");
        }
        assert.ok(design.upgradeWarnings.some(warning => warning.code === "field-defaulted"
            && warning.path === "/phases/0/instructions"));
        assert.equal(design.complete, false);
        assert.ok(design.completenessErrors.some(error => error.code === "empty-text"));
        assert.deepEqual(row.design, stored, "the stored document is unchanged");
        assertValidManifest(result);
    });

    it("lists a design that cannot be exported with its errors, and builds the rest", async () => {
        const logger = recordingLogger();
        const result = await build([
            designRow({ design_uuid: UUID.broken, design: malformedDesignV2() }),
            designRow(),
        ], { logger });

        assert.deepEqual(result.designs[0], {
            designUuid:   UUID.broken,
            title:        "Reporting a colleague",
            exported:     false,
            storedFormat: STORED_FORMAT.V2,
            errors:       result.designs[0].errors,
        });
        assert.ok(result.designs[0].errors.length > 0);
        for (const error of result.designs[0].errors) {
            assert.deepEqual(Object.keys(error).sort(), ["code", "path"]);
        }
        assert.equal(result.entries.some(entry => entry.path.includes(UUID.broken)), false);
        assert.equal(result.designs[1].exported, true);
        assert.equal(result.entries.length, 2);
        assert.ok(logger.lines.some(line => line.includes(UUID.broken)));
        assert.equal(logger.lines.some(line => line.includes("Should Ana report")), false,
            "the log carries no text of the document");
        assertValidManifest(result);
    });

    it("leaves out documents that are not designs, or of an unknown version", async () => {
        const result = await build([
            designRow({ design_uuid: UUID.broken, design: [] }),
            designRow({ design_uuid: UUID.leftover, design: { schemaVersion: "ethicapp-design/v3", title: "Later" } }),
        ]);
        assert.deepEqual(result.designs.map(({ title, exported, storedFormat, errors }) => ({
            title, exported, storedFormat, errors,
        })), [
            { title: null, exported: false, storedFormat: "unknown", errors: [{ code: "invalid-document", path: "" }] },
            {
                title:        "Later",
                exported:     false,
                storedFormat: "unknown",
                errors:       [{ code: "unsupported-schema-version", path: "/schemaVersion" }],
            },
        ]);
        assert.deepEqual(result.entries, []);
        assertValidManifest(result);
    });

    it("leaves out a v1 design whose conversion breaks a key rule or throws", async () => {
        const sameKey = () => "00000000-0000-4000-8000-000000000001";
        const duplicated = packageDesignDocument(leftoverDesignV1(), { newKey: sameKey });
        assert.equal(duplicated.exported, false);
        assert.equal(duplicated.storedFormat, STORED_FORMAT.V1);
        assert.ok(duplicated.errors.some(error => error.code === "unique-key"));

        const throwing = leftoverDesignV1();
        Object.defineProperty(throwing, "phases", {
            enumerable: true,
            get() {
                throw new Error("unreadable");
            },
        });
        assert.deepEqual(packageDesignDocument(throwing), {
            storedFormat: STORED_FORMAT.V1,
            exported:     false,
            errors:       [{ code: UPGRADE_FAILED_CODE, path: "" }],
        });
    });

    it("leaves out a design whose items the registry refuses", () => {
        const registry = createItemTypeRegistry({ entries: [] });
        const result = packageDesignDocument(completeDesignV2(), { registry });
        assert.equal(result.exported, false);
        assert.deepEqual(result.errors, [{ code: "unknown-type", path: "/phases/0/items/0/type" }]);
    });

    it("exports a phase without instructions as stored, complete (#1491)", () => {
        const stored = completeDesignV2();
        stored.phases[0] = { ...stored.phases[0], instructions: "Kept", hasInstructions: false };
        const result = packageDesignDocument(stored);
        assert.equal(result.exported, true);
        assert.deepEqual(result.document, stored);
        assert.deepEqual(result.completenessErrors, []);
    });

    it("parses a document the database returns as text", () => {
        const result = packageDesignDocument(JSON.stringify(completeDesignV2()));
        assert.equal(result.exported, true);
        assert.deepEqual(result.document, completeDesignV2());
        assert.equal(packageDesignDocument("{not json").storedFormat, STORED_FORMAT.UNKNOWN);
    });
});

describe("takeout v2 design attribution (#1332)", () => {
    const envelopeOf = async (row) => {
        const result = await build([row]);
        return entryAt(result, `designs/${row.design_uuid}/envelope.json`).document;
    };

    it("keeps a forgotten teacher's author_name", async () => {
        const envelope = await envelopeOf(designRow({
            author_name:        "Carla Méndez",
            creator_firstname:  null,
            creator_lastname:   null,
            creator_name:       "Anonymous teacher",
            creator_anonymized: true,
        }));
        assert.equal(envelope.author, "Carla Méndez");
        assertValid(validators.envelope, envelope, "the envelope");
    });

    it("falls back to a v1 document's metainfo.author for a forgotten teacher without author_name", async () => {
        const envelope = await envelopeOf(designRow({
            design_uuid:        UUID.leftover,
            design:             leftoverDesignV1({ author: "Carla Méndez" }),
            creator_anonymized: true,
        }));
        assert.equal(envelope.author, "Carla Méndez");
    });

    it("ignores author_name while the creator is not forgotten", async () => {
        const envelope = await envelopeOf(designRow({ author_name: "Someone else" }));
        assert.equal(envelope.author, "Ana Rojas");
    });

    it("never names an author or a source author by email", async () => {
        const envelope = await envelopeOf(designRow({
            creator_firstname:    null,
            creator_lastname:     null,
            creator_name:         null,
            source_design_author: "carla@example.org",
        }));
        assert.equal(envelope.author, null);
        assert.equal(envelope.lineage.sourceAuthor, null);
        assertValid(validators.envelope, envelope, "an envelope without names");

        assert.equal(nameWithoutEmail("  Luis Soto "), "Luis Soto");
        assert.equal(nameWithoutEmail("luis@example.org"), null);
        assert.equal(nameWithoutEmail(""), null);
        assert.equal(nameWithoutEmail(42), null);
    });

    it("references another teacher's case without its files, and the lineage as UUIDs", async () => {
        const row = designRow({
            case_uuid:                  UUID.otherCase.toUpperCase(),
            case_is_own:                false,
            case_title:                 "The pharmacy case",
            case_attribution_text:      "Used with permission.",
            case_license_code:          "USED_WITH_PERMISSION",
            original_design_uuid:       UUID.sourceDesign.toUpperCase(),
            imported_from_design_uuid:  UUID.sourceDesign,
            source_design_title:        "Source design",
            source_design_author:       "Luis Soto",
            source_design_license_code: "CC-BY-SA-4.0",
        });
        const envelope = await envelopeOf(row);
        assert.deepEqual(envelope.case, {
            caseUuid:    UUID.otherCase,
            included:    false,
            title:       "The pharmacy case",
            attribution: "Used with permission.",
            licenseCode: "USED_WITH_PERMISSION",
        });
        assert.deepEqual(envelope.lineage, {
            originalDesignUuid:     UUID.sourceDesign,
            importedFromDesignUuid: UUID.sourceDesign,
            sourceTitle:            "Source design",
            sourceAuthor:           "Luis Soto",
            sourceLicenseCode:      "CC-BY-SA-4.0",
        });
        assert.equal((await envelopeOf(designRow({ case_uuid: null }))).case, null);
    });
});

describe("takeout v2 stored format (#1332)", () => {
    it("tells v2, v1 and anything else apart", () => {
        assert.equal(storedFormatOf(completeDesignV2()), STORED_FORMAT.V2);
        assert.equal(storedFormatOf(leftoverDesignV1()), STORED_FORMAT.V1);
        assert.equal(storedFormatOf({}), STORED_FORMAT.V1);
        assert.equal(storedFormatOf({ schemaVersion: "ethicapp-design/v1" }), STORED_FORMAT.UNKNOWN);
        assert.equal(storedFormatOf(null), STORED_FORMAT.UNKNOWN);
        assert.equal(storedFormatOf([]), STORED_FORMAT.UNKNOWN);
        assert.equal(storedFormatOf("text"), STORED_FORMAT.UNKNOWN);
    });
});
