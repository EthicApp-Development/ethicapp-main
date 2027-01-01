// What the activity entries of a takeout package share (#1301, epic #1296):
// their paths, kind and media type, and the checked teacher and export time.
// The documents themselves are tested in generic-activity-entries.node-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { toIsoDateTime, toLocalId } from "../activity-document-common.js";
import {
    ACTIVITY_ENTRY_KIND,
    ACTIVITY_ENTRY_MEDIA_TYPE,
    activityEntryPath,
    bySession,
    exportContextOf,
    rowsOf,
    toActivityEntries,
} from "../activity-entries.js";

describe("takeout activity helpers (#1301)", () => {
    it("names activity paths by position from 1", () => {
        assert.equal(activityEntryPath(1), "activities/1/activity.json");
        assert.equal(activityEntryPath(12), "activities/12/activity.json");
        assert.throws(() => activityEntryPath(0), RangeError);
        assert.throws(() => activityEntryPath(1.5), RangeError);
    });

    it("lists documents as entries in the order given", () => {
        assert.deepEqual(toActivityEntries([{ a: 1 }, { b: 2 }]), [
            { path:      "activities/1/activity.json", kind:      ACTIVITY_ENTRY_KIND,
                mediaType: ACTIVITY_ENTRY_MEDIA_TYPE, document:  { a: 1 } },
            { path:      "activities/2/activity.json", kind:      "activity_document",
                mediaType: "application/json", document:  { b: 2 } },
        ]);
    });

    it("groups rows by session, keeping their order", () => {
        const map = bySession([
            { session_id: "7", id: 1 }, { session_id: 8, id: 2 }, { session_id: 7, id: 3 },
        ]);
        assert.deepEqual(rowsOf(map, 7).map(row => row.id), [1, 3]);
        assert.deepEqual(rowsOf(map, 9), []);
    });

    it("checks the teacher and the export time", () => {
        assert.deepEqual(exportContextOf({ userId: "50", now: () => new Date("2026-12-20T10:15:00Z") }),
            { teacherId: 50, exportedAt: "2026-12-20T10:15:00.000Z" });
        assert.throws(() => exportContextOf({ userId: null, now: () => new Date() }), TypeError);
        assert.throws(() => exportContextOf({ userId: "x", now: () => new Date() }), TypeError);
        assert.throws(() => exportContextOf({ userId: 50, now: () => "never" }), TypeError);
    });

    it("reads local ids and times defensively", () => {
        assert.equal(toLocalId("42"), 42);
        assert.equal(toLocalId(0), null);
        assert.equal(toLocalId(""), null);
        assert.equal(toLocalId("9007199254740993"), null);
        assert.equal(toIsoDateTime(new Date("2026-01-01T00:00:00Z")), "2026-01-01T00:00:00.000Z");
        assert.equal(toIsoDateTime("2026-01-01T00:00:00Z"), "2026-01-01T00:00:00.000Z");
        assert.equal(toIsoDateTime(new Date(Number.NaN)), null);
        assert.equal(toIsoDateTime(null), null);
    });
});
