// The shapes of a student's state on the generic model (#1372): tasks from
// item instances, responses from their latest iteration, both with the v1
// field names the student app reads until #1377; the previous responses of a
// group; the phases a design phase shows by number; and the v1 socket and
// hook payloads mapped from a stored response (legacy-response-signals.js).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    blankStudentResponse,
    byPhaseNumber,
    peerStudentResponse,
    previousGroupPhases,
    previousResponsePhaseNumbers,
    studentResponse,
    studentTask,
} from "../student-item-state.js";
import { legacyResponseSignals } from "../legacy-response-signals.js";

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
    it("carries the generic fields and the v1 names, the minimum words by its flag", () => {
        assert.deepEqual(studentTask(itemRow()), {
            id:                    21,
            itemInstanceId:        21,
            itemKey:               KEY,
            itemType:              "semantic-differential",
            definitionSchema:      "semantic-differential/v1",
            definition:            DEFINITION,
            revision:              1,
            order:                 1,
            title:                 "**Fair?**",
            titleContentType:      "text/markdown",
            leftPole:              "No",
            rightPole:             "Yes",
            requiresJustification: true,
            numValues:             5,
            // min_just_length counts only with its flag (#1366).
            minWordCount:          0,
        });
        const flagged = studentTask(itemRow({
            definition: JSON.stringify({ ...DEFINITION, justification_minimum_length_required: true }),
            position:   2,
        }));
        assert.equal(flagged.minWordCount, 10);
        assert.equal(flagged.order, 3);
    });

    it("gives a type without v1 names only the generic fields", () => {
        const task = studentTask(itemRow({ item_type: "rankable-list", definition: { elements: [] } }));
        assert.equal(task.title, undefined);
        assert.equal(task.itemType, "rankable-list");
    });
});

describe("studentResponse and peerStudentResponse", () => {
    it("map the latest iteration with the v1 names", () => {
        assert.deepEqual(studentResponse(responseRow()), {
            taskId:         21,
            itemInstanceId: 21,
            responseId:     300,
            iteration:      3,
            itemRevision:   1,
            responseSchema: "semantic-differential-response/v1",
            body:           { value: 4, justification: "Because" },
            submittedAt:    "2026-12-21T10:00:00.000Z",
            timestamp:      "2026-12-21T10:00:00.000Z",
            selection:      4,
            justification:  "Because",
        });
        assert.equal(studentResponse(responseRow({ body: { value: 2 } })).justification, null);

        const peer = { id: 12, name: null, anonMask: "B" };
        const peerResponse = peerStudentResponse(responseRow(), peer);
        assert.equal(peerResponse.selection, 4);
        assert.equal(peerResponse.peer, peer);
        assert.equal(peerResponse.iteration, 3);
    });

    it("blankStudentResponse keeps the v1 blank of current_phase_state", () => {
        const blank = blankStudentResponse(studentTask(itemRow()), 5);
        assert.deepEqual(blank, {
            taskId: 21, itemInstanceId: 21, iteration: 0, comment: "", sel: 0, did: 0, stime: 5,
        });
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
        assert.deepEqual(grouped[1].map(({ taskId }) => taskId), [21, 22]);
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
                { phase_number: 1, user_id: 12, item_instance_id: 21, body: { value: 2 },
                    iteration: 2, submitted_at: "t2" },
                { phase_number: 1, user_id: 9, item_instance_id: 21,
                    body: { value: 5, justification: "Yes" }, iteration: 1, submitted_at: "t1" },
                // Not a member: left out.
                { phase_number: 1, user_id: 99, item_instance_id: 21, body: { value: 1 },
                    iteration: 1, submitted_at: "t3" },
            ],
            participants,
        );

        assert.deepEqual(phases.map(({ phaseNumber, tasks }) =>
            [phaseNumber, tasks.map(({ taskId, order }) => [taskId, order])]),
        [[1, [[21, 1], [22, 2]]], [2, []]]);
        const [first] = phases[0].tasks;
        assert.equal(first.title, "**Fair?**");
        assert.deepEqual(first.responses.map(response => ({
            userId:        response.userId,
            selection:     response.selection,
            justification: response.justification,
            iteration:     response.iteration,
            authorName:    response.authorName,
        })), [
            { userId: 9, selection: 5, justification: "Yes", iteration: 1, authorName: "Ana Soto" },
            { userId: 12, selection: 2, justification: "", iteration: 2, authorName: "Beto Rojas" },
        ]);
    });
});

describe("previousResponsePhaseNumbers", () => {
    it("maps a v2 phase's keys to numbers and keeps a v1 phase's numbers", () => {
        const keys = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
        const design = { phases: [{ key: keys[0] }, { key: keys[1] }, {}] };

        assert.deepEqual(previousResponsePhaseNumbers(design,
            { prevPhasesResponse: [keys[1], keys[0], "cccccccc-cccc-4ccc-8ccc-cccccccccccc"] }),
        [2, 1]);
        assert.deepEqual(previousResponsePhaseNumbers(design, { prevPhasesResponse: [1, "2", 0, 1] }),
            [1, 2]);
        assert.deepEqual(previousResponsePhaseNumbers(design, {}), []);
        assert.deepEqual(previousResponsePhaseNumbers(null, null), []);
    });
});

describe("legacyResponseSignals", () => {
    it("maps a stored response to the teacher's socket payload and the v1 hook context", () => {
        const { notification, hookContext } = legacyResponseSignals({
            sessionId:    10,
            phaseId:      70,
            userId:       9,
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

        // The response in the shape of the teacher's APIs, with its phase
        // (#1374), and the v1 fields the dashboard reads until #1378.
        const v1Payload = { type: "semantic_differential", uid: 9, did: 21, sel: 4, comment: null };
        assert.deepEqual(notification, {
            itemInstanceId: 21,
            itemKey:        "item-key",
            userId:         9,
            groupId:        77,
            body:           { value: 4 },
            iteration:      3,
            submittedAt:    "2026-12-21T12:00:00.000Z",
            phaseId:        70,
            ...v1Payload,
        });
        assert.deepEqual(hookContext, {
            sessionId:       10,
            phaseId:         70,
            userId:          9,
            questionId:      21,
            designType:      "semantic_differential",
            requestPayload:  { phaseId: 70, questionId: 21, value: 4, justification: "" },
            responsePayload: v1Payload,
            source:          { kind: "response", id: 300 },
        });
    });
});
