/* global structuredClone */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";

// The schemas ethicapp-takeout/v2 adds (#1332, epic #1321): the manifest and
// the design envelope. The case envelope and the case representation are the
// ones of v1; the activity documents are ethicapp-activity-export/v2 (#1379,
// activity-export-v2.node-test.mjs) or, before #1380, v1. See
// canonical-schemas/takeout/README.md.
const TAKEOUT_URL = new URL("../", import.meta.url);
const EXAMPLES_URL = new URL("examples/", TAKEOUT_URL);

const SCHEMAS = Object.freeze({
    "takeout-manifest-v2":        "takeout-manifest/v2",
    "takeout-design-envelope-v2": "takeout-design-envelope/v2",
});

function readJson(url) {
    return JSON.parse(readFileSync(url, "utf8"));
}

function readSchema(name) {
    return readJson(new URL(`${name}.schema.json`, TAKEOUT_URL));
}

function compile(schema) {
    return new Validator(schema, "2020-12", false);
}

const validators = Object.fromEntries(
    Object.keys(SCHEMAS).map(name => [name, compile(readSchema(name))])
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

function assertValid(validator, document, label) {
    const result = validator.validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}

function assertInvalid(validator, document, label) {
    assert.equal(validator.validate(document).valid, false, `${label} should be invalid`);
}

const manifestValidator = validators["takeout-manifest-v2"];
const envelopeValidator = validators["takeout-design-envelope-v2"];

const manifestExample = () => example("takeout-manifest-v2", "package.json");
const designResult = (manifest, storedFormat, exported = true) => manifest.designs
    .find(design => design.storedFormat === storedFormat && design.exported === exported);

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
            assertValid(validators[name], document, `${name}/${file}`);
        }
    });

    test(`${name} rejects the v1 schema version and unknown top-level keys`, () => {
        const [{ document }] = readExamples(name);
        assertInvalid(validators[name], { ...document, schemaVersion: schemaVersion.replace("/v2", "/v1") },
            "the v1 schema version");
        assertInvalid(validators[name], { ...document, visibility: "public" }, "an unknown key");
    });
}

// ─── Manifest ────────────────────────────────────────────────────────────────

test("the v2 manifest names the package format and the activity format", () => {
    const manifest = manifestExample();
    assertInvalid(manifestValidator, { ...manifest, format: "ethicapp-takeout/v1" }, "the v1 format");
    assertInvalid(manifestValidator, { ...manifest, activityFormat: "ethicapp-activity-export/v9" },
        "an unknown activity format");
    const { activityFormat, ...withoutActivityFormat } = manifest;
    assert.ok(activityFormat);
    assertInvalid(manifestValidator, withoutActivityFormat, "a manifest without its activity format");
    assertInvalid(manifestValidator, { ...manifest, designValidations: [] },
        "the v1 designValidations");
    assertInvalid(manifestValidator,
        { ...manifest, teacher: { name: "Ana Rojas", email: "ana@example.org" } },
        "a teacher with an email");
});

test("the v2 manifest names either activity format, the generic model's by default", () => {
    const manifest = manifestExample();
    assert.equal(manifest.activityFormat, "ethicapp-activity-export/v2");
    assertValid(manifestValidator, { ...manifest, activityFormat: "ethicapp-activity-export/v1" },
        "a package of activities launched before the generic model");
    assert.deepEqual(readSchema("takeout-manifest-v2").properties.activityFormat.enum,
        ["ethicapp-activity-export/v2", "ethicapp-activity-export/v1"]);
});

test("the v2 manifest keeps the entries, kinds and paths of v1", () => {
    const v1 = readSchema("takeout-manifest-v1").$defs;
    const v2 = readSchema("takeout-manifest-v2").$defs;
    for (const name of ["sha256", "entryKind", "entry"]) {
        assert.deepEqual(v2[name], v1[name], `$defs.${name}`);
    }
    for (const name of ["source", "teacher", "entries", "generatedAt", "kind"]) {
        assert.deepEqual(readSchema("takeout-manifest-v2").properties[name],
            readSchema("takeout-manifest-v1").properties[name], `properties.${name}`);
    }
});

test("an exported design's completeness agrees with its errors", () => {
    const manifest = manifestExample();
    const complete = designResult(manifest, "ethicapp-design/v2");
    const incomplete = designResult(manifest, "ethicapp-v1");
    assert.equal(complete.complete, true);
    assert.equal(incomplete.complete, false);

    const withDesign = design => ({ ...manifest, designs: [design] });
    assertInvalid(manifestValidator,
        withDesign({ ...complete, completenessErrors: incomplete.completenessErrors }),
        "a complete design with completeness errors");
    assertInvalid(manifestValidator, withDesign({ ...incomplete, completenessErrors: [] }),
        "an incomplete design without completeness errors");
    assertInvalid(manifestValidator, withDesign({ ...complete, complete: null }),
        "an exported design without its completeness");
});

test("only a design stored as v1 has upgrade warnings", () => {
    const manifest = manifestExample();
    const stored = designResult(manifest, "ethicapp-design/v2");
    const converted = designResult(manifest, "ethicapp-v1");
    assert.ok(converted.upgradeWarnings.length > 0);

    assertInvalid(manifestValidator,
        { ...manifest, designs: [{ ...stored, upgradeWarnings: converted.upgradeWarnings }] },
        "a design stored as v2 with upgrade warnings");
    assertValid(manifestValidator,
        { ...manifest, designs: [{ ...converted, upgradeWarnings: [] }] },
        "a design stored as v1 converted without warnings");
    assertInvalid(manifestValidator,
        { ...manifest, designs: [{ ...stored, storedFormat: "unknown" }] },
        "an exported design whose stored format is unknown");
});

test("a design left out has its errors and no document", () => {
    const manifest = manifestExample();
    const leftOut = designResult(manifest, "unknown", false);
    const exported = designResult(manifest, "ethicapp-design/v2");
    const withDesign = design => ({ ...manifest, designs: [design] });

    assertInvalid(manifestValidator, withDesign({ ...leftOut, errors: [] }), "a design left out without errors");
    assertInvalid(manifestValidator, withDesign({ ...leftOut, document: exported.document }),
        "a design left out with a document");
    assertInvalid(manifestValidator, withDesign({ ...exported, exported: false }),
        "an exported design marked as left out");
    assertValid(manifestValidator,
        withDesign({ ...leftOut, title: "Old design", storedFormat: "ethicapp-v1" }),
        "a v1 design that could not be converted");
});

test("errors and warnings carry a code and a JSON Pointer, and no value", () => {
    const manifest = manifestExample();
    const converted = designResult(manifest, "ethicapp-v1");
    const withFinding = finding => ({
        ...manifest,
        designs: [{ ...converted, upgradeWarnings: [finding] }],
    });
    const [warning] = converted.upgradeWarnings;

    assertValid(manifestValidator, withFinding({ code: "field-dropped", path: "/phases/0/a~1b" }),
        "an escaped pointer");
    assertInvalid(manifestValidator, withFinding({ ...warning, detail: { value: "Dropped text" } }),
        "a warning with its value");
    assertInvalid(manifestValidator, withFinding({ ...warning, message: "Instance has..." }),
        "a warning with a message");
    assertInvalid(manifestValidator, withFinding({ ...warning, path: "#/phases/0" }),
        "a URI fragment instead of a JSON Pointer");
    assertInvalid(manifestValidator, withFinding({ ...warning, path: "/phases/~2" }),
        "a pointer with an invalid escape");
    assertInvalid(manifestValidator, withFinding({ ...warning, code: "Field Dropped" }),
        "a code that is not kebab case");
});

// ─── Design envelope ─────────────────────────────────────────────────────────

test("the v2 design envelope names its author, never by email", () => {
    const envelope = example("takeout-design-envelope-v2", "design-with-own-case.json");
    assertValid(envelopeValidator, { ...envelope, author: null }, "a design without an author name");
    assertInvalid(envelopeValidator, { ...envelope, author: "ana@example.org" }, "an author email");
    assertInvalid(envelopeValidator, { ...envelope, author: "" }, "an empty author");
    const { author, ...withoutAuthor } = envelope;
    assert.ok(author);
    assertInvalid(envelopeValidator, withoutAuthor, "an envelope without its author key");
});

test("the v2 design envelope's lineage names its source author, never by email", () => {
    const envelope = example("takeout-design-envelope-v2", "design-with-referenced-case.json");
    assertInvalid(envelopeValidator,
        { ...envelope, lineage: { ...envelope.lineage, sourceAuthor: "carla@example.org" } },
        "a source author email");
    assertValid(envelopeValidator,
        { ...envelope, lineage: { ...envelope.lineage, sourceAuthor: null } },
        "a lineage without a source author");
});

test("the v2 design envelope's title is the document's root title", () => {
    const envelope = example("takeout-design-envelope-v2", "design-with-own-case.json");
    assertValid(envelopeValidator, { ...envelope, title: "" }, "an empty title, as a draft has");
    assertInvalid(envelopeValidator, { ...envelope, title: null }, "a null title");
    assertInvalid(envelopeValidator, { ...envelope, metainfo: { author: "Ana Rojas" } },
        "a v1 metainfo");
});

test("the v2 design envelope keeps the case reference, tags and lineage of v1", () => {
    const v1 = readSchema("takeout-design-envelope-v1");
    const v2 = readSchema("takeout-design-envelope-v2");
    for (const name of ["uuid", "nullableUuid", "nullableDateTime", "nullableLanguageCode",
        "nullableLicenseCode", "tag", "includedCase", "referencedCase"]) {
        assert.deepEqual(v2.$defs[name], v1.$defs[name], `$defs.${name}`);
    }
    const { sourceAuthor: v1SourceAuthor, ...v1Lineage } = v1.$defs.lineage.properties;
    const { sourceAuthor: v2SourceAuthor, ...v2Lineage } = v2.$defs.lineage.properties;
    assert.deepEqual(v2Lineage, v1Lineage);
    assert.deepEqual(v2SourceAuthor.type, v1SourceAuthor.type);
    assert.deepEqual(v2.properties.case, v1.properties.case);

    const envelope = example("takeout-design-envelope-v2", "design-with-referenced-case.json");
    assertInvalid(envelopeValidator,
        { ...envelope, case: { ...envelope.case, envelope: "cases/x/envelope.json" } },
        "a referenced case with an envelope path");
    assertInvalid(envelopeValidator, { ...envelope, public: true }, "visibility");
});

// ─── Design documents ────────────────────────────────────────────────────────

test("a package's design document is an ethicapp-design/v2 document, never a v1 one", () => {
    const designValidator = compile(readJson(new URL("../design/ethicapp-design-v2.schema.json",
        TAKEOUT_URL)));
    const v2 = readJson(new URL("../design/examples/ethicapp-design-v2/valid/mixed-item-types.json",
        TAKEOUT_URL));
    assertValid(designValidator, v2, "a v2 design document");
    assertInvalid(designValidator, {
        type:     "semantic_differential",
        metainfo: { title: "Untitled", author: "Ana Rojas", institution: "" },
        phases:   [],
    }, "a v1 design document");
});

// ─── The examples as one package ─────────────────────────────────────────────

test("the v2 examples form one consistent package", () => {
    const manifest = manifestExample();
    const caseEnvelope = example("takeout-case-envelope-v1", "own-case.json");
    const designEnvelopes = readExamples("takeout-design-envelope-v2").map(e => e.document);
    const paths = new Set(manifest.entries.map(entry => entry.path));

    const caseDirectory = `cases/${caseEnvelope.caseUuid}/`;
    for (const path of [`${caseDirectory}envelope.json`, caseEnvelope.files.pdf,
        caseEnvelope.files.representation, ...caseEnvelope.files.renderedPages]) {
        assert.ok(paths.has(path), `${path} is an entry of the manifest`);
    }

    const exported = manifest.designs.filter(design => design.exported);
    const results = new Map(exported.map(design => [design.designUuid, design]));
    assert.equal(designEnvelopes.length, exported.length, "one envelope per exported design");
    for (const envelope of designEnvelopes) {
        const directory = `designs/${envelope.designUuid}/`;
        const result = results.get(envelope.designUuid);
        assert.ok(result, `${envelope.designUuid} has a manifest result`);
        assert.equal(envelope.document, `${directory}design.json`);
        assert.equal(result.document, envelope.document);
        assert.equal(result.title, envelope.title);
        assert.ok(paths.has(`${directory}envelope.json`));
        assert.ok(paths.has(envelope.document));
        if (envelope.case?.included) {
            assert.equal(envelope.case.caseUuid, caseEnvelope.caseUuid);
            assert.ok(paths.has(envelope.case.envelope));
        } else if (envelope.case) {
            assert.ok(![...paths].some(path => path.includes(envelope.case.caseUuid)),
                "a referenced case has no entry");
        }
    }

    for (const design of manifest.designs.filter(result => !result.exported)) {
        assert.ok(![...paths].some(path => path.includes(design.designUuid)),
            "a design left out has no entry");
    }

    const designDocuments = manifest.entries
        .filter(entry => entry.kind === "design_document")
        .map(entry => entry.path)
        .sort();
    assert.deepEqual(exported.map(design => design.document).sort(), designDocuments,
        "one result per design document");
    assert.ok(manifest.entries.some(entry => entry.kind === "activity_document"));
});
