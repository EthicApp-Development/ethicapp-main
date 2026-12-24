// The downloads of the activity reports page (#1375, epic #1364).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    OTHER_ITEM_TYPE_LABEL_KEY,
    chatTranscriptUrl,
    itemTypeLabelKey,
    reportItemTypes,
    reportsUrl,
    responsesReportUrl,
} from "../activity-report-downloads.js";

describe("activity report downloads (#1375)", () => {
    it("builds the URLs of the item types, a responses report and the chat transcript", () => {
        assert.equal(reportsUrl(12), "/activity/12/reports");
        assert.equal(responsesReportUrl(12, "semantic-differential"),
            "/activity/12/full_report?item_type=semantic-differential");
        assert.equal(responsesReportUrl(12, "a b&c"), "/activity/12/full_report?item_type=a%20b%26c");
        assert.equal(chatTranscriptUrl(12), "/activity/12/chat_transcript");
    });

    it("adds include_superseded only when asked (#1423)", () => {
        assert.equal(responsesReportUrl(12, "semantic-differential", { includeSuperseded: true }),
            "/activity/12/full_report?item_type=semantic-differential&include_superseded=true");
        assert.equal(chatTranscriptUrl(12, { includeSuperseded: true }),
            "/activity/12/chat_transcript?include_superseded=true");
        for (const includeSuperseded of [false, "true", 1, undefined]) {
            assert.equal(responsesReportUrl(12, "x", { includeSuperseded }),
                "/activity/12/full_report?item_type=x");
            assert.equal(chatTranscriptUrl(12, { includeSuperseded }), "/activity/12/chat_transcript");
        }
    });

    it("names each known item type by its key, and any other by the generic one", () => {
        assert.equal(itemTypeLabelKey("semantic-differential"),
            "activity_reports_item_type_semantic_differential");
        assert.equal(itemTypeLabelKey("rankable-list"), "activity_reports_item_type_rankable_list");
        for (const type of ["essay", "toString", "", undefined]) {
            assert.equal(itemTypeLabelKey(type), OTHER_ITEM_TYPE_LABEL_KEY);
        }
    });

    it("reads the item types of the API's answer, once each", () => {
        assert.deepEqual(reportItemTypes({ itemTypes: ["semantic-differential", "rankable-list",
            "semantic-differential", "", 3] }), ["semantic-differential", "rankable-list"]);
        for (const body of [null, {}, { itemTypes: "semantic-differential" }]) {
            assert.deepEqual(reportItemTypes(body), []);
        }
    });
});
