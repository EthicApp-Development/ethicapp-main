// The shapes of a student's state on the generic model (#1372): tasks from
// item instances and responses from their latest iteration, with the generic
// fields only (#1380 removed the v1 names); the previous responses of a
// group; the phases a design phase shows by number; and the teacher's
// `onResponseSubmitted` payload of a stored response.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import * as studentItemState from "../student-item-state.js";
import {
    byPhaseNumber,
    peerStudentResponse,
    previousGroupPhases,
    previousResponsePhaseNumbers,
    studentResponse,
    studentTask,
} from "../student-item-state.js";
import { responseSubmittedNotification } from "../teacher-activity-responses.js";

const KEY = "0b6f0e1c-36a4-4f43-9a35-0d7e5b0b7a11";
const DEFINITION = Object.freeze({
    q_text:                                "**Fair?**",
    q_text_content_type:                   "text/markdown",
    l_pole:                                "No",
    r_pole:                                "Yes",
    points:                                5,
    just_required:                         true,
    justification_minimum_length_required: false,
    min_just_length:                       10,
});

function itemRow(overrides = {}) {
    return {
        id:                21,
        phase_id:          70,
        phase_number:      1,
        item_key:          KEY,
        position:          0,
        item_type:         "semantic-differential",
        definition_schema: "semantic-differential/v1",
        definition:        DEFINITION,
        revision:          1,
        ...overrides,
    };
}

function responseRow(overrides = {}) {
    return {
        phase_number:     1,
        phase_id:         70,
        position:         0,
        item_type:        "semantic-differential",
        id:               300,
        item_instance_id: 21,
        response_schema:  "semantic-differential-response/v1",
        body:             { value: 4, justification: "Because" },
        item_revision:    1,
        iteration:        3,
        submitted_at:     "2026-12-21T10:00:00.000Z",
        ...overrides,
    };
}

describe("studentTask", () => {
    it("carries the generic fields only, its order from the position", () => {
        assert.deepEqual(studentTask(itemRow()), {
            itemInstanceId:   21,
            itemKey:          KEY,
            itemType:         "semantic-differential",
            definitionSchema: "semantic-differential/v1",
            definition:       DEFINITION,
            revision:         1,
            order:            1,
        });
        const parsed = studentTask(itemRow({ definition: JSON.stringify(DEFINITION), position: 2 }));
        assert.deepEqual(parsed.definition, DEFINITION);
        assert.equal(parsed.order, 3);
    });

    it("gives every item type the same fields", () => {
        const task = studentTask(itemRow({ item_type: "rankable-list", definition: { elements: [] } }));
        assert.deepEqual(Object.keys(task), Object.keys(studentTask(itemRow())));
        assert.equal(task.itemType, "rankable-list");
    });
});

describe("studentResponse and peerStudentResponse", () => {
    it("map the latest iteration with the generic fields only", () => {
        assert.deepEqual(studentResponse(responseRow()), {
            itemInstanceId: 21,
            responseId:     300,
            iteration:      3,
            itemRevision:   1,
            responseSchema: "semantic-differential-response/v1",
            body:           { value: 4, justification: "Because" },
            submittedAt:    "2026-12-21T10:00:00.000Z",
        });

        const peer = { id: 12, name: null, anonMask: "B" };
        assert.deepEqual(peerStudentResponse(responseRow(), peer), {
            itemInstanceId: 21,
            iteration:      3,
            body:           { value: 4, justification: "Because" },
            submittedAt:    "2026-12-21T10:00:00.000Z",
            peer,
        });
    });

    it("has no blank response any more (#1380)", () => {
        assert.equal(Object.hasOwn(studentItemState, "blankStudentResponse"), false);
    });
});

describe("byPhaseNumber", () => {
    it("groups by phase in phase and item order", () => {
        const grouped = byPhaseNumber([
            responseRow({ phase_number: 2, item_instance_id: 31, position: 0 }),
            responseRow({ item_instance_id: 22, position: 1 }),
            responseRow({ item_instance_id: 21, position: 0 }),
        ], studentResponse);
        assert.deepEqual(Object.keys(grouped), ["1", "2"]);
        assert.deepEqual(grouped[1].map(({ itemInstanceId }) => itemInstanceId), [21, 22]);
    });
});

describe("previousGroupPhases", () => {
    it("lists each phase's tasks with the latest response of each group member", () => {
        const participants = {
            9:  { name: "Ana Soto", anonMask: "A", isSelf: false },
            12: { name: "Beto Rojas", anonMask: "B", isSelf: false },
        };
        const phases = previousGroupPhases(
            [{ phase_id: 70, phase_number: 1 }, { phase_id: 71, phase_number: 2 }],
            [itemRow({ id: 22, position: 1 }), itemRow()],
            [
                { phase_number:     1, user_id:          12, item_instance_id: 21, body:             { value: 2 },
                    iteration:        2, submitted_at:     "t2" },
                { phase_number:     1, user_id:          9, item_instance_id: 21,
                    body:             { value: 5, justification: "Yes" }, iteration:        1, submitted_at:     "t1" },
                // Not a member: left out.
                { phase_number:     1, user_id:          99, item_instance_id: 21, body:             { value: 1 },
                    iteration:        1, submitted_at:     "t3" },
            ],
            participants,
        );

        assert.deepEqual(phases.map(({ phaseNumber, tasks }) =>
            [phaseNumber, tasks.map(({ itemInstanceId, order }) => [itemInstanceId, order])]),
        [[1, [[21, 1], [22, 2]]], [2, []]]);
        const [first] = phases[0].tasks;
        assert.deepEqual(first.definition, DEFINITION);
        assert.deepEqual(first.responses, [
            { userId:      9, authorName:  "Ana Soto", anonMask:    "A", isSelf:      false, iteration:   1,
                body:        { value: 5, justification: "Yes" }, submittedAt: "t1" },
            { userId:      12, authorName:  "Beto Rojas", anonMask:    "B", isSelf:      false, iteration:   2,
                body:        { value: 2 }, submittedAt: "t2" },
        ]);
    });
});

describe("previousResponsePhaseNumbers", () => {
    it("maps a v2 phase's keys to numbers, and leaves out anything else", () => {
        const keys = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
        const design = { phases: [{ key: keys[0] }, { key: keys[1] }, {}] };

        assert.deepEqual(previousResponsePhaseNumbers(design,
            { prevPhasesResponse: [keys[1], keys[0], "cccccccc-cccc-4ccc-8ccc-cccccccccccc"] }),
        [2, 1]);
        // A v1 phase's numbers are no longer read (#1380).
        assert.deepEqual(previousResponsePhaseNumbers(design, { prevPhasesResponse: [1, "2", 0, 1] }),
            []);
        assert.deepEqual(previousResponsePhaseNumbers(design, {}), []);
        assert.deepEqual(previousResponsePhaseNumbers(null, null), []);
    });
});

describe("responseSubmittedNotification", () => {
    it("is the stored response in the shape of the teacher's APIs, with its phase, and no v1 field", () => {
        const notification = responseSubmittedNotification({
            phaseId:      "70",
            itemInstance: { id: 21, itemKey: "item-key", itemType: "semantic-differential" },
            response:     {
                id:             300,
                itemInstanceId: 21,
                userId:         9,
                groupId:        77,
                body:           { value: 4 },
                iteration:      3,
                submittedAt:    "2026-12-21T12:00:00.000Z",
            },
        });

        assert.deepEqual(notification, {
            itemInstanceId: 21,
            itemKey:        "item-key",
            userId:         9,
            groupId:        77,
            body:           { value: 4 },
            iteration:      3,
            submittedAt:    "2026-12-21T12:00:00.000Z",
            phaseId:        70,
        });
    });
});
