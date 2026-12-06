import assert from "node:assert/strict";
import test from "node:test";

import { buildCsv, neutraliseSpreadsheetText } from "../csv-builder.js";

test("buildCsv prefixes UTF-8 output with a BOM for spreadsheet compatibility", () => {
    const csv = buildCsv(
        ["name", "comment"],
        [{ name: "Joaquín", comment: "A decision by \"peers\"" }]
    );

    assert.equal(csv.codePointAt(0), 0xFEFF);
    assert.equal(
        csv.slice(1),
        "\"name\",\"comment\"\n\"Joaquín\",\"A decision by \"\"peers\"\"\"\n"
    );
});

test("a text cell that a spreadsheet would read as a formula gets a leading apostrophe", () => {
    for (const text of ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\tx", "\rx", "=", "-", "- a dash opens this answer", "+56 9 1234"]) {
        assert.equal(neutraliseSpreadsheetText(text), `'${text}`, JSON.stringify(text));
    }
});

test("numbers and ordinary text stay as they are", () => {
    for (const text of ["", "3", "-3", "+2.5", "-0,75", "-.5", "1e-3", "-2E+4", "a = b", "x@example.com", "'=1", " =1"]) {
        assert.equal(neutraliseSpreadsheetText(text), text, JSON.stringify(text));
    }
});

test("buildCsv neutralises header and body cells, and leaves numbers and dates alone", () => {
    const csv = buildCsv(
        ["=col", "score", "when", "comment"],
        [{ "=col": "@x", score: -3, when: new Date("2026-12-06T00:00:00Z"), comment: "=A1 \"quoted\"" }]
    );

    assert.equal(
        csv.slice(1),
        "\"'=col\",\"score\",\"when\",\"comment\"\n"
        + "\"'@x\",\"-3\",\"2026-12-06T00:00:00.000Z\",\"'=A1 \"\"quoted\"\"\"\n"
    );
});
