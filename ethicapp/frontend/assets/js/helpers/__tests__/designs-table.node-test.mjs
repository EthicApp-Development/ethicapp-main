// The Designs page's tables (#975, epic #966): each row's status, its one
// visible action and its "⋯" menu, chosen by the design's state.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    DESIGNS_TAB_ARCHIVED,
    DESIGNS_TAB_MINE,
    DESIGNS_TAB_SHARED,
    buildDesignRow,
    buildDesignTables,
    primaryRowAction,
    rowMenuEntries,
    sharingState,
    statusLabel,
    tabFromSearch,
    tabSearchValue,
} from "../designs-table.js";
import { listedDesign } from "./fake-listed-design.mjs";

const READY = { status: "ready", errorCount: 0, activityCount: 0 };
const ERRORS = { status: "errors", errorCount: 2, activityCount: 0 };
const IN_USE = { status: "in-use", errorCount: 0, activityCount: 5 };

const ids = entries => entries.map(entry => entry.id);

describe("designs table, the visible action", () => {
    // A launched design is edited like any other (#1368, epic #1364, decision D).
    it("is Edit for a ready design or one in use, and Fix for one with errors", () => {
        assert.equal(primaryRowAction(READY).id, "edit");
        assert.equal(primaryRowAction(ERRORS).id, "fix");
        assert.equal(primaryRowAction(IN_USE).id, "edit");
        assert.equal(primaryRowAction(READY).key, "designs_action_edit");
        assert.equal(primaryRowAction(ERRORS).key, "designs_action_fix");
        assert.equal(primaryRowAction(IN_USE).key, "designs_action_edit");
    });

    it("is Restore for any archived design", () => {
        for (const status of [READY, ERRORS, IN_USE]) {
            assert.equal(primaryRowAction(status, { archived: true }).id, "restore");
        }
    });
});

describe("designs table, the row menu", () => {
    it("holds View, Duplicate, Archive and then Delete, without a launch entry", () => {
        for (const status of [READY, ERRORS, IN_USE]) {
            const menu = rowMenuEntries(status);
            assert.deepEqual(ids(menu), ["view", "duplicate", "archive", "delete"]);
            assert.equal(menu.some(entry => /launch/u.test(entry.id + entry.key)), false);
        }
    });

    it("holds View, Duplicate and Delete in the Archived tab", () => {
        assert.deepEqual(ids(rowMenuEntries(READY, { archived: true })), ["view", "duplicate", "delete"]);
    });

    it("marks Delete as dangerous and last", () => {
        const menu = rowMenuEntries(READY);
        const last = menu[menu.length - 1];
        assert.equal(last.id, "delete");
        assert.equal(last.danger, true);
        assert.equal(menu.filter(entry => entry.danger).length, 1);
    });

    it("enables Delete for a ready design and one with errors", () => {
        for (const status of [READY, ERRORS]) {
            const remove = rowMenuEntries(status).at(-1);
            assert.equal(remove.disabled, false);
            assert.equal(remove.reason, null);
        }
    });

    it("disables Delete for a design in use and says by how many activities", () => {
        const remove = rowMenuEntries(IN_USE).at(-1);
        assert.equal(remove.disabled, true);
        assert.deepEqual(remove.reason, { key: "designs_delete_in_use_other", params: { count: 5 } });

        const one = rowMenuEntries({ ...IN_USE, activityCount: 1 }).at(-1);
        assert.deepEqual(one.reason, { key: "designs_delete_in_use_one", params: { count: 1 } });
    });

    it("says only 'in use' for a locked design without activities of this teacher", () => {
        const remove = rowMenuEntries({ ...IN_USE, activityCount: 0 }).at(-1);
        assert.equal(remove.disabled, true);
        assert.deepEqual(remove.reason, { key: "designs_delete_in_use", params: {} });
    });

    it("keeps Delete disabled for an archived design in use", () => {
        assert.equal(rowMenuEntries(IN_USE, { archived: true }).at(-1).disabled, true);
    });
});

describe("designs table, the status column", () => {
    it("says ready, the number of errors or the number of activities", () => {
        assert.deepEqual(statusLabel(READY), { key: "designs_status_ready", params: {}, tone: "ready" });
        assert.deepEqual(statusLabel(ERRORS),
            { key: "designs_status_errors_other", params: { count: 2 }, tone: "errors" });
        assert.equal(statusLabel({ ...ERRORS, errorCount: 1 }).key, "designs_status_errors_one");
        assert.deepEqual(statusLabel(IN_USE),
            { key: "designs_status_in_use_other", params: { count: 5 }, tone: "in-use" });
        assert.equal(statusLabel({ ...IN_USE, activityCount: 1 }).key, "designs_status_in_use_one");
    });

    it("omits the number when it is not known", () => {
        assert.equal(statusLabel({ ...ERRORS, errorCount: 0 }).key, "designs_status_errors");
        assert.equal(statusLabel({ ...IN_USE, activityCount: 0 }).key, "designs_status_in_use");
    });
});

describe("designs table, the sharing switch", () => {
    it("is enabled for a valid design and disabled, with its reason, for one with errors or archived", () => {
        assert.deepEqual(sharingState(listedDesign({ valid: true })), { disabled: false, reasonKey: null });
        assert.deepEqual(sharingState(listedDesign({ valid: false })),
            { disabled: true, reasonKey: "designs_sharing_disabled_errors" });
        assert.deepEqual(sharingState(listedDesign({ valid: true }), { archived: true }),
            { disabled: true, reasonKey: "designs_sharing_disabled_archived" });
    });
});

describe("designs table, the lists", () => {
    const own = (id, createdAt, fields = {}) =>
        listedDesign({ id, userOwned: true, valid: true, createdAt, title: `D${id}`, ...fields });
    const theirs = (id, fields = {}) =>
        listedDesign({ id, userOwned: false, valid: true, visibility: "public", ...fields });
    const DESIGNS = [
        own(1, "2026-01-01T00:00:00Z", { title: "Old", phases: [{}] }),
        own(2, "2026-10-01T00:00:00Z", { valid: false, phases: [], associatedCase: { title: "Bridge" } }),
        own(3, "2026-05-01T00:00:00Z", { locked: true }),
        own(4, "2026-06-01T00:00:00Z", { archived: true }),
        theirs(5, { createdAt: "2026-02-01T00:00:00Z" }),
        theirs(6, { valid: false }),
        theirs(7, { archived: true }),
    ];
    const ACTIVITIES = [{ designId: 1 }, { designId: 1 }];

    it("lists own designs newest first, the archived apart, and the designs others share", () => {
        const tables = buildDesignTables(DESIGNS, ACTIVITIES);
        assert.deepEqual(tables.mine.map(row => row.id), [2, 3, 1]);
        assert.deepEqual(tables.archived.map(row => row.id), [4]);
        assert.deepEqual(tables.shared.map(design => design.id), [5]);
    });

    it("gives each row its status, action, menu and switch", () => {
        const tables = buildDesignTables(DESIGNS, ACTIVITIES);
        const byId = new Map(tables.mine.map(row => [row.id, row]));

        assert.equal(byId.get(1).primary.id, "edit", "used by two activities");
        assert.deepEqual(byId.get(1).status.params, { count: 2 });
        assert.equal(byId.get(2).primary.id, "fix");
        assert.equal(byId.get(2).sharing.disabled, true);
        assert.equal(byId.get(2).caseTitle, "Bridge");
        assert.equal(byId.get(2).phaseCountKey, "launch_wizard_phases_other");
        assert.equal(byId.get(3).primary.id, "edit", "locked");
        assert.equal(byId.get(3).menu.at(-1).disabled, true, "a locked design is not deleted");
        assert.equal(tables.archived[0].primary.id, "restore");
        assert.deepEqual(ids(tables.archived[0].menu), ["view", "duplicate", "delete"]);
    });

    it("builds a row with the title and the number of phases", () => {
        const row = buildDesignRow(DESIGNS[0], new Map());
        // The v2 title, at the document's root (#1326).
        assert.equal(row.title, "Old");
        assert.equal(buildDesignRow({ id: 9, design: { metainfo: { title: "V1" } } }, new Map()).title, "");
        assert.equal(row.phaseCount, 1);
        assert.equal(row.phaseCountKey, "launch_wizard_phases_one");
        assert.equal(row.primary.id, "edit");
    });

    it("gives the row the planned duration of its phases (#1107)", () => {
        const phases = [{ durationMinutes: 15 }, { durationMinutes: 5 }];
        const timed = buildDesignRow({ ...DESIGNS[0], design: { ...DESIGNS[0].design, phases } },
            new Map());
        assert.deepEqual(timed.plannedDuration,
            { key: "phase_duration_minutes", values: { minutes: 20 } });
        const untimed = buildDesignRow(
            { ...DESIGNS[0], design: { ...DESIGNS[0].design, phases: [{}] } },
            new Map()
        );
        assert.equal(untimed.plannedDuration, null);
    });

    it("lists nothing for a missing payload", () => {
        assert.deepEqual(buildDesignTables(undefined, undefined), { mine: [], archived: [], shared: [] });
    });
});

// A converted ranking design (#1331, decision D of epic #1321): the server
// says `available: false`. It can be viewed, duplicated, archived and
// deleted, but not edited, launched or shared.
describe("designs table, a design not available yet (#1331)", () => {
    const UNAVAILABLE = { status: "unavailable", errorCount: 0, activityCount: 0, inUse: false };
    const UNAVAILABLE_IN_USE = { ...UNAVAILABLE, activityCount: 2, inUse: true };
    const unavailable = (id, fields = {}) => listedDesign({
        id, userOwned: true, valid: false, available: false, title: `R${id}`, ...fields,
    });
    const EDITING = ["edit", "fix", "duplicate-to-edit"];

    it("shows a 'Not available yet' badge with a tooltip in the Status column", () => {
        assert.deepEqual(statusLabel(UNAVAILABLE), {
            key:        "designs_status_unavailable",
            params:     {},
            tone:       "unavailable",
            tooltipKey: "designs_unavailable_tooltip",
        });
        assert.equal(statusLabel(READY).tooltipKey, undefined);
    });

    it("offers View as the visible action, never edit, and Restore in the Archived tab", () => {
        for (const status of [UNAVAILABLE, UNAVAILABLE_IN_USE]) {
            assert.equal(primaryRowAction(status).id, "view");
            assert.equal(primaryRowAction(status).key, "designs_action_view");
        }
        assert.equal(primaryRowAction(UNAVAILABLE, { archived: true }).id, "restore");
    });

    it("keeps Duplicate, Archive and Delete in the menu, without View twice, edit or launch", () => {
        const menu = rowMenuEntries(UNAVAILABLE);
        assert.deepEqual(ids(menu), ["duplicate", "archive", "delete"]);
        assert.equal(menu.some(entry => EDITING.includes(entry.id) || /launch/u.test(entry.key)), false);
        assert.equal(menu.at(-1).disabled, false);
        assert.deepEqual(ids(rowMenuEntries(UNAVAILABLE, { archived: true })), ["view", "duplicate", "delete"]);
    });

    it("keeps Delete disabled while activities use it", () => {
        const remove = rowMenuEntries(UNAVAILABLE_IN_USE).at(-1);
        assert.equal(remove.disabled, true);
        assert.deepEqual(remove.reason, { key: "designs_delete_in_use_other", params: { count: 2 } });
    });

    it("cannot be shared, and says why", () => {
        assert.deepEqual(sharingState(unavailable(1)),
            { disabled: true, reasonKey: "designs_sharing_disabled_unavailable" });
        assert.deepEqual(sharingState(unavailable(1), { archived: true }),
            { disabled: true, reasonKey: "designs_sharing_disabled_archived" });
    });

    it("builds its row from the listed design, in use or not", () => {
        const tables = buildDesignTables(
            [unavailable(1, { createdAt: "2026-01-01T00:00:00Z" }), unavailable(2, { locked: true })],
            [{ designId: 2 }],
        );
        const byId = new Map(tables.mine.map(row => [row.id, row]));
        for (const id of [1, 2]) {
            assert.equal(byId.get(id).status.key, "designs_status_unavailable");
            assert.equal(byId.get(id).primary.id, "view");
            assert.equal(byId.get(id).sharing.disabled, true);
        }
        assert.equal(byId.get(1).menu.at(-1).disabled, false);
        assert.equal(byId.get(2).menu.at(-1).disabled, true, "used by an activity");
    });
});

describe("designs page, the tab in the URL", () => {
    it("reads the tab, defaulting to My designs", () => {
        assert.equal(tabFromSearch({}), DESIGNS_TAB_MINE);
        assert.equal(tabFromSearch({ tab: "shared" }), DESIGNS_TAB_SHARED);
        assert.equal(tabFromSearch({ tab: "archived" }), DESIGNS_TAB_ARCHIVED);
        assert.equal(tabFromSearch({ tab: "nope" }), DESIGNS_TAB_MINE);
        assert.equal(tabFromSearch(undefined), DESIGNS_TAB_MINE);
    });

    it("writes no parameter for My designs", () => {
        assert.equal(tabSearchValue(DESIGNS_TAB_MINE), null);
        assert.equal(tabSearchValue(DESIGNS_TAB_SHARED), "shared");
        assert.equal(tabSearchValue(DESIGNS_TAB_ARCHIVED), "archived");
        assert.equal(tabSearchValue("nope"), null);
    });
});
