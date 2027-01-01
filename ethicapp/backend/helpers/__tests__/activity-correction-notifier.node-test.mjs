// `onItemsCorrected` (epic #1414, #1418): the payload of wave 2 contract 4,
// to the students and the teacher, and a failed emit logged without
// throwing.
import assert from "node:assert/strict";
import test from "node:test";

import { createActivityCorrectionNotifier } from "../activity-correction-notifier.js";

function audience(sent, name) {
    return () => ({
        itemsCorrected: (sessionId, payload) => sent.push([name, sessionId, payload]),
    });
}

test("sends the contract's payload to both namespaces", () => {
    const sent = [];
    const notifier = createActivityCorrectionNotifier({
        students: audience(sent, "students"),
        teachers: audience(sent, "teachers"),
        logger:   { error: () => assert.fail("nothing to log") },
    });

    notifier.itemsCorrected("57", {
        phaseId:               301,
        phaseNumber:           2,
        items:                 [{ itemInstanceId: 9, revision: 3, extra: "left out" }],
        instructionsCorrected: false,
        ignored:               true,
    });

    const payload = {
        sessionId:             57,
        phaseId:               301,
        phaseNumber:           2,
        items:                 [{ itemInstanceId: 9, revision: 3 }],
        instructionsCorrected: false,
    };
    assert.deepEqual(sent, [["students", 57, payload], ["teachers", 57, payload]]);
});

test("a phase not started has a null phase id; instructions set the flag", () => {
    const sent = [];
    const notifier = createActivityCorrectionNotifier({
        students: audience(sent, "students"),
        teachers: audience(sent, "teachers"),
    });

    notifier.itemsCorrected(57, {
        phaseId: undefined, phaseNumber: 3, items: [], instructionsCorrected: true,
    });

    assert.deepEqual(sent[0][2], {
        sessionId: 57, phaseId: null, phaseNumber: 3, items: [], instructionsCorrected: true,
    });
});

test("logs a namespace that is not ready, and still sends to the other", () => {
    const sent = [];
    const logged = [];
    const notifier = createActivityCorrectionNotifier({
        students: () => null,
        teachers: audience(sent, "teachers"),
        logger:   { error: (...args) => logged.push(args) },
    });

    notifier.itemsCorrected(57, { phaseId: 1, phaseNumber: 1, items: [], instructionsCorrected: true });

    assert.equal(logged.length, 1);
    assert.equal(sent.length, 1);
});
