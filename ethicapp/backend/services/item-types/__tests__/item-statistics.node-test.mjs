// The response statistics of each item type as shared modules (#1525, epic
// #1502), read by the item type registry and by the teacher dashboards.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    ITEM_STATISTICS,
    itemTypeStatistics,
    semanticDifferentialStatistics,
} from "../../../../common/modules/item-statistics/index.js";
import {
    semanticDifferentialStatistics as registryStatistics,
} from "../semantic-differential-responses.js";

const DEFINITION = Object.freeze({ points: 5, just_required: true });

function response(participantId, value, justification) {
    const body = justification === undefined ? { value } : { value, justification };
    return { participantId, body };
}

describe("item statistics lookup (#1525)", () => {
    it("maps the semantic differential to its module and any other type to null", () => {
        assert.deepEqual(Object.keys(ITEM_STATISTICS), ["semantic-differential"]);
        assert.equal(itemTypeStatistics("semantic-differential"), semanticDifferentialStatistics);
        for (const type of ["rankable-list", "semantic_differential", "", null, undefined, "toString"]) {
            assert.equal(itemTypeStatistics(type), null, String(type));
        }
    });
});

describe("semantic differential statistics (#1525)", () => {
    it("gives an empty distribution, no figures and no groups without input", () => {
        assert.deepEqual(semanticDifferentialStatistics(DEFINITION, []), {
            count:                  0,
            completeCount:          0,
            distribution:           [1, 2, 3, 4, 5].map(value => ({ value, count: 0, participantIds: [] })),
            mean:                   null,
            standardDeviation:      null,
            coefficientOfVariation: null,
            groups:                 [],
        });
        assert.equal(semanticDifferentialStatistics(DEFINITION, undefined).count, 0);
    });

    it("keeps the participants behind each point, in response order", () => {
        const result = semanticDifferentialStatistics(DEFINITION, [
            response(11, 4, "a"),
            response(12, 2, "b"),
            response(13, 4),
            response(14, 5, "c"),
        ]);

        assert.deepEqual(result.distribution, [
            { value: 1, count: 0, participantIds: [] },
            { value: 2, count: 1, participantIds: [12] },
            { value: 3, count: 0, participantIds: [] },
            { value: 4, count: 2, participantIds: [11, 13] },
            { value: 5, count: 1, participantIds: [14] },
        ]);
        assert.equal(result.count, 4);
        assert.equal(result.mean, 3.75);
        const deviation = Math.sqrt(
            ((4 - 3.75) ** 2 + (2 - 3.75) ** 2 + (4 - 3.75) ** 2 + (5 - 3.75) ** 2) / 4,
        );
        assert.equal(result.standardDeviation, deviation);
        assert.equal(result.coefficientOfVariation, deviation / 3.75);
    });

    it("leaves values off the scale out of every figure", () => {
        const result = semanticDifferentialStatistics(DEFINITION, [
            response(1, 3, "ok"),
            response(2, 6, "above"),
            response(3, 0, "below"),
            response(4, 2.5, "fraction"),
            response(5, "3", "text"),
            { participantId: 6, body: null },
            null,
        ], [{ groupId: "g", participantIds: [1, 2, 3, 4, 5, 6] }]);

        assert.equal(result.count, 1);
        assert.equal(result.completeCount, 1);
        assert.deepEqual(result.distribution.map(point => point.participantIds), [[], [], [1], [], []]);
        assert.deepEqual([result.mean, result.standardDeviation], [3, 0]);
        assert.deepEqual(result.groups[0].values, [{ participantId: 1, value: 3 }]);
    });

    it("counts as complete only responses with a justification when one is required", () => {
        const responses = [response(1, 1, "why"), response(2, 2), response(3, 3, "  ")];

        assert.equal(semanticDifferentialStatistics(DEFINITION, responses).completeCount, 1);
        assert.equal(semanticDifferentialStatistics({ points: 5, just_required: false }, responses)
            .completeCount, 3);
        assert.equal(semanticDifferentialStatistics(DEFINITION, responses).count, 3);
    });

    it("gives each group its members' values, mean and coefficient of variation", () => {
        const result = semanticDifferentialStatistics(DEFINITION, [
            response(1, 2, "a"),
            response(2, 4, "b"),
            response(3, 5, "c"),
            response(9, 1, "groupless"),
        ], [
            { groupId: 10, participantIds: [2, 1] },
            { groupId: 20, participantIds: [3, 4] },
            { groupId: 30, participantIds: [5] },
            { groupId: 40, participantIds: [] },
        ]);

        assert.deepEqual(result.groups.map(group => group.groupId), [10, 20, 30, 40]);
        const [first, second, unanswered, empty] = result.groups;
        assert.deepEqual(first.participantIds, [2, 1]);
        assert.deepEqual(first.values, [{ participantId: 2, value: 4 }, { participantId: 1, value: 2 }]);
        assert.equal(first.count, 2);
        assert.equal(first.mean, 3);
        assert.equal(first.standardDeviation, 1);
        assert.equal(first.coefficientOfVariation, 1 / 3);
        assert.deepEqual(second.participantIds, [3, 4]);
        assert.deepEqual(second.values, [{ participantId: 3, value: 5 }]);
        assert.deepEqual([second.mean, second.standardDeviation, second.coefficientOfVariation],
            [5, 0, 0]);
        for (const group of [unanswered, empty]) {
            assert.deepEqual(group.values, []);
            assert.deepEqual(
                [group.count, group.mean, group.standardDeviation, group.coefficientOfVariation],
                [0, null, null, null],
            );
        }
        assert.equal(result.count, 4, "the aggregate counts participants without a group");
    });

    it("does not change its input", () => {
        const responses = [response(1, 2, "a")];
        const groups = [{ groupId: 1, participantIds: [1] }];
        const snapshot = structuredClone({ responses, groups });

        const result = semanticDifferentialStatistics(DEFINITION, responses, groups);
        result.groups[0].participantIds.push(99);

        assert.deepEqual({ responses, groups }, snapshot);
    });
});

describe("the registry's semantic differential statistics (#1366, #1525)", () => {
    it("is the module's aggregate without participants or groups", () => {
        const bodies = [{ value: 2, justification: "a" }, { value: 4 }, { value: 7 }];
        const shared = semanticDifferentialStatistics(
            DEFINITION,
            bodies.map((body, index) => ({ participantId: index, body })),
        );

        assert.deepEqual(registryStatistics(DEFINITION, bodies), {
            count:                  shared.count,
            completeCount:          shared.completeCount,
            distribution:           shared.distribution.map(({ value, count }) => ({ value, count })),
            mean:                   shared.mean,
            standardDeviation:      shared.standardDeviation,
            coefficientOfVariation: shared.coefficientOfVariation,
        });
    });
});
