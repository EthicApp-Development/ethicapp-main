// The parameters the PDF render worker passes to the statements that end a
// claim: each carries the claim's token, so a render whose PDF was queued
// again meanwhile changes nothing (#1454). The statements themselves are
// tested against PostgreSQL in pdf-render-job-statements.integration-test.mjs.

import assert from "node:assert/strict";
import test from "node:test";

import {
    CLAIM_NEXT_JOB_SQL,
    CLAIM_TOKEN_KEY,
    MARK_JOB_COMPLETED_SQL,
    MARK_JOB_FAILED_SQL,
    claimTokenOf,
    completionParams,
    failureParams,
    retryDelaySeconds,
} from "../pdf-render-job-statements.js";

const TOKEN = "6f1c1f9e-3a52-4d55-9f43-0c1f7b8f2a10";

function claimedJob(overrides = {}) {
    return {
        id:                7,
        owner_id:          12,
        source_sha256:     "e".repeat(64),
        source_byte_count: "100",
        attempt_count:     1,
        max_attempts:      3,
        metadata:          { reason: "case_pdf_uploaded", [CLAIM_TOKEN_KEY]: TOKEN },
        ...overrides,
    };
}

test("the claim writes a token that the completion and the failure require", () => {
    assert.match(CLAIM_NEXT_JOB_SQL, /jsonb_build_object\('claimToken', gen_random_uuid\(\)::text\)/);
    assert.match(MARK_JOB_COMPLETED_SQL, /status = 'processing' AND metadata ->> 'claimToken' = \$7::text/);
    assert.match(MARK_JOB_FAILED_SQL, /status = 'processing' AND metadata ->> 'claimToken' = \$6::text/);
});

test("claimTokenOf reads the claim's token, and null without one", () => {
    assert.equal(claimTokenOf(claimedJob()), TOKEN);
    assert.equal(claimTokenOf(claimedJob({ metadata: {} })), null);
    assert.equal(claimTokenOf(claimedJob({ metadata: null })), null);
});

test("completionParams pass the rendered file's digest and the claim's token", () => {
    const params = completionParams(claimedJob(), {
        pageCount:    3,
        manifestPath: "/uploads/cases/12/representation.json",
        metadata:     { renderer: { pageCount: 3 } },
        source:       { sha256: "a".repeat(64), byteCount: 4096 },
    });

    assert.deepEqual(params, [
        7,
        3,
        "/uploads/cases/12/representation.json",
        JSON.stringify({ renderer: { pageCount: 3 } }),
        "a".repeat(64),
        4096,
        TOKEN,
    ]);
});

test("failureParams retry a job with attempts left, after a delay that grows with the attempts", () => {
    const observedAt = new Date("2026-12-25T10:00:00.000Z");

    const params = failureParams(claimedJob({ attempt_count: 2 }), new Error("pdftoppm crashed."), observedAt);

    assert.deepEqual(params, [
        7,
        "pending",
        120,
        "pdftoppm crashed.",
        JSON.stringify({ lastWorkerError: { message: "pdftoppm crashed.", observedAt: "2026-12-25T10:00:00.000Z" } }),
        TOKEN,
    ]);
});

test("failureParams fail a job on its last attempt, with a default message", () => {
    const params = failureParams(claimedJob({ attempt_count: 3 }), new Error(""));

    assert.equal(params[1], "failed");
    assert.equal(params[2], 0);
    assert.equal(params[3], "PDF render failed.");
    assert.equal(params[5], TOKEN);
});

test("retryDelaySeconds waits a minute per attempt, at most fifteen", () => {
    assert.equal(retryDelaySeconds(1), 60);
    assert.equal(retryDelaySeconds(0), 60);
    assert.equal(retryDelaySeconds(5), 300);
    assert.equal(retryDelaySeconds(40), 900);
});
