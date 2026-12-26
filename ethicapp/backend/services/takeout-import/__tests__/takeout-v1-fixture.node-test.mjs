// The committed ethicapp-takeout/v1 package (fixtures/takeout-v1-package.zip,
// #1467) is a frozen artifact of the old format: these tests check that its
// bytes are the ones fixtures/README.md describes, so that it does not drift
// with the code, and that the package reader accepts it as v1.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { URL, fileURLToPath } from "node:url";

import { readTakeoutPackage } from "../package-reader.js";
import { CASE_UUID, DESIGN_UUID, REFERENCED_DESIGN_UUID } from "./takeout-import-fixtures.mjs";

const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/takeout-v1-package.zip", import.meta.url));
const NOTE_PATH = fileURLToPath(new URL("./fixtures/README.md", import.meta.url));

const V1_FIXTURE_SHA256 = "427ccaa2dd193a55d8ca948bbadcf7da5753dd057a564d2ea59c9ce8d376b680";
const V1_FIXTURE_BYTES = 16589;

test("v1 fixture: the committed bytes are the ones its note describes", () => {
    const bytes = fs.readFileSync(FIXTURE_PATH);
    assert.equal(bytes.length, V1_FIXTURE_BYTES);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), V1_FIXTURE_SHA256);
    const note = fs.readFileSync(NOTE_PATH, "utf8");
    assert.ok(note.includes(V1_FIXTURE_SHA256), "fixtures/README.md names the fixture's SHA-256");
    assert.ok(note.includes(`${V1_FIXTURE_BYTES} bytes`), "fixtures/README.md names its size");
});

test("v1 fixture: the package reader reads it as an ethicapp-takeout/v1 package", async () => {
    const pkg = await readTakeoutPackage(FIXTURE_PATH, { maxPackageBytes: 1024 * 1024 });

    assert.equal(pkg.format, "ethicapp-takeout/v1");
    assert.deepEqual(pkg.counts, { cases: 1, designs: 2, leftOutDesigns: 0, activities: 1 });
    assert.deepEqual(pkg.cases.map(packageCase => packageCase.caseUuid), [CASE_UUID]);
    assert.deepEqual(pkg.designs.map(design => [design.designUuid, design.documentFormat]), [
        [DESIGN_UUID, "ethicapp-v1"],
        [REFERENCED_DESIGN_UUID, "ethicapp-v1"],
    ]);
});
