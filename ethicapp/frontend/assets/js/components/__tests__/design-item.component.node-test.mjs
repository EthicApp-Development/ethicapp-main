// The design card (#979, epic #966): only the design view and the activity
// dashboard use it, so it declares the bindings they pass and nothing else.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import designItemComponent from "../design-item.component.js";

const VIEWS_URL = new URL("../../../static/views/teacher/", import.meta.url);

function readView(path) {
    return readFileSync(new URL(path, VIEWS_URL), "utf8");
}

function kebabToCamel(name) {
    return name.replace(/-([a-z])/gu, (_match, letter) => letter.toUpperCase());
}

// The attributes of every `<design-item>` element in a template.
function designItemAttributes(html) {
    return [...html.matchAll(/<design-item\b([^>]*)>/gu)]
        .flatMap(([, attributes]) => [...attributes.matchAll(/([a-z-]+)="/gu)])
        .map(([, name]) => kebabToCamel(name));
}

describe("design-item", () => {
    const users = ["design.view.html", "activity.view.html"];

    it("declares every binding its templates pass", () => {
        const bindings = Object.keys(designItemComponent.bindings);
        for (const view of users) {
            const attributes = designItemAttributes(readView(view));
            assert.ok(attributes.length > 0, `${view} uses design-item`);
            for (const attribute of attributes) {
                assert.ok(bindings.includes(attribute), `${view} passes ${attribute}`);
            }
        }
    });

    it("keeps no binding that no template passes", () => {
        const passed = new Set(users.flatMap(view => designItemAttributes(readView(view))));
        const unused = Object.keys(designItemComponent.bindings).filter(name => !passed.has(name));
        assert.deepEqual(unused, []);
    });

    it("offers launch, edit and sharing, and none of the old pages' actions", () => {
        const template = readView("fragments/design-item.template.html");
        assert.match(template, /\$ctrl\.onLaunch\(/u);
        assert.match(template, /\$ctrl\.onEdit\(/u);
        assert.match(template, /\$ctrl\.onTogglePublic\(/u);
        assert.doesNotMatch(template,
            /onSelect|onDelete|onDuplicate|onArchive|onImport|onView|selectedDesignId/u);
    });
});

// The card reads a listed design (#1326): the title, phases and validity from
// its document, the author of another teacher's design from beside it.
describe("design-item, a listed design", () => {
    function card(design) {
        const ctrl = new designItemComponent.controller();
        ctrl.design = design;
        return ctrl;
    }

    const LISTED = {
        id:          4,
        authorName:  "Andrea Rojas",
        authorEmail: "andrea@example.org",
        complete:    true,
        design:      { title: " Bridge ", phases: [{}, {}] },
    };

    it("reads the title and phases from the document, and the stored completeness", () => {
        const ctrl = card(LISTED);
        assert.equal(ctrl.getTitle(), "Bridge");
        assert.equal(ctrl.getPhaseCount(), 2);
        assert.equal(ctrl.isValid(), true);
        assert.equal(card({ ...LISTED, complete: null }).isValid(), false);
    });

    it("reads the author beside the document, never from metainfo", () => {
        assert.equal(card(LISTED).getAuthorLabel(), "Andrea Rojas");
        assert.equal(card(LISTED).hasAuthorEmail(), true);
        const v1 = card({ design: { metainfo: { authorName: "Ana", email: "ana@example.org" } } });
        assert.equal(v1.getAuthorLabel(), "");
        assert.equal(v1.hasAuthorEmail(), false);
    });

    // A converted ranking design (#1331): a badge, and neither edit nor launch.
    it("offers neither edit nor launch for a design not available yet", () => {
        const unavailable = card({ ...LISTED, complete: false, available: false });
        assert.equal(unavailable.isAvailable(), false);
        assert.equal(unavailable.canEdit(), false);
        assert.equal(unavailable.canLaunch(), false);
        assert.equal(card({ ...LISTED, available: false }).canLaunch(), false, "even if complete");

        const ready = card(LISTED);
        assert.equal(ready.isAvailable(), true);
        assert.equal(ready.canEdit(), true);
        assert.equal(ready.canLaunch(), true);
    });

    // A launched design is edited like any other (#1368, epic #1364, decision D).
    it("offers edit for a launched design", () => {
        assert.equal(card({ ...LISTED, locked: true }).canEdit(), true);
        assert.equal(card({ ...LISTED, locked: true, available: false }).canEdit(), false);
    });

    it("shows the badge and gates edit and launch in its template", () => {
        const template = readView("fragments/design-item.template.html");
        assert.match(template, /ng-if="!\$ctrl\.isAvailable\(\)"[^>]*>\s*<span[^>]*designs-status-unavailable/u);
        assert.match(template, /\$ctrl\.isFunction\(\$ctrl\.onLaunch\) && \$ctrl\.canLaunch\(\)/u);
        assert.match(template, /\$ctrl\.isFunction\(\$ctrl\.onEdit\) && \$ctrl\.canEdit\(\)/u);
    });

    it("reads no document field in its template", () => {
        const template = readView("fragments/design-item.template.html");
        assert.doesNotMatch(template, /metainfo|\$ctrl\.design\.(phases|valid|type)\b/u);
    });
});
