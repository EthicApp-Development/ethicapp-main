// The closed lists of takeout import codes (#1465, epic #1460): every code
// the import can show the teacher is listed once, for the UI to translate
// (#1466). A static scan of the takeout import modules, the upload
// middleware and the import routes fails when one of them holds an
// upper-case code that is not listed, or builds a code at run time.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import {
    IMPORT_ERROR_CODES,
    IMPORT_FAILURE_CODES,
    IMPORT_PIPELINE_ERROR_CODES,
    IMPORT_PROCESSOR_ERROR_CODES,
    IMPORT_ROUTE_ERROR_CODES,
    importFailureCode,
    ITEM_OUTCOME_CODES,
    ITEM_REASON_CODES,
} from "../import-codes.js";
import {
    ACTIVITY_IMPORT_OUTCOMES,
    CASE_IMPORT_OUTCOMES,
    CASE_IMPORT_REASONS,
    DESIGN_IMPORT_OUTCOMES,
    DESIGN_IMPORT_REASONS,
    DROPPED_TAG_REASONS,
} from "../import-summary.js";
import { PACKAGE_READ_ERROR_CODES } from "../package-errors.js";
import { TAKEOUT_IMPORT_STAGES } from "../import-store.js";
import {
    TAKEOUT_IMPORT_ERROR_CODES,
    TAKEOUT_IMPORT_OUTCOME_CODES,
    TAKEOUT_IMPORT_REASON_CODES,
    TAKEOUT_IMPORT_STAGES as TAKEOUT_IMPORT_STAGES_COPY,
} from "../../../../teacher-app/src/profile/takeout/takeoutImportCodes.js";

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// The sources that can emit a code the teacher sees.
function scannedSources() {
    const importDirectory = path.join(BACKEND, "services/takeout-import");
    const modules = fs.readdirSync(importDirectory)
        .filter(name => name.endsWith(".js"))
        .map(name => path.join(importDirectory, name));
    return [
        ...modules,
        path.join(BACKEND, "middleware/takeout-import-upload.js"),
        path.join(BACKEND, "controllers/takeout-imports.js"),
    ].map(file => ({ file: path.relative(BACKEND, file), text: fs.readFileSync(file, "utf8") }));
}

// Upper-case string literals that are not codes the import emits, each
// with the reason it is allowed.
const NOT_EMITTED = new Map([
    ["BEGIN", "SQL transaction statement"],
    ["COMMIT", "SQL transaction statement"],
    ["ROLLBACK", "SQL transaction statement"],
    ["ENOENT", "a file system code compared against, never stored"],
    ["ENOTDIR", "a file system code compared against, never stored"],
    ["LIMIT_FILE_SIZE", "a multer code turned into PACKAGE_TOO_LARGE"],
    ["LIMIT_UNEXPECTED_FILE", "a multer code turned into UNEXPECTED_FILE_FIELD"],
    ["LIMIT_FILE_COUNT", "a multer code turned into UNEXPECTED_FILE_FIELD"],
    ["ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES", "the package size variable's name"],
]);

const UPPER_CASE_LITERAL = /(["'`])([A-Z][A-Z0-9_]{2,})\1/g;
// A template literal that starts like a code and interpolates: FS_${code}.
const BUILT_CODE = /`[A-Z][A-Z0-9]*_\$\{/;

describe("takeout import codes (#1465)", () => {
    it("lists every upper-case code of the takeout import sources", () => {
        const listed = new Set(IMPORT_ERROR_CODES);
        const unlisted = [];
        for (const { file, text } of scannedSources()) {
            for (const [, , literal] of text.matchAll(UPPER_CASE_LITERAL)) {
                if (!listed.has(literal) && !NOT_EMITTED.has(literal)) {
                    unlisted.push(`${file}: ${literal}`);
                }
            }
        }
        assert.deepEqual(unlisted, [], "Add these codes to import-codes.js, or to NOT_EMITTED with a reason.");
    });

    it("builds no code at run time", () => {
        const built = scannedSources()
            .filter(({ text }) => BUILT_CODE.test(text))
            .map(({ file }) => file);
        assert.deepEqual(built, []);
    });

    it("lists no code that the sources never use", () => {
        const text = scannedSources()
            .filter(({ file }) => !file.endsWith("import-codes.js"))
            .map(source => source.text)
            .join("\n");
        const unused = IMPORT_ERROR_CODES.filter(code => !new RegExp(`\\b${code}\\b`).test(text));
        assert.deepEqual(unused, []);
    });

    it("keeps each list well formed, without duplicates", () => {
        for (const list of [IMPORT_ERROR_CODES, IMPORT_FAILURE_CODES, ITEM_OUTCOME_CODES, ITEM_REASON_CODES]) {
            assert.equal(new Set(list).size, list.length);
            assert.equal(Object.isFrozen(list), true);
        }
        for (const code of IMPORT_ERROR_CODES) {
            assert.match(code, /^[A-Z][A-Z0-9_]{0,63}$/);
        }
        for (const code of [...ITEM_OUTCOME_CODES, ...ITEM_REASON_CODES]) {
            assert.match(code, /^[a-z]+(-[a-z]+)*$/);
        }
    });

    it("stores the processor's, the pipeline's and the reader's codes, and nothing else", () => {
        assert.deepEqual(new Set(IMPORT_FAILURE_CODES), new Set([
            ...Object.values(IMPORT_PROCESSOR_ERROR_CODES),
            ...Object.values(IMPORT_PIPELINE_ERROR_CODES),
            ...Object.values(PACKAGE_READ_ERROR_CODES),
        ]));
        assert.deepEqual(new Set(IMPORT_ERROR_CODES), new Set([
            ...Object.values(IMPORT_ROUTE_ERROR_CODES),
            ...IMPORT_FAILURE_CODES,
        ]));
        for (const code of IMPORT_FAILURE_CODES) {
            assert.equal(importFailureCode(code), code);
        }
        for (const code of ["UNKNOWN_ERROR", "FS_ENOENT", "XX000", "23505", "", null, undefined, 42]) {
            assert.equal(importFailureCode(code), "IMPORT_FAILED", String(code));
        }
    });

    it("lists every outcome and reason of the summary", () => {
        assert.deepEqual(new Set(ITEM_OUTCOME_CODES), new Set([
            ...Object.values(CASE_IMPORT_OUTCOMES),
            ...Object.values(DESIGN_IMPORT_OUTCOMES),
            ...Object.values(ACTIVITY_IMPORT_OUTCOMES),
        ]));
        assert.deepEqual(new Set(ITEM_REASON_CODES), new Set([
            ...Object.values(CASE_IMPORT_REASONS),
            ...Object.values(DESIGN_IMPORT_REASONS),
            ...Object.values(DROPPED_TAG_REASONS),
        ]));
        assert.deepEqual([...ITEM_OUTCOME_CODES].sort(), [
            "already-present", "failed", "imported", "imported-as-copy", "left-out", "not-imported",
        ]);
    });
});

// The teacher app keeps a copy of the lists, since its bundle holds no
// backend module (#1609). The image's backend-test stage copies that module
// to the same path relative to this file (ethicapp/Dockerfile).
describe("the teacher app's copy of the codes", () => {
    const sorted = list => [...list].sort();

    it("is the backend's closed lists, and its stages in their order", () => {
        assert.deepEqual(sorted(TAKEOUT_IMPORT_ERROR_CODES), sorted(IMPORT_ERROR_CODES));
        assert.deepEqual(sorted(TAKEOUT_IMPORT_OUTCOME_CODES), sorted(ITEM_OUTCOME_CODES));
        assert.deepEqual(sorted(TAKEOUT_IMPORT_REASON_CODES), sorted(ITEM_REASON_CODES));
        assert.deepEqual(TAKEOUT_IMPORT_STAGES_COPY, TAKEOUT_IMPORT_STAGES);
    });
});
