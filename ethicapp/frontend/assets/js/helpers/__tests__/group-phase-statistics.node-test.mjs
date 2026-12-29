import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { addGroupItemStatistics, membersByGroup } from "../group-phase-statistics.js";

// Two semantic differential columns of seven points, as phaseItems() numbers
// them. The statistics module counts only values on the item's scale, so
// each column carries the `range` phaseItems() gives it (#1525).
const ITEMS = [
    { number: 1, itemType: "semantic-differential", available: true, range: 7 },
    { number: 2, itemType: "semantic-differential", available: true, range: 7 },
];

describe("membersByGroup (#919)", () => {
    it("leaves out summary rows and students without a group", () => {
        const rows = [
            { userId: 1, groupNumber: 1 },
            { userId: 2, groupNumber: "1" },
            { userId: 3, groupNumber: 2 },
            { groupStatistics: true, groupNumber: 1 },
            { userId: 4, groupNumber: null },
            { userId: 5 },
            { userId: 6, groupNumber: "" },
        ];

        const groups = membersByGroup(rows);

        assert.deepEqual([...groups.keys()], [1, 2]);
        assert.deepEqual(groups.get(1).map(row => row.userId), [1, 2]);
        assert.deepEqual(groups.get(2).map(row => row.userId), [3]);
    });
});

describe("addGroupItemStatistics (#919, #1378)", () => {
    const groupRows = () => [
        { userId: 1, groupNumber: 1, r1: 2, r2: 4 },
        { userId: 2, groupNumber: 1, r1: 4, r2: null },
        { groupStatistics: true, groupNumber: 1, groupName: "Group 1" },
        { userId: 3, groupNumber: 2, r1: 5, r2: 5 },
        { groupStatistics: true, groupNumber: 2, groupName: "Group 2" },
    ];

    it("fills each group's summary row with its semantic differential figures", () => {
        const rows = addGroupItemStatistics(groupRows(), ITEMS);

        assert.equal(rows.length, 5);
        const { averageR1, cvR1, averageR2, cvR2 } = rows[2];
        assert.deepEqual(
            { averageR1, cvR1, averageR2, cvR2 },
            { averageR1: "3.00", cvR1: "0.33", averageR2: "4.00", cvR2: "0.00" },
        );
        assert.equal(rows[4].averageR1, "5.00");
    });

    it("gives an item whose type has no figures none", () => {
        const items = [ITEMS[0], { number: 2, itemType: "rankable-list", available: false }];
        const rows = addGroupItemStatistics(groupRows(), items);

        assert.equal(rows[2].averageR1, "3.00");
        assert.equal("averageR2" in rows[2], false);
        assert.equal("cvR2" in rows[2], false);
    });

    it("builds no group out of students without a group", () => {
        const rows = [
            ...groupRows(),
            { userId: 4, groupNumber: null, r1: 1, r2: 1 },
            { userId: 5, groupNumber: null, r1: 7, r2: 7 },
        ];

        addGroupItemStatistics(rows, ITEMS);

        assert.equal(rows.length, 7);
        assert.equal(rows.filter(row => row.groupStatistics).length, 2);
        assert.equal(rows[2].averageR1, "3.00");
        assert.equal(rows[5].averageR1, undefined);
    });

    it("adds no row when it runs again on the same data", () => {
        const rows = [...groupRows(), { userId: 4, groupNumber: null, r1: 1, r2: 1 }];

        addGroupItemStatistics(rows, ITEMS);
        addGroupItemStatistics(rows, ITEMS);

        assert.equal(rows.length, 6);
    });

    it("adds a summary row for a group that has none", () => {
        const rows = [{ userId: 1, groupNumber: 3, r1: 6, r2: null }];

        addGroupItemStatistics(rows, ITEMS);

        assert.equal(rows.length, 2);
        const { groupStatistics, groupNumber, averageR1, averageR2 } = rows[1];
        assert.deepEqual(
            { groupStatistics, groupNumber, averageR1, averageR2 },
            { groupStatistics: true, groupNumber: 3, averageR1: "6.00", averageR2: "-" },
        );
    });

    it("computes the figures over the values on the item's scale only (#1525)", () => {
        const rows = [
            { userId: 1, groupNumber: 1, r1: 2, commentR1: "why" },
            { userId: 2, groupNumber: 1, r1: 4, commentR1: null },
            { userId: 3, groupNumber: 1, r1: 9, commentR1: null },
        ];

        addGroupItemStatistics(rows, [ITEMS[0]]);

        const { averageR1, cvR1 } = rows[3];
        assert.deepEqual({ averageR1, cvR1 }, { averageR1: "3.00", cvR1: "0.33" });
    });
});
