// Reads and checks an ethicapp-takeout/v2 package written by the assembly
// (#1302, #1332), for the unit and integration tests. This file is a test helper, not a test: its
// name does not end in .node-test.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";
import { unzipSync } from "fflate";

import { validateDesign } from "../../../helpers/design-validation.js";

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/", import.meta.url);

function validatorOf(relativePath) {
    const schema = JSON.parse(readFileSync(new URL(relativePath, SCHEMAS_URL), "utf8"));
    return new Validator(schema, "2020-12", false);
}

// Independent of the assembly's own validators: compiled here from the files.
const VALIDATORS = {
    manifest:            validatorOf("takeout/takeout-manifest-v2.schema.json"),
    case_envelope:       validatorOf("takeout/takeout-case-envelope-v1.schema.json"),
    design_envelope:     validatorOf("takeout/takeout-design-envelope-v2.schema.json"),
    case_representation: validatorOf("case-document-representation-v1.schema.json"),
    design_document:     validatorOf("design/ethicapp-design-v2.schema.json"),
};

// Activity documents by format (#1379): v2, and v1 until #1380.
const ACTIVITY_VALIDATORS = {
    "ethicapp-activity-export/v1": validatorOf("takeout/ethicapp-activity-export-v1.schema.json"),
    "ethicapp-activity-export/v2": validatorOf("takeout/ethicapp-activity-export-v2.schema.json"),
};

function validatorFor(entry, document) {
    if (entry.kind === "activity_document") {
        const validator = ACTIVITY_VALIDATORS[document?.schemaVersion];
        assert.ok(validator, `${entry.path} has a known activity format`);
        return validator;
    }
    return VALIDATORS[entry.kind];
}

const findings = errors => errors.map(({ code, path }) => ({ code, path }));

/**
 * The compression method of each entry, from the zip's central directory
 * (0: stored, 8: deflated).
 * @param {Uint8Array} bytes
 * @returns {Map<string, number>}
 */
export function compressionMethods(bytes) {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The end of central directory record (no archive comment, no Zip64 in
    // these tests' packages).
    const end = buffer.length - 22;
    assert.equal(buffer.readUInt32LE(end), 0x06054b50, "end of central directory record");
    const count = buffer.readUInt16LE(end + 10);
    let offset = buffer.readUInt32LE(end + 16);
    const methods = new Map();
    for (let index = 0; index < count; index += 1) {
        assert.equal(buffer.readUInt32LE(offset), 0x02014b50, "central directory header");
        const method = buffer.readUInt16LE(offset + 10);
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
        methods.set(name, method);
        offset += 46 + nameLength + extraLength + commentLength;
    }
    return methods;
}

function describeErrors(result) {
    return result.errors
        .filter(error => !/subschema|does not match schema|Items did not match/u.test(error.error))
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
}

/**
 * Unzips a package and checks it as a whole: the manifest validates and
 * lists every other entry once, with its byte count and SHA-256; every JSON
 * entry validates against its schema; each design document also passes the
 * design validation of the item type registry and the key rules, and its
 * completeness is the one the manifest records; activity documents are of
 * the manifest's activity format; every path an envelope or a
 * representation names is in the zip; a design left out has no entry; JSON
 * entries are deflated and PDFs and PNGs stored.
 * @param {Uint8Array} bytes
 * @returns {{ manifest: object, files: Record<string, Uint8Array>, json: (path: string) => any }}
 */
export function readTakeoutPackage(bytes) {
    const files = unzipSync(bytes);
    const json = entryPath => JSON.parse(Buffer.from(files[entryPath]).toString("utf8"));

    assert.ok(files["manifest.json"], "the package has a manifest");
    const manifest = json("manifest.json");
    const manifestResult = VALIDATORS.manifest.validate(manifest);
    assert.equal(manifestResult.valid, true, `manifest.json:\n${describeErrors(manifestResult)}`);

    const listed = manifest.entries.map(entry => entry.path).sort();
    const inZip = Object.keys(files).filter(name => name !== "manifest.json").sort();
    assert.deepEqual(listed, inZip, "the manifest lists every other entry of the zip, once");

    const methods = compressionMethods(bytes);
    assert.equal(methods.get("manifest.json"), 8);
    const exportedDesigns = new Map(manifest.designs
        .filter(design => design.exported)
        .map(design => [design.document, design]));

    for (const entry of manifest.entries) {
        const content = files[entry.path];
        assert.equal(entry.byteCount, content.length, `${entry.path} byte count`);
        assert.equal(entry.sha256, createHash("sha256").update(content).digest("hex"), `${entry.path} sha256`);
        assert.equal(methods.get(entry.path), entry.mediaType === "application/json" ? 8 : 0,
            `${entry.path} compression`);

        if (entry.mediaType !== "application/json") {
            continue;
        }
        const document = json(entry.path);
        const result = validatorFor(entry, document).validate(document);
        assert.equal(result.valid, true, `${entry.path}:\n${describeErrors(result)}`);

        if (entry.kind === "design_document") {
            const design = exportedDesigns.get(entry.path);
            assert.ok(design, `${entry.path} has a result in the manifest`);
            const { shapeErrors, completenessErrors } = validateDesign(document);
            assert.deepEqual(shapeErrors, [], `${entry.path} has the v2 shape`);
            assert.equal(design.complete, completenessErrors.length === 0, `${entry.path} completeness`);
            assert.deepEqual(design.completenessErrors, findings(completenessErrors),
                `${entry.path} completeness errors`);
            assert.equal(design.title, document.title);
        }
        if (entry.kind === "activity_document" && document.schemaVersion !== manifest.activityFormat) {
            // Only a package of activities of both models, before #1380,
            // names v2 and holds v1 documents.
            assert.equal(manifest.activityFormat, "ethicapp-activity-export/v2", entry.path);
            assert.equal(document.schemaVersion, "ethicapp-activity-export/v1", entry.path);
        }

        if (entry.kind === "case_envelope") {
            const { pdf, representation, renderedPages } = document.files;
            for (const named of [pdf, representation, ...renderedPages].filter(Boolean)) {
                assert.ok(files[named], `${entry.path} names ${named}, which is in the zip`);
            }
        }
        if (entry.kind === "case_representation") {
            const directory = entry.path.replace(/\/representation\.json$/, "");
            const named = [
                document.metadata.source.packagePath,
                ...document.content.images.map(image => image.packagePath),
            ];
            for (const packagePath of named) {
                assert.ok(files[`${directory}/${packagePath}`],
                    `${entry.path} names ${packagePath}, which is in the zip`);
            }
        }
        if (entry.kind === "design_envelope") {
            assert.ok(files[document.document]);
            assert.equal(exportedDesigns.get(document.document)?.designUuid, document.designUuid);
            assert.equal(exportedDesigns.get(document.document)?.title, document.title);
            if (document.case?.included) {
                assert.ok(files[document.case.envelope]);
            }
        }
    }
    assert.equal(exportedDesigns.size,
        manifest.entries.filter(entry => entry.kind === "design_document").length,
        "one result per design document");
    for (const design of manifest.designs.filter(result => !result.exported)) {
        assert.equal(inZip.some(name => name.includes(design.designUuid)), false,
            `${design.designUuid}, left out, has no entry`);
    }
    return { manifest, files, json };
}
