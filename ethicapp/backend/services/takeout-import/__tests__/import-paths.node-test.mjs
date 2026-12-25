// Where uploaded takeout packages live (#1461), and the package size limit
// read from ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES.
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
    isImportId,
    resolveTakeoutImportPackagePath,
    takeoutImportPackagePath,
    takeoutImportUserDirectory,
} from "../import-paths.js";
import {
    DEFAULT_MAX_PACKAGE_BYTES,
    MAX_PACKAGE_BYTES_VARIABLE,
    resolveMaxPackageBytes,
} from "../import-package-size.js";

const IMPORT_ID = "0b5a1c9e-1111-4a2b-8c3d-000000000001";

describe("takeout import paths (#1461)", () => {
    it("names a package after its owner and import", () => {
        assert.equal(takeoutImportPackagePath(5, IMPORT_ID), `takeout-imports/5/${IMPORT_ID}.zip`);
        assert.equal(takeoutImportPackagePath("12", IMPORT_ID), `takeout-imports/12/${IMPORT_ID}.zip`);
        for (const [userId, importId] of [
            [0, IMPORT_ID], ["05", IMPORT_ID], [-1, IMPORT_ID], ["5/..", IMPORT_ID],
            [5, IMPORT_ID.toUpperCase()], [5, "not-a-uuid"], [5, null],
        ]) {
            assert.throws(() => takeoutImportPackagePath(userId, importId), TypeError, `${userId} ${importId}`);
        }
    });

    it("resolves only the stored package form", () => {
        const root = path.resolve("/srv/uploads");
        assert.equal(
            resolveTakeoutImportPackagePath(root, `takeout-imports/5/${IMPORT_ID}.zip`),
            `/srv/uploads/takeout-imports/5/${IMPORT_ID}.zip`
        );
        for (const candidate of [
            `takeout-imports/5/${IMPORT_ID}.zip.partial`,
            `takeout-imports/05/${IMPORT_ID}.zip`,
            `takeout-imports/5/../${IMPORT_ID}.zip`,
            `takeouts/5/${IMPORT_ID}.zip`,
            `/takeout-imports/5/${IMPORT_ID}.zip`,
            "takeout-imports/5/0b5a1c9e-1111-4a2b-8c3d-00000000000-.zip",
            null,
        ]) {
            assert.equal(resolveTakeoutImportPackagePath(root, candidate), null, String(candidate));
        }
    });

    it("checks import ids and user folders", () => {
        assert.equal(isImportId(IMPORT_ID), true);
        assert.equal(isImportId(IMPORT_ID.toUpperCase()), false);
        assert.equal(takeoutImportUserDirectory("/srv/uploads", 5), "/srv/uploads/takeout-imports/5");
        assert.throws(() => takeoutImportUserDirectory("/srv/uploads", "../5"), TypeError);
    });
});

describe("takeout import package size (#1461, epic decision 6)", () => {
    function collectingLogger() {
        const warnings = [];
        return { warnings, warn: message => warnings.push(message) };
    }

    it("is 100 MiB by default", () => {
        assert.equal(DEFAULT_MAX_PACKAGE_BYTES, 104857600);
        for (const value of [undefined, null, "", "  "]) {
            const logger = collectingLogger();
            assert.equal(resolveMaxPackageBytes(value, logger), DEFAULT_MAX_PACKAGE_BYTES);
            assert.deepEqual(logger.warnings, []);
        }
    });

    it("is the configured positive integer of bytes", () => {
        assert.equal(resolveMaxPackageBytes("52428800", collectingLogger()), 52428800);
        assert.equal(resolveMaxPackageBytes(" 1 ", collectingLogger()), 1);
    });

    it("falls back to the default with a warning for anything else", () => {
        for (const value of ["0", "-5", "100MB", "1e9", "1.5", "99999999999999999999"]) {
            const logger = collectingLogger();
            assert.equal(resolveMaxPackageBytes(value, logger), DEFAULT_MAX_PACKAGE_BYTES, value);
            assert.equal(logger.warnings.length, 1);
            assert.match(logger.warnings[0], new RegExp(MAX_PACKAGE_BYTES_VARIABLE));
        }
    });
});
