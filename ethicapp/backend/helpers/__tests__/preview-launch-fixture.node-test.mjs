// The server's side of the design editor's participant preview (#1560, epic
// #1505). The preview builds the phases participants get from the draft
// design (ethicapp/teacher-app/src/designs/editor/preview/participantPhases.js),
// so it must give what a launch gives. This test computes, with the server's
// own functions, the phases of the fixture's design as
// GET /activities/:id/full_state lists them once each phase has started, and
// checks them against the fixture's `phases`, which the teacher app's test
// (preview/__tests__/participantPhases.test.js) checks the preview against.
//
// A phase starts with its `stages` row (phaseColumns) and its item instances
// (materializePhaseItems, inserted as rows); full_state then reads the row
// into a phase (getStudentActivityPhases, whose mapping is repeated below
// because it is inline in a database read) and each instance row into a task
// (studentTask). Instance ids are those of a fresh database: 1, 2, 3... in
// the order the phases start.
//
// After a change on either side, regenerate the fixture with
//   UPDATE_PREVIEW_LAUNCH_FIXTURE=1 npm test -- helpers/__tests__/preview-launch-fixture.node-test.mjs
// and review its diff: the preview's test then says whether it still agrees.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";

import { phaseInstructions } from "../../../common/modules/text-content-types.js";
import { materializePhaseItems } from "../phase-items-helper.js";
import { phaseColumns } from "../phase-start-helper.js";
import { previousResponsePhaseNumbers, studentTask } from "../student-item-state.js";

// The image's backend-test stage copies the fixture to the same path
// relative to this file (ethicapp/Dockerfile).
const FIXTURE_URL = new URL(
    "../../../teacher-app/src/designs/editor/preview/__tests__/fixtures/launch-phases.json",
    import.meta.url,
);

/** The phases of `design` as full_state lists them once each has started. */
function launchedPhases(design) {
    let nextInstanceId = 1;
    return design.phases.map((phaseDesign, phaseIndex) => {
        const stage = phaseColumns(design.phases, phaseIndex);
        const instanceRows = materializePhaseItems(phaseDesign).map(instance => ({
            id:                nextInstanceId++,
            item_key:          instance.itemKey,
            position:          instance.position,
            item_type:         instance.itemType,
            definition_schema: instance.definitionSchema,
            // Stored as jsonb and read back.
            definition:        JSON.stringify(instance.definition),
            revision:          1,
        }));
        return {
            number:   phaseIndex + 1,
            // `stages.question` is left null for a v2 phase (INSERT_PHASE_SQL).
            ...phaseInstructions(phaseDesign, null),
            features: {
                mode:              stage.type,
                chat:              stage.chat,
                anonymity:         stage.anon,
                previousResponses: previousResponsePhaseNumbers(design, phaseDesign),
            },
            tasks:         instanceRows.map(studentTask),
            responses:     [],
            peerResponses: [],
        };
    });
}

describe("the participant preview's launch fixture", () => {
    const fixture = JSON.parse(readFileSync(FIXTURE_URL, "utf8"));

    it("holds the phases the server gives participants for its design", () => {
        const phases = launchedPhases(fixture.design);

        if (process.env.UPDATE_PREVIEW_LAUNCH_FIXTURE === "1") {
            writeFileSync(FIXTURE_URL, `${JSON.stringify({ ...fixture, phases }, null, 2)}\n`);
            return;
        }

        assert.deepEqual(fixture.phases, phases);
    });

    it("covers what the preview shows: instructions by content type, team phases, previous responses", () => {
        const phases = launchedPhases(fixture.design);

        assert.deepEqual(phases.map(phase => phase.instructionsContentType),
            ["text/markdown", "text/markdown", "text/plain"]);
        assert.deepEqual(phases.map(phase => phase.features.mode), ["individual", "team", "team"]);
        assert.deepEqual(phases.map(phase => phase.features.previousResponses), [[], [1], [2, 1]]);
        assert.deepEqual(phases.flatMap(phase => phase.tasks.map(task => task.order)), [1, 2, 1, 1]);
    });
});
