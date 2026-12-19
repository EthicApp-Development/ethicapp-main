// Reads and checks a takeout package written by the assembly (#1302), for
// the unit and integration tests. This file is a test helper, not a test: its
// name does not end in .node-test.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";
import { unzipSync } from "fflate";

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/", import.meta.url);

function validatorOf(relativePath) {
    const schema = JSON.parse(readFileSync(new URL(relativePath, SCHEMAS_URL), "utf8"));
    return new Validator(schema, "2020-12", false);
}

// Independent of the assembly's own validators: compiled here from the files.
const VALIDATORS = {
    manifest:            validatorOf("takeout/takeout-manifest-v1.schema.json"),
    case_envelope:       validatorOf("takeout/takeout-case-envelope-v1.schema.json"),
    design_envelope:     validatorOf("takeout/takeout-design-envelope-v1.schema.json"),
    activity_document:   validatorOf("takeout/ethicapp-activity-export-v1.schema.json"),
    case_representation: validatorOf("case-document-representation-v1.schema.json"),
    design_document:     validatorOf("ethicapp-v1.schema.json"),
};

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
 * entry except design documents validates; each design document's validity
 * is the one the manifest records; every path an envelope or a
 * representation names is in the zip; JSON entries are deflated and PDFs and
 * PNGs stored.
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
    const designValidity = new Map(manifest.designValidations.map(item => [item.document, item.valid]));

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
        const result = VALIDATORS[entry.kind].validate(document);
        if (entry.kind === "design_document") {
            assert.equal(result.valid, designValidity.get(entry.path), `${entry.path} validity`);
            continue;
        }
        assert.equal(result.valid, true, `${entry.path}:\n${describeErrors(result)}`);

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
            if (document.case?.included) {
                assert.ok(files[document.case.envelope]);
            }
        }
    }
    assert.equal(manifest.designValidations.length,
        manifest.entries.filter(entry => entry.kind === "design_document").length);
    return { manifest, files, json };
}
