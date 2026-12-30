import assert from "node:assert/strict";
import { describe, it } from "vitest";

import {
    formatTakeoutDate,
    formatTakeoutSize,
    TAKEOUT_STATE,
    takeoutDownloadUrl,
    takeoutErrorKey,
    takeoutState,
} from "../takeoutRequest.js";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");

describe("takeoutState", () => {
    it("has no state without a request", () => {
        assert.equal(takeoutState(null, NOW), TAKEOUT_STATE.NONE);
        assert.equal(takeoutState(undefined, NOW), TAKEOUT_STATE.NONE);
    });

    it("reads requested and processing as in progress", () => {
        assert.equal(takeoutState({ status: "requested" }, NOW), TAKEOUT_STATE.IN_PROGRESS);
        assert.equal(takeoutState({ status: "processing" }, NOW), TAKEOUT_STATE.IN_PROGRESS);
    });

    it("reads a ready package past its expiry as expired", () => {
        const ready = { status: "ready", expiresAt: "2026-12-26T12:00:00.000Z" };
        assert.equal(takeoutState(ready, NOW), TAKEOUT_STATE.READY);
        assert.equal(takeoutState(ready, Date.parse(ready.expiresAt)), TAKEOUT_STATE.EXPIRED);
        assert.equal(takeoutState({ status: "ready", expiresAt: null }, NOW), TAKEOUT_STATE.READY);
    });

    it("reads failed and expired, and an unknown status as expired", () => {
        assert.equal(takeoutState({ status: "failed" }, NOW), TAKEOUT_STATE.FAILED);
        assert.equal(takeoutState({ status: "expired" }, NOW), TAKEOUT_STATE.EXPIRED);
        assert.equal(takeoutState({ status: "archived" }, NOW), TAKEOUT_STATE.EXPIRED);
    });
});

describe("takeoutErrorKey", () => {
    it("explains each error code of the processor", () => {
        assert.equal(takeoutErrorKey("PACKAGE_BUILD_FAILED"), "takeout_error_build_failed");
        assert.equal(takeoutErrorKey("REQUEST_TIMED_OUT"), "takeout_error_timed_out");
        assert.equal(takeoutErrorKey("FS_ENOSPC"), "takeout_error_storage");
        assert.equal(takeoutErrorKey("FS_ERROR"), "takeout_error_storage");
        assert.equal(takeoutErrorKey("INVALID_REQUEST"), "takeout_error_unknown");
        assert.equal(takeoutErrorKey(null), "takeout_error_unknown");
    });
});

describe("takeoutDownloadUrl", () => {
    it("points at the request's download", () => {
        assert.equal(takeoutDownloadUrl(42), "/takeout/42/download");
        assert.equal(takeoutDownloadUrl("a/b"), "/takeout/a%2Fb/download");
    });
});

describe("formatTakeoutDate", () => {
    it("formats a date and time in the UI language", () => {
        const value = "2026-12-26T12:00:00.000Z";
        assert.match(formatTakeoutDate(value, "es_CL"), /diciembre de 2026/u);
        assert.match(formatTakeoutDate(value, "en_US"), /December 2\d, 2026/u);
    });

    it("is empty for a missing or invalid date", () => {
        assert.equal(formatTakeoutDate(null, "en_US"), "");
        assert.equal(formatTakeoutDate("not a date", "en_US"), "");
    });
});

describe("formatTakeoutSize", () => {
    it("formats a size with its unit in the UI language", () => {
        assert.equal(formatTakeoutSize(12_345_678, "en_US"), "12.3 MB");
        assert.equal(formatTakeoutSize(12_345_678, "es_CL"), "12,3 MB");
        assert.equal(formatTakeoutSize(2_500_000_000, "en_US"), "2.5 GB");
        assert.equal(formatTakeoutSize(1_500, "en_US"), "1.5 kB");
        assert.equal(formatTakeoutSize(22, "en_US"), "22 bytes");
        assert.equal(formatTakeoutSize(0, "en_US"), "0 bytes");
    });

    it("is empty when the size is unknown", () => {
        assert.equal(formatTakeoutSize(null, "en_US"), "");
        assert.equal(formatTakeoutSize(-1, "en_US"), "");
        assert.equal(formatTakeoutSize(Number.NaN, "en_US"), "");
    });
});
