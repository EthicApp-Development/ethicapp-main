// validateDesignV2Shape (epic #1321): the design v2 schema, then each item's
// shape with the item type registry.
/* global URL */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { validateDesignV2Shape } from "../design-v2-shape.js";
import { upgradeDesignV1ToV2 } from "../upgrade-design-v1-to-v2.js";
import { counterKeys } from "./reference-checks.mjs";

function convertedSeed() {
    const input = JSON.parse(fs.readFileSync(
        new URL("./fixtures/seed-three-phases-ai.json", import.meta.url),
        "utf8",
    ));
    return upgradeDesignV1ToV2(input, { newKey: counterKeys(), validate: () => [] }).document;
}

function codesAndPaths(errors) {
    return errors.map(({ code, path }) => `${code} ${path}`);
}

describe("validateDesignV2Shape", () => {
    it("accepts a converted design", () => {
        assert.deepEqual(validateDesignV2Shape(convertedSeed()), []);
    });

    it("accepts an incomplete design: completeness errors do not count", () => {
        const document = convertedSeed();
        document.title = "";
        document.phases[0].items[0].definition.q_text = "";
        document.phases[0].items[0].definition.points = 1;
        document.phases[1].items = [];
        assert.deepEqual(validateDesignV2Shape(document), []);
    });

    it("reports the design schema's errors as JSON Pointers", () => {
        const document = convertedSeed();
        document.extra = true;
        document.phases[1].mode = "pairs";
        assert.deepEqual(codesAndPaths(validateDesignV2Shape(document)).sort(), [
            "schema-violation /extra",
            "schema-violation /phases/1/mode",
        ]);
    });

    it("reports each item's shape errors under the item's path", () => {
        const document = convertedSeed();
        document.phases[0].items[0].definition.points = "seven";
        document.phases[2].items[0].type = "matrix";
        assert.deepEqual(codesAndPaths(validateDesignV2Shape(document)), [
            "schema-violation /phases/0/items/0/definition/points",
            "unknown-type /phases/2/items/0/type",
        ]);
    });

    it("skips the item checks while the design schema fails", () => {
        const document = convertedSeed();
        document.phases[0].items[0].type = "matrix";
        delete document.title;
        assert.deepEqual(codesAndPaths(validateDesignV2Shape(document)), [
            "schema-violation /title",
        ]);
    });

    it("uses an injected item validator", () => {
        const document = convertedSeed();
        const seen = [];
        const errors = validateDesignV2Shape(document, {
            validateItem: item => {
                seen.push(item.key);
                return { shapeErrors: [{ code: "example", path: "definition.q_text" }] };
            },
        });
        const itemCount = document.phases.reduce((sum, phase) => sum + phase.items.length, 0);
        assert.equal(seen.length, itemCount);
        assert.equal(errors[0].path, "/phases/0/items/0/definition/q_text");
    });
});
