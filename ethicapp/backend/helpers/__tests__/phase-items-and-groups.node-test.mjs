// The pure parts of starting a phase: the item instances materialized from
// the design's phase (#1371), the chat rooms of its groups, and how students
// are split into groups and lettered (#906).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    INSERT_ITEM_INSTANCES_SQL,
    SUPERSEDE_ITEM_INSTANCES_SQL,
    insertItemInstances,
    materializePhaseItems,
    supersedeItemInstances,
    tryMaterializePhaseItems,
    unavailableItemTypeProblem,
} from "../phase-items-helper.js";
import {
    CLOSE_OPEN_CHAT_ROOMS_SQL,
    OPEN_CHAT_ROOMS_SQL,
    PHASE_GROUP_IDS_SQL,
    openChatRooms,
    reopenChatRooms,
} from "../phase-chat-rooms.js";
import { memberMask, shuffle, splitIntoGroups } from "../groups-helper.js";
import { ItemTypeRuntimeError } from "../../services/item-types/index.js";
import {
    designKey,
    designPhase,
    rankableListItem,
    semanticDifferentialItem,
} from "./phase-start-design-fixtures.mjs";

function recordingClient(rowsBySql = new Map()) {
    const queries = [];
    return {
        queries,
        async query(sql, params) {
            queries.push({ sql, params });
            return { rows: rowsBySql.get(sql) ?? [] };
        },
    };
}

describe("materializePhaseItems", () => {
    it("materializes each item in the phase's order, with its position from 0", () => {
        const phase = designPhase(designKey(1), {
            items: [
                semanticDifferentialItem(designKey(2), "**Uno**", {
                    q_text_content_type: "text/markdown",
                }),
                semanticDifferentialItem(designKey(3), "Dos", { points: 5 }),
            ],
        });

        const instances = materializePhaseItems(phase);

        assert.deepEqual(instances, phase.items.map((item, position) => ({
            itemKey:          item.key,
            itemType:         "semantic-differential",
            definitionSchema: "semantic-differential/v1",
            definition:       item.definition,
            position,
        })));
        assert.notEqual(instances[0].definition, phase.items[0].definition,
            "the definition is a copy");
    });

    it("is empty for a phase without items", () => {
        assert.deepEqual(materializePhaseItems(designPhase(designKey(1))), []);
        assert.deepEqual(materializePhaseItems({}), []);
    });

    it("throws the registry's refusal of an item whose type is not available", () => {
        const phase = designPhase(designKey(1), { items: [rankableListItem(designKey(2))] });
        assert.throws(() => materializePhaseItems(phase), (error) => {
            assert.ok(error instanceof ItemTypeRuntimeError);
            assert.deepEqual(error.errors, [{ code: "unavailable-type", path: "type" }]);
            return true;
        });
    });
});

describe("unavailableItemTypeProblem", () => {
    it("names the first item whose type is not available", () => {
        const phase = designPhase(designKey(1), {
            items: [
                semanticDifferentialItem(designKey(2), "Uno"),
                rankableListItem(designKey(3)),
                { key: designKey(4), type: "essay" },
            ],
        });
        assert.equal(unavailableItemTypeProblem(phase),
            "Item 2 of the phase has a type that is not available: \"rankable-list\"");
        assert.equal(unavailableItemTypeProblem({ items: [null] }),
            "Item 1 of the phase has a type that is not available: null");
    });

    it("is null when every item's type is available, or there is no item", () => {
        const phase = designPhase(designKey(1), {
            items: [semanticDifferentialItem(designKey(2), "Uno")],
        });
        assert.equal(unavailableItemTypeProblem(phase), null);
        assert.equal(unavailableItemTypeProblem(designPhase(designKey(1))), null);
    });
});

describe("insertItemInstances", () => {
    it("inserts every instance with one statement, a column per array", async () => {
        const client = recordingClient();
        const instances = materializePhaseItems(designPhase(designKey(1), {
            items: [
                semanticDifferentialItem(designKey(2), "Uno"),
                semanticDifferentialItem(designKey(3), "Dos"),
            ],
        }));

        assert.equal(await insertItemInstances(client, { sessionId: 7, phaseId: 8, instances }), 2);

        assert.equal(client.queries.length, 1);
        const [{ sql, params }] = client.queries;
        assert.equal(sql, INSERT_ITEM_INSTANCES_SQL);
        assert.deepEqual(params.slice(0, 6), [
            7,
            8,
            [designKey(2), designKey(3)],
            [0, 1],
            ["semantic-differential", "semantic-differential"],
            ["semantic-differential/v1", "semantic-differential/v1"],
        ]);
        assert.deepEqual(params[6].map(text => JSON.parse(text)),
            instances.map(instance => instance.definition));
    });

    it("runs no statement for a phase without items", async () => {
        const client = recordingClient();
        assert.equal(await insertItemInstances(client, { sessionId: 7, phaseId: 8, instances: [] }),
            0);
        assert.deepEqual(client.queries, []);
    });
});

describe("openChatRooms", () => {
    it("opens one room per group, in the groups' order, with one statement", async () => {
        const client = recordingClient();

        assert.equal(await openChatRooms(client, { sessionId: 7, phaseId: 8, groupIds: [31, 30] }),
            2);

        assert.deepEqual(client.queries, [{ sql: OPEN_CHAT_ROOMS_SQL, params: [7, 8, [31, 30]] }]);
    });

    it("opens no room for a phase without groups", async () => {
        const client = recordingClient();
        assert.equal(await openChatRooms(client, { sessionId: 7, phaseId: 8, groupIds: [] }), 0);
        assert.deepEqual(client.queries, []);
    });
});

describe("tryMaterializePhaseItems (#1417)", () => {
    it("returns the instances materializePhaseItems() makes", () => {
        const phase = designPhase(designKey(1), {
            items: [semanticDifferentialItem(designKey(2), "Uno")],
        });

        assert.deepEqual(tryMaterializePhaseItems(phase),
            { instances: materializePhaseItems(phase) });
    });

    it("returns the registry's refusal as a problem", () => {
        const phase = designPhase(designKey(1), { items: [rankableListItem(designKey(2))] });

        const result = tryMaterializePhaseItems(phase);

        assert.deepEqual(Object.keys(result), ["problem"]);
        assert.match(result.problem, /unavailable-type/u);
    });

    it("throws any other error", () => {
        const registry = {
            materializeItem() {
                throw new RangeError("boom");
            },
        };
        assert.throws(() => tryMaterializePhaseItems(
            designPhase(designKey(1), { items: [{}] }), registry), RangeError);
    });
});

describe("supersedeItemInstances (#1417)", () => {
    it("supersedes the phase's current instances and returns their ids by position", async () => {
        const client = recordingClient(new Map([[SUPERSEDE_ITEM_INSTANCES_SQL, [
            { id: 12, position: 1 },
            { id: 11, position: 0 },
        ]]]));

        assert.deepEqual(await supersedeItemInstances(client, 40), [11, 12]);
        assert.deepEqual(client.queries, [{ sql: SUPERSEDE_ITEM_INSTANCES_SQL, params: [40] }]);
        assert.match(SUPERSEDE_ITEM_INSTANCES_SQL, /superseded_at IS NULL/u,
            "an instance superseded earlier keeps its time");
    });
});

describe("reopenChatRooms (#1417)", () => {
    it("closes the open rooms, then opens one per group of the phase", async () => {
        const client = recordingClient(new Map([
            [CLOSE_OPEN_CHAT_ROOMS_SQL, [{ id: 72, group_id: 9 }, { id: 71, group_id: 8 }]],
            [PHASE_GROUP_IDS_SQL, [{ id: 8 }, { id: 9 }]],
        ]));

        const result = await reopenChatRooms(client, { sessionId: 3, phaseId: 40 });

        assert.deepEqual(result, { closedRoomIds: [71, 72], groupIds: [8, 9] });
        assert.deepEqual(client.queries, [
            { sql: CLOSE_OPEN_CHAT_ROOMS_SQL, params: [40] },
            { sql: PHASE_GROUP_IDS_SQL, params: [40] },
            { sql: OPEN_CHAT_ROOMS_SQL, params: [3, 40, [8, 9]] },
        ]);
    });

    it("opens nothing for a phase without groups", async () => {
        const client = recordingClient();

        assert.deepEqual(await reopenChatRooms(client, { sessionId: 3, phaseId: 40 }),
            { closedRoomIds: [], groupIds: [] });
        assert.deepEqual(client.queries.map(query => query.sql),
            [CLOSE_OPEN_CHAT_ROOMS_SQL, PHASE_GROUP_IDS_SQL]);
    });
});

describe("splitIntoGroups", () => {
    it("forms full groups and spreads the rest over the first ones", () => {
        assert.deepEqual(splitIntoGroups([1, 2, 3, 4, 5, 6, 7, 8], 3),
            [[1, 2, 3, 8], [4, 5, 6, 7]]);
        assert.deepEqual(splitIntoGroups([1, 2, 3, 4, 5, 6], 3), [[1, 2, 3], [4, 5, 6]]);
        assert.deepEqual(splitIntoGroups([1, 2, 3, 4, 5], 2), [[1, 2, 5], [3, 4]]);
    });

    it("puts everyone in one group when there are fewer students than its size", () => {
        assert.deepEqual(splitIntoGroups([1, 2], 3), [[1, 2]]);
    });

    it("forms no group without students", () => {
        assert.deepEqual(splitIntoGroups([], 3), []);
    });
});

describe("shuffle", () => {
    it("returns a permutation drawn from the given random source, leaving the input alone", () => {
        const ids = [1, 2, 3, 4];
        const draws = [0.9, 0.1, 0.5];
        const shuffled = shuffle(ids, () => draws.shift());

        assert.deepEqual(ids, [1, 2, 3, 4]);
        assert.deepEqual([...shuffled].sort(), [1, 2, 3, 4]);
        assert.deepEqual(shuffled, [3, 2, 1, 4]);
    });
});

describe("memberMask", () => {
    it("letters the members of a group from A to Z", () => {
        assert.deepEqual([0, 1, 2, 25].map(memberMask), ["A", "B", "C", "Z"]);
        assert.throws(() => memberMask(26), /Exceeded allowed characters for anon_mask/u);
    });
});
