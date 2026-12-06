import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { guardTranslationInstant } from "../translation-id-guard.js";

function recorder() {
    const calls = [];
    const instant = function (...args) {
        calls.push({ self: this, args });
        return `translated:${args[0]}`;
    };
    return { calls, instant };
}

describe("guardTranslationInstant", () => {
    it("passes an ordinary id and its arguments through, with the same `this`", () => {
        const { calls, instant } = recorder();
        const service = { instant: guardTranslationInstant(instant) };
        const params = { title: "A" };

        assert.equal(service.instant("cases_delete_dialog_title", params, "x", "es_CL"), "translated:cases_delete_dialog_title");
        assert.equal(calls.length, 1);
        assert.equal(calls[0].self, service);
        assert.deepEqual(calls[0].args, ["cases_delete_dialog_title", params, "x", "es_CL"]);
    });

    it("returns an id with interpolation markup as it is, without calling instant", () => {
        const { calls, instant } = recorder();
        const guarded = guardTranslationInstant(instant);

        for (const id of ["{{ 1 + 1 }}", "team {{x}}", "{{"]) {
            assert.equal(guarded(id), id);
        }
        assert.equal(calls.length, 0);
    });

    it("passes null, undefined and non-strings through", () => {
        const { calls, instant } = recorder();
        const guarded = guardTranslationInstant(instant);

        guarded(null);
        guarded(undefined);
        guarded(7);
        assert.deepEqual(calls.map(call => call.args[0]), [null, undefined, 7]);
    });

    it("guards each id of an array and answers an object of id to result", () => {
        const { calls, instant } = recorder();
        const guarded = guardTranslationInstant(instant);

        assert.deepEqual(guarded(["team", "{{ 1 + 1 }}"], { a: 1 }), {
            "team":        "translated:team",
            "{{ 1 + 1 }}": "{{ 1 + 1 }}",
        });
        assert.deepEqual(calls.map(call => call.args), [["team", { a: 1 }]]);
    });

    it("uses the start symbol it is given", () => {
        const { calls, instant } = recorder();
        const guarded = guardTranslationInstant(instant, "[[");

        assert.equal(guarded("[[ 1 + 1 ]]"), "[[ 1 + 1 ]]");
        assert.equal(guarded("{{ 1 + 1 }}"), "translated:{{ 1 + 1 }}");
        assert.equal(calls.length, 1);
    });

    it("is installed on $translate by the teacher module", () => {
        const source = readFileSync(new URL("../../modules/teacher/teacher-admin.mjs", import.meta.url), "utf8");

        assert.match(source, /decorator\(\s*"\$translate"/u);
        assert.match(source, /guardTranslationInstant\(\$delegate\.instant,\s*\$interpolate\.startSymbol\(\)\)/u);
    });
});
