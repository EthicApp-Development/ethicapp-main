import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Validator } from "@cfworker/json-schema";

const SCHEMA_URL = new URL("../case-document-representation-v1.schema.json", import.meta.url);

const schema = JSON.parse(readFileSync(SCHEMA_URL, "utf8"));
const validator = new Validator(schema, "2020-12", false);

// Leaf errors only: oneOf/anyOf/allOf wrappers repeat them without detail.
function describeErrors(result) {
    return result.errors
        .filter(error => !/subschema|does not match schema|Items did not match/u.test(error.error))
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
}

function assertValid(document, label) {
    const result = validator.validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}

function assertInvalid(document, label) {
    assert.equal(validator.validate(document).valid, false, `${label} should be invalid`);
}

// A manifest shaped as buildManifest() and renderImages() in
// ethicapp/backend/workers/pdf-render-worker.js write it to
// cases/<id>/representation.json; the canonical seed script
// (ethicapp/backend/scripts/seed-canonical-activities.js) writes the same
// shape. Each image carries url, packagePath and storagePath, and the source
// carries storagePath and packagePath.
function workerManifest() {
    const image = pageNumber => ({
        sequenceNumber: pageNumber,
        pageNumber,
        contentType:    "image/png",
        width:          1275,
        height:         1650,
        url:            `/uploads/cases/17/rendered/page-${pageNumber}.png`,
        packagePath:    `rendered/page-${pageNumber}.png`,
        storagePath:    `/uploads/cases/17/rendered/page-${pageNumber}.png`,
        sha256:         "a".repeat(64),
        byteCount:      120000,
    });

    return {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid: "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f",
            title:    "El caso del puente",
            author:   {
                firstname: "Ana",
                lastname:  "Rojas",
                email:     "ana@example.org",
            },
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
                status:     "completed",
                format:     "png",
                resolution: {
                    dpi:  150,
                    unit: "dpi",
                },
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
            images: [image(1), image(2)],
        },
    };
}

function withSourceAsset(manifest, asset) {
    const copy = structuredClone(manifest);
    copy.metadata.source.assets = [asset];
    return copy;
}

test("a manifest as the render worker writes it is valid", () => {
    assertValid(workerManifest(), "the worker's manifest");
});

test("a manifest without the author's email is valid", () => {
    const manifest = workerManifest();
    delete manifest.metadata.author.email;
    assertValid(manifest, "a manifest without author email");

    manifest.metadata.author.email = "not an email";
    assertInvalid(manifest, "an author email that is not an email");

});

test("an author without a name is valid, a null or empty name is not (#1455)", () => {
    for (const key of ["firstname", "lastname"]) {
        const manifest = workerManifest();
        delete manifest.metadata.author[key];
        assertValid(manifest, `an author without ${key}`);

        manifest.metadata.author[key] = null;
        assertInvalid(manifest, `an author with a null ${key}`);

        manifest.metadata.author[key] = "";
        assertInvalid(manifest, `an author with an empty ${key}`);
    }

    const noAuthorData = workerManifest();
    noAuthorData.metadata.author = {};
    assertValid(noAuthorData, "an author without names or email");

    const nullEmail = workerManifest();
    nullEmail.metadata.author.email = null;
    assertInvalid(nullEmail, "an author with a null email");

    const unknownKey = workerManifest();
    unknownKey.metadata.author.name = "Ana Rojas";
    assertInvalid(unknownKey, "an author with an unknown key");

    const noAuthor = workerManifest();
    delete noAuthor.metadata.author;
    assertInvalid(noAuthor, "a manifest without author");
});

test("a rendered image names one location or several", () => {
    for (const keep of [["url"], ["packagePath"], ["url", "packagePath"]]) {
        const manifest = workerManifest();
        for (const image of manifest.content.images) {
            for (const key of ["url", "packagePath", "storagePath"]) {
                if (!keep.includes(key)) {
                    delete image[key];
                }
            }
        }
        assertValid(manifest, `images with ${keep.join(" and ")}`);
    }

    const inline = workerManifest();
    inline.content.images = [{
        sequenceNumber: 1,
        contentType:    "image/png",
        width:          1,
        height:         1,
        dataUri:        "data:image/png;base64,iVBORw0KGgo=",
    }];
    assertValid(inline, "an inline image");
});

test("a rendered image without a location is rejected", () => {
    const manifest = workerManifest();
    const [image] = manifest.content.images;
    delete image.url;
    delete image.packagePath;
    assertInvalid(manifest, "an image with only a storagePath");

    delete image.storagePath;
    assertInvalid(manifest, "an image with no location at all");
});

test("a source asset names one location or several, and at least one", () => {
    const asset = {
        kind:        "image",
        reference:   "figure.png",
        contentType: "image/png",
    };
    const manifest = workerManifest();

    assertValid(withSourceAsset(manifest, { ...asset, packagePath: "source/assets/figure.png" }),
        "an asset with a packagePath");
    assertValid(withSourceAsset(manifest, {
        ...asset,
        packagePath: "source/assets/figure.png",
        storagePath: "/uploads/cases/17/assets/figure.png",
        externalUrl: "https://example.org/figure.png",
    }), "an asset with several locations");
    assertInvalid(withSourceAsset(manifest, asset), "an asset with no location");
});

test("the other rules of the schema still hold", () => {
    const manifest = workerManifest();
    assertInvalid({ ...manifest, extra: true }, "an unknown top-level key");

    const wrongContentType = workerManifest();
    wrongContentType.metadata.source.contentType = "text/plain";
    assertInvalid(wrongContentType, "a PDF source with a text content type");

    const badImage = workerManifest();
    badImage.content.images[0].contentType = "image/jpeg";
    assertInvalid(badImage, "a JPEG rendered image");
});
