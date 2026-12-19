import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { Validator } from "@cfworker/json-schema";

// The schemas of an ethicapp-takeout/v1 package (#1298, epic #1296); see
// canonical-schemas/takeout/README.md.
const TAKEOUT_URL = new URL("../", import.meta.url);
const EXAMPLES_URL = new URL("examples/", TAKEOUT_URL);

const SCHEMAS = Object.freeze({
    "takeout-manifest-v1":         "takeout-manifest/v1",
    "takeout-case-envelope-v1":    "takeout-case-envelope/v1",
    "takeout-design-envelope-v1":  "takeout-design-envelope/v1",
    "ethicapp-activity-export-v1": "ethicapp-activity-export/v1",
});

function readJson(url) {
    return JSON.parse(readFileSync(url, "utf8"));
}

function readSchema(name) {
    return readJson(new URL(`${name}.schema.json`, TAKEOUT_URL));
}

const validators = Object.fromEntries(
    Object.keys(SCHEMAS).map(name => [name, new Validator(readSchema(name), "2020-12", false)])
);

function readExamples(name) {
    const directory = new URL(`${name}/`, EXAMPLES_URL);
    return readdirSync(directory)
        .filter(file => file.endsWith(".json"))
        .sort()
        .map(file => ({ file, document: readJson(new URL(file, directory)) }));
}

function example(name, file) {
    const found = readExamples(name).find(entry => entry.file === file);
    assert.ok(found, `missing example ${name}/${file}`);
    return structuredClone(found.document);
}

// Leaf errors only: oneOf/allOf wrappers repeat them without detail.
function describeErrors(result) {
    return result.errors
        .filter(error => !/subschema|does not match schema|Items did not match/u.test(error.error))
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
}

function assertValid(name, document, label) {
    const result = validators[name].validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}

function assertInvalid(name, document, label) {
    assert.equal(validators[name].validate(document).valid, false, `${label} should be invalid`);
}

// ─── Every schema ────────────────────────────────────────────────────────────

for (const [name, schemaVersion] of Object.entries(SCHEMAS)) {
    test(`${name} is a draft 2020-12 schema with the repository's $id convention`, () => {
        const schema = readSchema(name);
        assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
        assert.equal(schema.$id, `https://schemas.ethicapp.local/takeout/${name}.schema.json`);
        assert.equal(schema.properties.schemaVersion.const, schemaVersion);
        assert.equal(schema.additionalProperties, false);
    });

    test(`${name} validates every example`, () => {
        const examples = readExamples(name);
        assert.ok(examples.length > 0, `${name} has no example`);
        for (const { file, document } of examples) {
            assertValid(name, document, `${name}/${file}`);
        }
    });

    test(`${name} rejects another schema version and unknown top-level keys`, () => {
        const [{ document }] = readExamples(name);
        assertInvalid(name, { ...document, schemaVersion: schemaVersion.replace("/v1", "/v2") },
            "another schema version");
        assertInvalid(name, { ...document, visibility: "public" }, "an unknown key");
    });
}

// ─── Manifest ────────────────────────────────────────────────────────────────

test("the manifest requires the package format and the teacher's name only", () => {
    const manifest = example("takeout-manifest-v1", "package.json");
    assertInvalid("takeout-manifest-v1", { ...manifest, format: "ethicapp-takeout/v2" },
        "another package format");
    assertInvalid("takeout-manifest-v1",
        { ...manifest, teacher: { name: "Ana Rojas", email: "ana@example.org" } },
        "a teacher with an email");
    assertInvalid("takeout-manifest-v1", { ...manifest, source: { baseUrl: "ethicapp" } },
        "a base URL that is not an http(s) URL");
});

test("the manifest ties each entry kind to its path and media type", () => {
    const manifest = example("takeout-manifest-v1", "package.json");
    const withEntry = (path, kind, mediaType) => ({
        ...manifest,
        entries: [...manifest.entries, { path, kind, mediaType }],
    });
    const caseDirectory = "cases/3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
    const upperCaseDirectory = caseDirectory.toUpperCase().replace("CASES", "cases");

    assertValid("takeout-manifest-v1",
        withEntry("activities/2/activity.json", "activity_document", "application/json"),
        "a second activity");
    assertInvalid("takeout-manifest-v1",
        withEntry(`${caseDirectory}/source/case.pdf`, "case_pdf", "application/json"),
        "a PDF entry with a JSON media type");
    assertInvalid("takeout-manifest-v1",
        withEntry("activities/412.json", "activity_document", "application/json"),
        "an activity outside the layout");
    assertInvalid("takeout-manifest-v1",
        withEntry(`${upperCaseDirectory}/envelope.json`, "case_envelope", "application/json"),
        "an upper-case UUID in a path");
    assertInvalid("takeout-manifest-v1",
        withEntry(`${caseDirectory}/../../etc/passwd`, "case_pdf", "application/pdf"),
        "a path that leaves the case directory");
    assertInvalid("takeout-manifest-v1",
        withEntry("notes.txt", "teacher_notes", "text/plain"),
        "an unknown entry kind");
});

test("the manifest's validation result agrees with its errors", () => {
    const manifest = example("takeout-manifest-v1", "package.json");
    const [valid, invalid] = manifest.designValidations;

    assertInvalid("takeout-manifest-v1",
        { ...manifest, designValidations: [{ ...valid, errors: invalid.errors }] },
        "a valid design with errors");
    assertInvalid("takeout-manifest-v1",
        { ...manifest, designValidations: [{ ...invalid, errors: [] }] },
        "an invalid design without errors");
});

test("the manifest stores @cfworker/json-schema errors of ethicapp-v1 as they come", () => {
    const designSchema = readJson(new URL("../ethicapp-v1.schema.json", TAKEOUT_URL));
    const designValidator = new Validator(designSchema, "2020-12", false);
    // As the editor saves it: an empty institution and no creation_date.
    const design = {
        type:     "semantic_differential",
        valid:    true,
        public:   false,
        metainfo: { title: "Untitled", author: "Ana Rojas", institution: "" },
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
    const result = designValidator.validate(design);
    assert.equal(result.valid, false);

    const manifest = example("takeout-manifest-v1", "package.json");
    manifest.designValidations[1].errors = result.errors;
    assertValid("takeout-manifest-v1", manifest, "a manifest with the validator's own errors");
});

// ─── Case envelope ───────────────────────────────────────────────────────────

test("the case envelope carries author names without emails", () => {
    const envelope = example("takeout-case-envelope-v1", "own-case.json");
    envelope.authors[0].email = "ana@example.org";
    assertInvalid("takeout-case-envelope-v1", envelope, "an author with an email");
});

test("the case envelope carries no visibility and no local ids", () => {
    const envelope = example("takeout-case-envelope-v1", "own-case.json");
    assertInvalid("takeout-case-envelope-v1", { ...envelope, id: 17 }, "a local case id");
    assertInvalid("takeout-case-envelope-v1",
        { ...envelope, lineage: { ...envelope.lineage, originalCaseId: 3 } },
        "a local lineage id");
    assertInvalid("takeout-case-envelope-v1",
        { ...envelope, lineage: { ...envelope.lineage, originalCaseUuid: "3" } },
        "a lineage reference that is not a UUID");
});

test("the case envelope's tags need their four codes", () => {
    const envelope = example("takeout-case-envelope-v1", "own-case.json");
    const { taxonomyVersion, ...tagWithoutVersion } = envelope.tags[0];
    assert.ok(taxonomyVersion);
    assertInvalid("takeout-case-envelope-v1", { ...envelope, tags: [tagWithoutVersion] },
        "a tag without its taxonomy version");
    assertInvalid("takeout-case-envelope-v1", { ...envelope, tags: [{ tagId: 12 }] },
        "a tag by local id");
});

test("the case envelope applies the database's rules to videos and documents", () => {
    const envelope = example("takeout-case-envelope-v1", "own-case.json");
    assertInvalid("takeout-case-envelope-v1",
        { ...envelope, videos: [{ youtubeVideoId: "https://youtu.be/dQw4w9WgXcQ" }] },
        "a video URL instead of its id");
    assertInvalid("takeout-case-envelope-v1",
        { ...envelope, documents: [{ ...envelope.documents[1], resourceKey: "abc" }] },
        "a published document with a resource key");
    assertInvalid("takeout-case-envelope-v1",
        { ...envelope, documents: [{ ...envelope.documents[1], product: "file" }] },
        "a published document of product file");
    assertInvalid("takeout-case-envelope-v1",
        { ...envelope, rights: { ...envelope.rights, status: "stolen" } },
        "an unknown rights status");
});

test("the case envelope accepts a case without rendered files", () => {
    const envelope = example("takeout-case-envelope-v1", "own-case.json");
    envelope.files = { pdf: envelope.files.pdf, representation: null, renderedPages: [] };
    assertValid("takeout-case-envelope-v1", envelope, "a case whose PDF is not rendered");
    envelope.files.pdf = "cases/3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f/case.pdf";
    assertInvalid("takeout-case-envelope-v1", envelope, "a PDF outside source/");
});

// A manifest as ethicapp/backend/workers/pdf-render-worker.js (buildManifest)
// writes it to cases/<id>/representation.json.
function storedRepresentation() {
    const page = number => ({
        sequenceNumber: number,
        pageNumber:     number,
        contentType:    "image/png",
        width:          1275,
        height:         1650,
        url:            `/uploads/cases/17/rendered/page-${number}.png`,
        packagePath:    `rendered/page-${number}.png`,
        storagePath:    `/uploads/cases/17/rendered/page-${number}.png`,
        sha256:         "a".repeat(64),
        byteCount:      120000,
    });
    return {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid:  "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f",
            title:     "El caso del puente",
            author:    { firstname: "Ana", lastname: "Rojas", email: "ana@example.org" },
            createdAt: "2026-03-02T14:05:00.000Z",
            updatedAt: "2026-03-10T09:30:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                sha256:      "b".repeat(64),
                byteCount:   482113,
                pageCount:   2,
                storagePath: "/uploads/cases/17/case.pdf",
                packagePath: "source/case.pdf",
            },
            imageRepresentation: {
                status:      "completed",
                format:      "png",
                resolution:  { dpi: 150, unit: "dpi" },
                generatedAt: "2026-03-10T09:31:00.000Z",
                renderer:    "poppler-utils pdftoppm",
            },
        },
        content: {
            text: {
                contentType: "text/plain",
                content:     "El caso del puente...",
                extractedAt: "2026-03-10T09:31:00.000Z",
                extractor:   "poppler-utils pdftotext -layout",
                sha256:      "c".repeat(64),
            },
            images: [page(1), page(2)],
        },
    };
}

// The package copy the README describes: local paths and URLs and the
// author's email removed, the export recorded.
function packageRepresentation(stored, { exportedAt, baseUrl }) {
    const copy = structuredClone(stored);
    delete copy.metadata.source.storagePath;
    delete copy.metadata.author.email;
    copy.metadata.export = {
        exportedAt,
        sourceInstance: baseUrl,
        packageFormat:  "ethicapp-takeout/v1",
    };
    for (const image of copy.content.images) {
        delete image.url;
        delete image.storagePath;
    }
    return copy;
}

test("a case's representation, as the package copies it, is a valid representation", () => {
    const schema = readJson(new URL("../case-document-representation-v1.schema.json",
        TAKEOUT_URL));
    const representationValidator = new Validator(schema, "2020-12", false);
    const stored = storedRepresentation();

    const storedResult = representationValidator.validate(stored);
    assert.equal(storedResult.valid, true, describeErrors(storedResult));

    const copy = packageRepresentation(stored, {
        exportedAt: "2026-12-20T10:15:00.000Z",
        baseUrl:    "https://ethicapp.example.org",
    });
    const result = representationValidator.validate(copy);
    assert.equal(result.valid, true, describeErrors(result));
    assert.equal(Object.hasOwn(copy.metadata.author, "email"), false);
    assert.equal(JSON.stringify(copy).includes("/uploads/"), false, "no local path or URL");

    const envelope = example("takeout-case-envelope-v1", "own-case.json");
    const caseDirectory = `cases/${copy.metadata.caseUuid}/`;
    assert.equal(`${caseDirectory}${copy.metadata.source.packagePath}`, envelope.files.pdf);
    assert.deepEqual(
        copy.content.images.map(image => `${caseDirectory}${image.packagePath}`),
        envelope.files.renderedPages
    );
});

// ─── Design envelope ─────────────────────────────────────────────────────────

test("the design envelope references another teacher's case without its files", () => {
    const envelope = example("takeout-design-envelope-v1", "design-with-referenced-case.json");
    assertInvalid("takeout-design-envelope-v1",
        { ...envelope, case: { ...envelope.case, envelope: "cases/x/envelope.json" } },
        "a referenced case with an envelope path");
    const { title, ...withoutTitle } = envelope.case;
    assert.ok(title);
    assertInvalid("takeout-design-envelope-v1", { ...envelope, case: withoutTitle },
        "a referenced case without its title");
    assertValid("takeout-design-envelope-v1", { ...envelope, case: null }, "a design without case");
});

test("the design envelope refers to its own case by envelope path", () => {
    const envelope = example("takeout-design-envelope-v1", "design-with-own-case.json");
    const { envelope: path, ...withoutPath } = envelope.case;
    assert.ok(path);
    assertInvalid("takeout-design-envelope-v1", { ...envelope, case: withoutPath },
        "an included case without its envelope path");
    assertInvalid("takeout-design-envelope-v1", { ...envelope, case: { caseId: 17 } },
        "a case by local id");
});

test("the design envelope does not export visibility", () => {
    const envelope = example("takeout-design-envelope-v1", "design-with-own-case.json");
    assertInvalid("takeout-design-envelope-v1", { ...envelope, public: true }, "public");
    assertInvalid("takeout-design-envelope-v1",
        { ...envelope, document: "designs/design.json" }, "a document outside the layout");
});

test("both envelopes define tags, codes and UUIDs the same way", () => {
    const caseDefs = readSchema("takeout-case-envelope-v1").$defs;
    const designDefs = readSchema("takeout-design-envelope-v1").$defs;
    for (const name of ["uuid", "nullableUuid", "nullableDateTime", "nullableLanguageCode",
        "nullableLicenseCode", "tag"]) {
        assert.deepEqual(designDefs[name], caseDefs[name], `$defs.${name}`);
    }
});

// ─── Activity document ───────────────────────────────────────────────────────

test("the activity document's shapes follow the design type", () => {
    const differential = example("ethicapp-activity-export-v1", "semantic-differential.json");
    const ranking = example("ethicapp-activity-export-v1", "ranking.json");

    assertInvalid("ethicapp-activity-export-v1",
        { ...differential, responses: ranking.responses },
        "ranking responses in a semantic differential activity");
    assertInvalid("ethicapp-activity-export-v1",
        { ...ranking, chatMessages: differential.chatMessages },
        "semantic differential messages in a ranking activity");
    assertInvalid("ethicapp-activity-export-v1",
        { ...ranking, phases: differential.phases },
        "semantic differential items in a ranking activity");
    assertInvalid("ethicapp-activity-export-v1",
        { ...ranking, design: { ...ranking.design, designType: "jigsaw" } },
        "an unknown design type");
});

test("the activity document carries no email, device or raw AI payload", () => {
    const activity = example("ethicapp-activity-export-v1", "semantic-differential.json");

    const withEmail = structuredClone(activity);
    withEmail.participants[0].email = "camila@example.org";
    assertInvalid("ethicapp-activity-export-v1", withEmail, "a participant's email");

    const withDevice = structuredClone(activity);
    withDevice.participants[0].device = "Mozilla/5.0";
    assertInvalid("ethicapp-activity-export-v1", withDevice, "a participant's device");

    const withRawPayload = structuredClone(activity);
    withRawPayload.aiServices.results[0].rawPayload = { text: "unsanitized" };
    assertInvalid("ethicapp-activity-export-v1", withRawPayload, "a raw payload");

    const withSanitizedPayload = structuredClone(activity);
    withSanitizedPayload.aiServices.results[0].sanitizedPayload = null;
    assertInvalid("ethicapp-activity-export-v1", withSanitizedPayload,
        "a sanitized payload, which the current code never writes");
});

test("the activity document names the author of each chat message", () => {
    const activity = example("ethicapp-activity-export-v1", "semantic-differential.json");

    const agentWithoutService = structuredClone(activity);
    agentWithoutService.chatMessages[2].author = { kind: "external_agent", name: "Guía" };
    assertInvalid("ethicapp-activity-export-v1", agentWithoutService,
        "an agent without its service");

    const participantByName = structuredClone(activity);
    participantByName.chatMessages[0].author = { kind: "participant", name: "Camila" };
    assertInvalid("ethicapp-activity-export-v1", participantByName,
        "a participant by name instead of id");

    const unknown = structuredClone(activity);
    unknown.chatMessages[0].author = { kind: "unknown" };
    assertValid("ethicapp-activity-export-v1", unknown, "a message of unknown author");
});

test("the activity document's records and states", () => {
    const activity = example("ethicapp-activity-export-v1", "semantic-differential.json");

    const pending = structuredClone(activity);
    pending.finalization.pending = { endedPhaseId: 1502, requestedAt: "2026-11-18T14:20:00Z" };
    assertValid("ethicapp-activity-export-v1", pending, "a pending finalization");

    const badStatus = structuredClone(activity);
    badStatus.session.status = 3;
    assertInvalid("ethicapp-activity-export-v1", badStatus, "a status code instead of its name");

    const badTimeMode = structuredClone(activity);
    badTimeMode.session.timeMode = "strict";
    assertInvalid("ethicapp-activity-export-v1", badTimeMode, "an unknown time mode");

    const badResult = structuredClone(activity);
    badResult.aiServices.results[0].status = "pending";
    assertInvalid("ethicapp-activity-export-v1", badResult, "a pending AI service result");

    const withoutAdapterResult = structuredClone(activity);
    withoutAdapterResult.aiServices.results[0].adapterResult = null;
    assertValid("ethicapp-activity-export-v1", withoutAdapterResult,
        "a result whose adapter stored nothing");
    delete withoutAdapterResult.aiServices.results[0].adapterResult;
    assertInvalid("ethicapp-activity-export-v1", withoutAdapterResult,
        "a result without its adapterResult key");
});

test("the example's mediation decisions are mediation-decision/v1 records", () => {
    const schema = readJson(new URL("../ai-additions/mediation-decision.v1.schema.json",
        TAKEOUT_URL));
    const recordValidator = new Validator(schema, "2020-12", false);
    const activity = example("ethicapp-activity-export-v1", "semantic-differential.json");
    for (const decision of activity.aiServices.mediationDecisions) {
        const result = recordValidator.validate(decision.record);
        assert.equal(result.valid, true, describeErrors(result));
        assert.equal(decision.record.decisionId, decision.decisionId);
    }
});

// ─── The examples as one package ─────────────────────────────────────────────

test("the examples form one consistent package", () => {
    const manifest = example("takeout-manifest-v1", "package.json");
    const caseEnvelope = example("takeout-case-envelope-v1", "own-case.json");
    const designEnvelopes = readExamples("takeout-design-envelope-v1").map(e => e.document);
    const paths = new Set(manifest.entries.map(entry => entry.path));

    const caseDirectory = `cases/${caseEnvelope.caseUuid}/`;
    const caseFiles = [
        caseEnvelope.files.pdf,
        caseEnvelope.files.representation,
        ...caseEnvelope.files.renderedPages,
    ];
    for (const path of [`${caseDirectory}envelope.json`, ...caseFiles]) {
        assert.ok(path.startsWith(caseDirectory), `${path} is in the case's directory`);
        assert.ok(paths.has(path), `${path} is an entry of the manifest`);
    }

    for (const envelope of designEnvelopes) {
        const designDirectory = `designs/${envelope.designUuid}/`;
        assert.equal(envelope.document, `${designDirectory}design.json`);
        assert.ok(paths.has(`${designDirectory}envelope.json`));
        assert.ok(paths.has(envelope.document));
        if (envelope.case?.included) {
            assert.equal(envelope.case.caseUuid, caseEnvelope.caseUuid);
            assert.ok(paths.has(envelope.case.envelope));
        } else if (envelope.case) {
            assert.ok(![...paths].some(path => path.includes(envelope.case.caseUuid)),
                "a referenced case has no entry");
        }
    }

    const designDocuments = manifest.entries
        .filter(entry => entry.kind === "design_document")
        .map(entry => entry.path)
        .sort();
    const validated = manifest.designValidations.map(result => result.document).sort();
    assert.deepEqual(validated, designDocuments, "one validation result per design document");
});
