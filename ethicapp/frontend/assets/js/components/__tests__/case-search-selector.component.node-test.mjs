// The case picker of the design forms, and its read-only state for a design
// in use, whose case activities read (epic #1364, review of wave 2).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import caseSearchSelectorComponent, {
    CaseSearchSelectorController,
} from "../case-search-selector.component.js";

const VIEWS_URL = new URL("../../../static/views/teacher/", import.meta.url);

function readView(path) {
    return readFileSync(new URL(path, VIEWS_URL), "utf8");
}

function selector({ readOnly = false } = {}) {
    const calls = { selected: [], cleared: 0 };
    const vm = new CaseSearchSelectorController({ searchCases: async () => [] });
    vm.associatedCase = { id: 4, title: "Case" };
    vm.readOnly = readOnly;
    vm.onSelect = ({ caseItem }) => calls.selected.push(caseItem);
    vm.onClear = () => {
        calls.cleared += 1;
    };
    vm.$onInit();
    return { vm, calls };
}

describe("case-search-selector (epic #1364)", () => {
    it("selects and clears a case while editable", () => {
        const { vm, calls } = selector();

        vm.selectCase({ id: 9, title: "Another" });
        assert.equal(vm.selectedCaseLabel, "Another");
        vm.clearCase();

        assert.deepEqual(calls.selected, [{ id: 9, title: "Another" }]);
        assert.equal(calls.cleared, 1);
        assert.equal(vm.associatedCase, null);
    });

    it("changes nothing while read-only", () => {
        const { vm, calls } = selector({ readOnly: true });

        vm.selectCase({ id: 9, title: "Another" });
        vm.clearCase();

        assert.deepEqual(vm.associatedCase, { id: 4, title: "Case" });
        assert.equal(vm.selectedCaseLabel, "Case");
        assert.deepEqual(calls.selected, []);
        assert.equal(calls.cleared, 0);
    });

    it("binds the read-only state, and its template hides the search and the remove button", () => {
        assert.equal(caseSearchSelectorComponent.bindings.readOnly, "<");
        const template = readView("fragments/case-search-selector.template.html");

        assert.match(template, /<div class="search-field-wrapper[^"]*" ng-if="!\$ctrl\.readOnly">/u);
        assert.match(template, /ng-click="\$ctrl\.clearCase\(\)" ng-if="!\$ctrl\.readOnly"/u);
    });
});

describe("design editor template for a design in use (epic #1364)", () => {
    const template = readView("design.edit.html");

    it("disables the language and makes the case picker read-only", () => {
        assert.match(template, /id="designLanguage"[\s\S]*?ng-disabled="dec\.columnsLocked"/u);
        assert.match(template, /<case-search-selector[\s\S]*?read-only="dec\.columnsLocked"/u);
    });

    it("says why, in a note shown only for a design in use", () => {
        assert.match(template,
            /ng-if="dec\.columnsLocked"[\s\S]*?\{\{ 'design_case_language_locked_note' \| translate \}\}/u);
    });

    it("has the note's text and the refused save's message in both locales", () => {
        for (const locale of ["es_CL", "en_US"]) {
            const catalog = JSON.parse(readFileSync(new URL(`../../../locales/${locale}.json`, VIEWS_URL), "utf8"));
            for (const key of ["design_case_language_locked_note", "save_design_case_locked",
                "launch_wizard_error_session_launched"]) {
                assert.equal(typeof catalog[key], "string", `${locale}: ${key}`);
            }
        }
    });
});
