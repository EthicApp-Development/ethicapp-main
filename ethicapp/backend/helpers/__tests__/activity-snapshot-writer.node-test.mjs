// The writer of an activity's design snapshot after launch (epic #1414):
// pure changes that leave the given document untouched and change only what
// they name, refusals of a phase or item the snapshot does not have, and the
// read-lock-write sequence on a fake client.
import assert from "node:assert/strict";
import test from "node:test";

import {
    LOCK_ACTIVITY_SNAPSHOT_SQL,
    readSnapshotForUpdate,
    snapshotItem,
    snapshotPhaseIndexByKey,
    SnapshotTargetError,
    updateSnapshot,
    withSnapshotItemDefinition,
    withSnapshotPhase,
    withSnapshotPhaseInstructions,
    WRITE_ACTIVITY_SNAPSHOT_SQL,
    writeSnapshot,
} from "../activity-snapshot-writer.js";
import {
    designKey,
    designPhase,
    designV2,
    semanticDifferentialItem,
} from "./phase-start-design-fixtures.mjs";

const PHASE_KEYS = [designKey(1), designKey(2)];
const ITEM_KEYS = [designKey(11), designKey(12), designKey(21)];

function design() {
    return designV2([
        designPhase(PHASE_KEYS[0], {
            instructionsContentType: "text/markdown",
            items:                   [
                semanticDifferentialItem(ITEM_KEYS[0], "One"),
                semanticDifferentialItem(ITEM_KEYS[1], "Two"),
            ],
        }),
        designPhase(PHASE_KEYS[1], { items: [semanticDifferentialItem(ITEM_KEYS[2], "Three")] }),
    ]);
}

test("finds phases by key and items by phase and key", () => {
    assert.equal(snapshotPhaseIndexByKey(design(), PHASE_KEYS[1]), 1);
    assert.equal(snapshotPhaseIndexByKey(design(), designKey(9)), -1);
    assert.equal(snapshotItem(design(), 0, ITEM_KEYS[1]).definition.q_text, "Two");
    assert.equal(snapshotItem(design(), 1, ITEM_KEYS[1]), null, "the item is in another phase");
});

test("replaces one item's definition and nothing else", () => {
    const original = design();
    const frozen = structuredClone(original);
    const definition = { ...original.phases[0].items[1].definition, q_text: "Two, corrected" };

    const next = withSnapshotItemDefinition(original,
        { phaseIndex: 0, itemKey: ITEM_KEYS[1], definition });

    assert.deepEqual(original, frozen, "the given document is untouched");
    assert.deepEqual(next.phases[0].items[1],
        { ...frozen.phases[0].items[1], definition });
    assert.deepEqual(next.phases[0].items[0], frozen.phases[0].items[0]);
    assert.deepEqual(next.phases[1], frozen.phases[1]);
    definition.q_text = "Changed later";
    assert.equal(next.phases[0].items[1].definition.q_text, "Two, corrected", "copied");
});

test("replaces a phase's instructions, keeping its content type unless given", () => {
    const kept = withSnapshotPhaseInstructions(design(), 0, { instructions: "Read." });
    const set = withSnapshotPhaseInstructions(design(), 1,
        { instructions: "**Read.**", instructionsContentType: "text/markdown" });

    assert.deepEqual([kept.phases[0].instructions, kept.phases[0].instructionsContentType],
        ["Read.", "text/markdown"]);
    assert.deepEqual(kept.phases[0].items, design().phases[0].items);
    assert.deepEqual([set.phases[1].instructions, set.phases[1].instructionsContentType],
        ["**Read.**", "text/markdown"]);
    assert.equal(Object.hasOwn(kept.phases[1], "instructionsContentType"), false);
});

test("replaces a whole phase, for structural corrections", () => {
    const phase = designPhase(PHASE_KEYS[1], { items: [] });
    const next = withSnapshotPhase(design(), 1, phase);
    assert.deepEqual(next.phases[1], phase);
    assert.notEqual(next.phases[1], phase);
});

test("refuses a phase or an item the snapshot does not have", () => {
    assert.throws(() => withSnapshotPhase(design(), 2, {}), SnapshotTargetError);
    assert.throws(() => withSnapshotPhaseInstructions(design(), -1, { instructions: "" }),
        SnapshotTargetError);
    assert.throws(() => withSnapshotItemDefinition(design(),
        { phaseIndex: 1, itemKey: ITEM_KEYS[0], definition: {} }), SnapshotTargetError);
});

function fakeClient(row = { id: 4, design_snapshot: design() }) {
    const queries = [];
    return {
        queries,
        async query(sql, params) {
            queries.push([sql, params]);
            if (sql === LOCK_ACTIVITY_SNAPSHOT_SQL) {
                return { rows: row ? [row] : [] };
            }
            if (sql === WRITE_ACTIVITY_SNAPSHOT_SQL) {
                return { rows: row ? [{ id: row.id }] : [] };
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        },
    };
}

test("reads the locked snapshot, as an object or as JSON text", async () => {
    assert.deepEqual(await readSnapshotForUpdate(fakeClient(), 10),
        { activityId: 4, design: design() });
    assert.deepEqual(await readSnapshotForUpdate(
        fakeClient({ id: 4, design_snapshot: JSON.stringify(design()) }), 10),
    { activityId: 4, design: design() });
    assert.equal(await readSnapshotForUpdate(fakeClient(null), 10), null);
});

test("writes the snapshot as JSON, and refuses a session without an activity", async () => {
    const client = fakeClient();
    await writeSnapshot(client, 10, design());
    assert.deepEqual(client.queries, [[WRITE_ACTIVITY_SNAPSHOT_SQL, [10, JSON.stringify(design())]]]);
    await assert.rejects(writeSnapshot(fakeClient(null), 10, design()), /no activity/u);
});

test("updateSnapshot reads under lock, changes and writes", async () => {
    const client = fakeClient();
    const { before, after } = await updateSnapshot(client, 10,
        current => withSnapshotPhaseInstructions(current, 1, { instructions: "New" }));

    assert.equal(before.phases[1].instructions, "Answer.");
    assert.equal(after.phases[1].instructions, "New");
    assert.deepEqual(client.queries.map(([sql]) => sql),
        [LOCK_ACTIVITY_SNAPSHOT_SQL, WRITE_ACTIVITY_SNAPSHOT_SQL]);
    await assert.rejects(updateSnapshot(fakeClient(null), 10, current => current),
        /no activity/u);
});
