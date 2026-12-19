// The stored design document does not carry the row's `id` or `uuid` (#1297).
import assert from "node:assert/strict";
import test from "node:test";
import { withoutDesignIdentity } from "../design-document.js";

test("withoutDesignIdentity drops `id` and `uuid` and keeps everything else", () => {
    const document = {
        id:       12,
        uuid:     "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01",
        type:     "ranking",
        metainfo: { title: "Design" },
        phases:   [{ mode: "individual" }],
    };

    assert.deepEqual(withoutDesignIdentity(document), {
        type:     "ranking",
        metainfo: { title: "Design" },
        phases:   [{ mode: "individual" }],
    });
});

test("withoutDesignIdentity leaves its argument as it was", () => {
    const document = { id: 12, uuid: "0b7c1f0e-5d4a-4c55-9a43-2f3b8f6f1a01", phases: [] };

    withoutDesignIdentity(document);

    assert.deepEqual(Object.keys(document), ["id", "uuid", "phases"]);
});

test("withoutDesignIdentity accepts a document without identity fields", () => {
    assert.deepEqual(withoutDesignIdentity({ phases: [] }), { phases: [] });
});
