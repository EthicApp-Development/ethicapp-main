// The library's SQL readers of a design's title read the v2 title, at the
// document's root (#1326, epic #1321): `design ->> 'title'`, with no fallback
// to `metainfo`, which v2 documents do not have. The takeout export keeps its
// v1 readers until `ethicapp-takeout/v2` (#1332). The canonical seed's match
// (scripts/canonical-design-seed.js, #1328) is not a library reader: it also
// reads a v1 row's `metainfo.title`, to find a seed row the cutover has not
// converted yet, and its own suite covers it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

const READERS = [
    "controllers/designs.js",
    "controllers/cases.js",
    "controllers/activities/activities-common.js",
    "helpers/case-usage.js",
    "helpers/teacher-activity-list.js",
];

// A JSON path into `metainfo` in SQL: `#>> '{metainfo,...}'` or `-> 'metainfo'`.
const METAINFO_SQL_PATH = /'\{metainfo\b|->>? 'metainfo'/u;

function source(path) {
    return fs.readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

describe("SQL readers of a design's title (#1326)", () => {
    for (const path of READERS) {
        it(`${path} reads no metainfo path and reads the root title`, () => {
            const text = source(path);

            assert.doesNotMatch(text, METAINFO_SQL_PATH);
            // The design's own title, or that of the design an activity runs
            // (its snapshot, #1368, through activityDesignDocumentSql).
            assert.match(text, /(?:design|\$\{ACTIVITY_DESIGN\}) ->> 'title'/u);
        });
    }
});
