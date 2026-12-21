// A design as GET /designs lists it (#1326, epic #1321), for tests: the
// document's fields (`title`, `phases`, and the v1 `type` some readers still
// read) go under `design`, every other field stays beside it as a row field.
// `valid` is written as the row's stored completeness, `complete` (#1325). A
// field left out is left out of the result too. This file is a test helper,
// not a test: its name does not end in .node-test.mjs.

const DOCUMENT_FIELDS = ["title", "phases", "type"];

export function listedDesign(fields = {}) {
    const design = {};
    const row = {};
    for (const [key, value] of Object.entries(fields)) {
        if (DOCUMENT_FIELDS.includes(key)) {
            design[key] = value;
        } else if (key === "valid") {
            row.complete = value;
        } else {
            row[key] = value;
        }
    }
    return { ...row, design };
}
