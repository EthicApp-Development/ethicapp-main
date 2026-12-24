// A text correction of a tutor question (epic #1414, #1418) makes the
// activity's copied claim typology out of date with no further code: the
// tutor finds a question's typology by item key and the hash of its text in
// the activity's design snapshot (tutor-claim-typology.js,
// findQuestionTypology()), and the correction writes the new text into the
// snapshot (activity-snapshot-writer.js). The tutor then runs in its basic
// mode with the reason `typology-out-of-date` (tutor-mode.js). A session
// created before the correction is not reused: the tutor keys its sessions by
// the item's revision (#1431), as ats-feedback.sessions.node-test.mjs checks.
import assert from "node:assert/strict";
import test from "node:test";

import { findQuestionTypology, TYPOLOGY_ABSENT_REASONS } from "../tutor-claim-typology.js";
import { decideTutorMode, findTutorQuestionUnit, TUTOR_MODE_REASONS } from "../tutor-mode.js";
import { withSnapshotItemDefinition } from "../activity-snapshot-writer.js";
import { designV2, itemKey } from "./design-v2-analysis-fixtures.mjs";

const TUTOR_PHASE = Object.freeze({
    externalServices: { enabledServiceIds: ["argumentation-tutor-system"] },
});
const QUESTION_TEXT = "Should Sebastián tell his mother?";

const INVENTORY_DOCUMENT = Object.freeze({
    schemaVersion: "evidence-inventory/v1",
    kind:          "case_evidence_inventory",
    language:      "en_US",
    facts:         [{ id: "EV1", statement: "His mother is ill." }],
    exclusions:    [],
});

// The activity's copy of the claim typology, generated for the question as
// launched.
function typologyCopy(unit) {
    return {
        status:   "ready",
        is_stale: false,
        document: {
            schemaVersion: "claim-typology/v1",
            typologies:    [{
                questionId:       unit.id,
                phaseId:          1,
                focalAction:      "tell his mother",
                questionTextHash: unit.textHash,
                types:            [{
                    id:          "AF1",
                    label:       "Tell her",
                    description: "Argues for telling.",
                    stance:      "in_favor",
                }],
            }],
        },
    };
}

function inputs(typology) {
    return {
        inventory: {
            enabled:  true,
            analysis: { status: "ready", is_stale: false, document: INVENTORY_DOCUMENT },
        },
        typology: { enabled: true, analysis: typology },
        tutor:    { declaresEvaluationMode: true },
    };
}

test("a corrected question text makes the copied typology out of date, and the tutor basic", () => {
    const snapshot = designV2([{ ...TUTOR_PHASE, questions: [QUESTION_TEXT] }]);
    const key = itemKey(1, 1);
    const launched = findTutorQuestionUnit(snapshot, key);
    const copy = typologyCopy(launched);

    assert.equal(findQuestionTypology(copy.document, launched).reason, null);
    assert.equal(decideTutorMode(inputs(copy), launched, { requestedMode: "enhanced" }).mode,
        "enhanced");

    const item = snapshot.phases[0].items[0];
    const corrected = withSnapshotItemDefinition(snapshot, {
        phaseIndex: 0,
        itemKey:    key,
        definition: { ...item.definition, q_text: "Should Sebastián tell his father?" },
    });
    const unit = findTutorQuestionUnit(corrected, key);

    assert.equal(unit.id, key, "the item key is kept");
    assert.notEqual(unit.textHash, launched.textHash);
    assert.equal(findQuestionTypology(copy.document, unit).reason,
        TYPOLOGY_ABSENT_REASONS.OUT_OF_DATE);
    const decided = decideTutorMode(inputs(copy), unit, { requestedMode: "enhanced" });
    assert.equal(decided.mode, "basic");
    assert.equal(decided.reason, TUTOR_MODE_REASONS.TYPOLOGY_OUT_OF_DATE);
    assert.equal(decided.caseContext, null);
});

test("a correction of the poles only keeps the copied typology", () => {
    const snapshot = designV2([{ ...TUTOR_PHASE, questions: [QUESTION_TEXT] }]);
    const key = itemKey(1, 1);
    const copy = typologyCopy(findTutorQuestionUnit(snapshot, key));
    const item = snapshot.phases[0].items[0];

    const corrected = withSnapshotItemDefinition(snapshot, {
        phaseIndex: 0,
        itemKey:    key,
        definition: { ...item.definition, l_pole: "Never", r_pole: "Always" },
    });

    assert.equal(findQuestionTypology(copy.document, findTutorQuestionUnit(corrected, key)).reason,
        null);
});
