// The failure log of the shared leased processor (#1465): by default a
// failed request needs an administrator's retry; a processor whose failures
// are handled otherwise (takeout imports, which the teacher uploads again)
// says so with `failureNote`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    createLeasedRequestProcessor,
    DEFAULT_FAILURE_NOTE,
} from "../leased-request-processor.js";

function failingProcessor(options = {}) {
    const lines = [];
    const failed = [];
    const processor = createLeasedRequestProcessor({
        label:   "[test]",
        store:   {
            markFailed: async (id, code) => failed.push([id, code]),
        },
        attempt: async () => ({ outcome: "error", code: "BROKEN", retryable: false }),
        logger:  {
            info() {},
            warn() {},
            error: line => lines.push(line),
        },
        ...options,
    });
    return { processor, lines, failed };
}

describe("leased request processor failure log (#1465)", () => {
    it("says by default that a failed request needs an administrator's retry", async () => {
        const { processor, lines, failed } = failingProcessor();

        assert.equal(await processor.processRequest({ id: 7, attempts: 0 }), "failed");

        assert.deepEqual(failed, [[7, "BROKEN"]]);
        assert.equal(DEFAULT_FAILURE_NOTE, "it needs an administrator's retry");
        assert.deepEqual(lines, ["[test] Request 7 failed with BROKEN; it needs an administrator's retry."]);
    });

    it("uses the processor's own note when it has one", async () => {
        const { processor, lines } = failingProcessor({ failureNote: "the teacher may upload the package again" });

        await processor.processRequest({ id: 8, attempts: 0 });

        assert.deepEqual(lines, ["[test] Request 8 failed with BROKEN; the teacher may upload the package again."]);
    });
});
