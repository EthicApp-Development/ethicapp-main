// The shapes of the teacher's activity APIs on the generic model (#1374,
// epic #1364): the phases' items (teacher-activity-items.js), the responses,
// group responses and socket notification (teacher-activity-responses.js),
// and the phase statistics, with one body per participant
// (phase-statistics.js). #1380 removed the v1 fields of each. Pure
// functions: nothing here needs a database.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ItemTypeRuntimeError, RUNTIME_ERROR_CODES } from "../../services/item-types/index.js";
import * as teacherActivityItems from "../teacher-activity-items.js";
import {
    chatRoomsByPhaseId,
    genericPhaseView,
    itemsByPhaseId,
    SESSION_CHAT_ROOMS_SQL,
} from "../teacher-activity-items.js";
import {
    GROUP_TEACHER_RESPONSES_SQL,
    SESSION_TEACHER_RESPONSES_SQL,
    responseSubmittedNotification,
    teacherGroupResponses,
    teacherResponsesByPhase,
} from "../teacher-activity-responses.js";
import {
    latestBodiesByItem,
    PHASE_LATEST_RESPONSE_BODIES_SQL,
    phaseStatistics,
} from "../phase-statistics.js";

const P1_KEY = "11111111-1111-4111-8111-111111111111";
const P2_KEY = "22222222-2222-4222-8222-222222222222";
const DEFINITION = Object.freeze({
    q_text:                                "Is it fair?",
    q_text_content_type:                   "text/markdown",
    l_pole:                                "No",
    r_pole:                                "Yes",
    points:                                5,
    just_required:                         true,
    justification_minimum_length_required: false,
    min_just_length:                       0,
});

function itemRow(id, phaseId, position, overrides = {}) {
    return {
        id,
        phase_id:          phaseId,
        phase_number:      phaseId === 70 ? 1 : 2,
        item_key:          `key-${id}`,
        position,
        item_type:         "semantic-differential",
        definition_schema: "semantic-differential/v1",
        definition:        DEFINITION,
        revision:          1,
        ...overrides,
    };
}

describe("phase items (teacher-activity-items.js)", () => {
    const design = { phases: [{ key: P1_KEY }, { key: P2_KEY }] };
    const model = {
        items: itemsByPhaseId([
            itemRow(21, 70, 0),
            itemRow(22, 70, 1, { definition: JSON.stringify(DEFINITION) }),
            itemRow(23, 80, 0),
        ]),
        chatRooms: chatRoomsByPhaseId([
            { id: 302, phase_id: 80, group_id: 78, closed_at: null },
            { id: 301, phase_id: 80, group_id: 77, closed_at: "2026-12-21T12:00:00.000Z" },
        ]),
    };

    it("maps a phase by its number to the snapshot's phase and lists its items in order", () => {
        const view = genericPhaseView({ id: 70, number: 1 }, design, model);

        assert.equal(view.phaseKey, P1_KEY);
        assert.deepEqual(view.chatRooms, [], "an individual phase has no rooms");
        assert.deepEqual(view.items, [
            {
                itemInstanceId:   21,
                itemKey:          "key-21",
                itemType:         "semantic-differential",
                position:         0,
                definitionSchema: "semantic-differential/v1",
                definition:       DEFINITION,
                revision:         1,
            },
            {
                itemInstanceId:   22,
                itemKey:          "key-22",
                itemType:         "semantic-differential",
                position:         1,
                definitionSchema: "semantic-differential/v1",
                definition:       DEFINITION,
                revision:         1,
            },
        ]);
        assert.equal(genericPhaseView({ id: "80", number: "2" }, design, model).phaseKey, P2_KEY);
    });

    it("lists each group's chat room, in group order", () => {
        assert.deepEqual(genericPhaseView({ id: 80, number: 2 }, design, model).chatRooms, [
            { chatRoomId: 301, groupId: 77, closed: true },
            { chatRoomId: 302, groupId: 78, closed: false },
        ]);
        // The room a group reads: the open one, or else the latest closed one.
        assert.match(SESSION_CHAT_ROOMS_SQL, /DISTINCT ON \(r\.phase_id, r\.group_id\)/u);
        assert.match(SESSION_CHAT_ROOMS_SQL, /\(r\.closed_at IS NULL\) DESC, r\.opened_at DESC/u);
    });

    it("gives a null key and no items for a phase the snapshot or the instances lack", () => {
        assert.deepEqual(genericPhaseView({ id: 90, number: 3 }, design, model),
            { phaseKey: null, items: [], chatRooms: [] });
        assert.deepEqual(genericPhaseView({ id: 70, number: 1 }, null, model).phaseKey, null);
    });

    it("has no v1 questions for the descriptor any more (#1380)", () => {
        assert.equal(Object.hasOwn(teacherActivityItems, "legacyDescriptorQuestions"), false);
        assert.deepEqual(Object.keys(genericPhaseView({ id: 70, number: 1 }, design, model)),
            ["phaseKey", "items", "chatRooms"]);
    });
});

describe("responses (teacher-activity-responses.js)", () => {
    it("reads the latest iteration of instances that are not superseded", () => {
        for (const sql of [SESSION_TEACHER_RESPONSES_SQL, GROUP_TEACHER_RESPONSES_SQL]) {
            assert.match(sql, /ii\.superseded_at IS NULL/u);
            assert.match(sql, /iteration DESC/u);
        }
        assert.match(SESSION_TEACHER_RESPONSES_SQL,
            /DISTINCT ON \(r\.item_instance_id, r\.user_id\)/u);
    });

    it("groups the responses by phase, with the generic fields only", () => {
        const phases = teacherResponsesByPhase([
            {
                item_instance_id: 23, item_key:         "key-23", user_id:          9, group_id:         77,
                body:             { value: 2 }, iteration:        1, submitted_at:     "2026-12-21T12:05:00.000Z",
                position:         0, phase_id:         80, phase_number:     2,
            },
            {
                item_instance_id: 21, item_key:         "key-21", user_id:          9, group_id:         null,
                body:             "{\"value\":4,\"justification\":\"Because\"}", iteration:        3,
                submitted_at:     "2026-12-21T12:00:00.000Z", position:         1, phase_id:         70,
                phase_number:     1,
            },
        ]);

        assert.deepEqual(phases, [
            {
                phaseId:     70, phaseNumber: 1, responses:   [{
                    itemInstanceId: 21, itemKey:        "key-21", userId:         9, groupId:        null,
                    body:           { value: 4, justification: "Because" }, iteration:      3,
                    submittedAt:    "2026-12-21T12:00:00.000Z",
                }],
            },
            {
                phaseId:     80, phaseNumber: 2, responses:   [{
                    itemInstanceId: 23, itemKey:        "key-23", userId:         9, groupId:        77,
                    body:           { value: 2 }, iteration:      1, submittedAt:    "2026-12-21T12:05:00.000Z",
                }],
            },
        ]);
        assert.deepEqual(teacherResponsesByPhase([]), []);
    });

    it("lists a group's members per item, with nulls for a member who has not answered", () => {
        const responses = teacherGroupResponses([
            {
                item_instance_id: 23, item_key:         "key-23", position:         0, phase_id:         80,
                group_id:         77, user_id:          9, user_name:        "Ana", body:             { value: 2, justification: "x" },
                iteration:        2, submitted_at:     "2026-12-21T12:05:00.000Z",
            },
            {
                item_instance_id: 23, item_key:         "key-23", position:         0, phase_id:         80,
                group_id:         77, user_id:          12, user_name:        "Beto", body:             null, iteration:        null,
                submitted_at:     null,
            },
        ]);

        assert.deepEqual(responses, [
            {
                itemInstanceId: 23, itemKey:        "key-23", userId:         9, groupId:        77,
                body:           { value: 2, justification: "x" }, iteration:      2,
                submittedAt:    "2026-12-21T12:05:00.000Z", userName:       "Ana",
            },
            {
                itemInstanceId: 23, itemKey:        "key-23", userId:         12, groupId:        77, body:           null,
                iteration:      null, submittedAt:    null, userName:       "Beto",
            },
        ]);
    });

    it("gives the socket notification the response's shape and its phase", () => {
        assert.deepEqual(responseSubmittedNotification({
            phaseId:      "70",
            itemInstance: { id: 21, itemKey: "key-21" },
            response:     {
                id:             300, itemInstanceId: 21, userId:         9, groupId:        null, body:           { value: 1 },
                iteration:      4, itemRevision:   1, responseSchema: "semantic-differential-response/v1",
                submittedAt:    "2026-12-21T12:00:00.000Z",
            },
        }), {
            itemInstanceId: 21, itemKey:        "key-21", userId:         9, groupId:        null, body:           { value: 1 },
            iteration:      4, submittedAt:    "2026-12-21T12:00:00.000Z", phaseId:        70,
        });
    });
});

describe("phase statistics (phase-statistics.js)", () => {
    it("reads one row per item instance and participant, the latest iteration", () => {
        assert.match(PHASE_LATEST_RESPONSE_BODIES_SQL,
            /DISTINCT ON \(r\.item_instance_id, r\.user_id\)/u);
        assert.match(PHASE_LATEST_RESPONSE_BODIES_SQL,
            /ORDER BY r\.item_instance_id, r\.user_id, r\.iteration DESC/u);
        assert.match(PHASE_LATEST_RESPONSE_BODIES_SQL, /ii\.superseded_at IS NULL/u);
    });

    it("keeps one body per participant, the highest iteration, whatever the row order", () => {
        const bodies = latestBodiesByItem([
            { item_instance_id: 21, user_id: 9, iteration: 1, body: { value: 1 } },
            { item_instance_id: 21, user_id: 9, iteration: 3, body: { value: 3 } },
            { item_instance_id: 21, user_id: 9, iteration: 2, body: { value: 2 } },
            { item_instance_id: 21, user_id: 12, iteration: 1, body: "{\"value\":5}" },
            { item_instance_id: 22, user_id: 9, iteration: 1, body: { value: 4 } },
        ]);

        assert.deepEqual(bodies.get(21), [{ value: 3 }, { value: 5 }]);
        assert.deepEqual(bodies.get(22), [{ value: 4 }]);
    });

    it("passes each item's bodies to the registry, once per participant", () => {
        const calls = [];
        const stats = phaseStatistics({
            phaseId:           "70",
            expectedResponses: 3,
            itemRows:          [itemRow(21, 70, 0), itemRow(22, 70, 1)],
            responseRows:      [
                { item_instance_id: 21, user_id: 9, iteration: 1, body: { value: 1 } },
                { item_instance_id: 21, user_id: 9, iteration: 2, body: { value: 2 } },
            ],
            responseStatistics: (request) => {
                calls.push(request);
                return { count: request.responses.length, completeCount: 0 };
            },
        });

        assert.deepEqual(calls, [
            { itemType: "semantic-differential", definition: DEFINITION, responses: [{ value: 2 }] },
            { itemType: "semantic-differential", definition: DEFINITION, responses: [] },
        ]);
        assert.equal(stats.phaseId, 70);
        assert.equal(stats.expectedResponsesPerQuestion, 3);
        assert.deepEqual(stats.items.map(({ itemInstanceId, itemKey, position }) =>
            ({ itemInstanceId, itemKey, position })), [
            { itemInstanceId: 21, itemKey: "key-21", position: 0 },
            { itemInstanceId: 22, itemKey: "key-22", position: 1 },
        ]);
    });

    it("computes the registry's statistics, with no v1 responseStats", () => {
        const stats = phaseStatistics({
            phaseId:           70,
            expectedResponses: 2,
            itemRows:          [itemRow(21, 70, 0)],
            responseRows:      [
                { item_instance_id: 21, user_id: 9, iteration: 1, body: { value: 1 } },
                { item_instance_id: 21, user_id:          9, iteration:        2,
                    body:             { value: 4, justification: "Because" } },
                { item_instance_id: 21, user_id: 12, iteration: 1, body: { value: 2 } },
            ],
        });

        const [item] = stats.items;
        assert.equal(item.statistics.count, 2, "one response per participant");
        assert.equal(item.statistics.completeCount, 1, "the justification is required");
        assert.equal(item.statistics.mean, 3);
        assert.equal(Object.hasOwn(stats, "responseStats"), false);
    });

    it("answers a phase without item instances with no items", () => {
        assert.deepEqual(phaseStatistics({
            phaseId: 70, expectedResponses: 0, itemRows: [], responseRows: [],
        }), { phaseId: 70, expectedResponsesPerQuestion: 0, items: [] });
    });

    it("gives null statistics for an item type that has none, unknown or not available", () => {
        const stats = phaseStatistics({
            phaseId:           70,
            expectedResponses: 2,
            itemRows:          [
                itemRow(21, 70, 0),
                { ...itemRow(22, 70, 1), item_type:         "rankable-list",
                    definition_schema: "rankable-list/v1", definition:        { elements: [] } },
                { ...itemRow(23, 70, 2), item_type:         "unknown-type",
                    definition_schema: "unknown-type/v1", definition:        {} },
            ],
            responseRows: [{ item_instance_id: 21, user_id: 9, iteration: 1, body: { value: 1 } }],
        });

        assert.deepEqual(stats.items.map(({ itemInstanceId, statistics }) =>
            [itemInstanceId, statistics === null]), [[21, false], [22, true], [23, true]]);
        assert.equal(stats.items[0].statistics.count, 1);
    });

    it("still fails for an invalid definition or any other error", () => {
        assert.throws(() => phaseStatistics({
            phaseId:           70,
            expectedResponses: 1,
            itemRows:          [{ ...itemRow(21, 70, 0), definition: { points: "many" } }],
            responseRows:      [],
        }), error => error instanceof ItemTypeRuntimeError
            && error.code === RUNTIME_ERROR_CODES.INVALID_DEFINITION);

        const failure = new Error("boom");
        assert.throws(() => phaseStatistics({
            phaseId:            70,
            expectedResponses:  1,
            itemRows:           [itemRow(21, 70, 0)],
            responseRows:       [],
            responseStatistics: () => {
                throw failure;
            },
        }), error => error === failure);
    });
});
