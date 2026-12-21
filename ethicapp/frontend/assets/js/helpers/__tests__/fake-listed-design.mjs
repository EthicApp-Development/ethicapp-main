// A design as GET /designs lists it (#1326, epic #1321), for tests: the
// document's fields (`title`, `phases`, and `valid` and `type`, which v1
// documents hold and the editor's validator reads) go under `design`, every
// other field stays beside it as a row field. A field left out is left out of
// the document too. This file is a test helper, not a test: its name does not
// end in .node-test.mjs.

const DOCUMENT_FIELDS = ["title", "phases", "valid", "type"];

export function listedDesign(fields = {}) {
    const design = {};
    const row = {};
    for (const [key, value] of Object.entries(fields)) {
        if (DOCUMENT_FIELDS.includes(key)) {
            design[key] = value;
        } else {
            row[key] = value;
        }
    }
    return { ...row, design };
}
