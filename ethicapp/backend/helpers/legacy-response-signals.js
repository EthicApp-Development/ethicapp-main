import { JOB_SOURCE_KIND } from "../services/external-service-jobs.service.js";
import { responseSubmittedNotification } from "./teacher-activity-responses.js";

// What a stored response tells the teacher's dashboard and the AI services,
// in the shapes they read before the generic model (#1372, epic #1364).
//
// The dashboard's `onResponseSubmitted` socket payload carries the response
// in the shape of the teacher's APIs (#1374,
// helpers/teacher-activity-responses.js) and keeps the v1 fields next to it
// until #1378 stops reading them. The `student-response-submitted` hook
// context keeps its v1 shape until #1376 switches it
// (to `buildStudentResponseSubmittedContext`, external-services/hook-contexts.js,
// `contextVersion: 2`). This is the only place that maps a `responses` row to
// them, so those changes replace this function.
//
// The mapping: the v1 question id is the item instance id (`questionId`,
// `did`), the value is `sel`, the justification `comment` (null when there is
// none), and the hook job's source is the stored row
// (`{ kind: "response", id }`, #946). The v1 design type is named after the
// item type.

// The v1 design type of each item type that has one.
const LEGACY_DESIGN_TYPE_BY_ITEM_TYPE = Object.freeze({
    "semantic-differential": "semantic_differential",
});

/**
 * @param {Object} args
 * @param {number} args.sessionId
 * @param {number} args.phaseId - The phase the response went to.
 * @param {number} args.userId
 * @param {{ id: number, itemKey: string, itemType: string }} args.itemInstance
 * @param {Object} args.response - storedResponse() (helpers/response-store.js).
 * @returns {{ notification: Object, hookContext: Object }} `notification` is
 *          the teacher socket payload; `hookContext` the hook context.
 */
export function legacyResponseSignals({ sessionId, phaseId, userId, itemInstance, response }) {
    const designType = Object.hasOwn(LEGACY_DESIGN_TYPE_BY_ITEM_TYPE, itemInstance.itemType ?? "")
        ? LEGACY_DESIGN_TYPE_BY_ITEM_TYPE[itemInstance.itemType]
        : itemInstance.itemType;
    const value = response.body?.value ?? null;
    const justification = response.body?.justification ?? null;

    // The v1 payload: the hook's `responsePayload`, and the v1 fields of the
    // teacher's notification (#1378 stops reading them, #1380 removes them).
    const notification = {
        type:    designType,
        uid:     userId,
        did:     itemInstance.id,
        sel:     value,
        comment: justification,
    };

    return {
        notification: {
            ...responseSubmittedNotification({ phaseId, itemInstance, response }),
            ...notification,
        },
        hookContext: {
            sessionId,
            phaseId,
            userId,
            questionId:     itemInstance.id,
            designType,
            // The v1 request body, as the student app posts it.
            requestPayload: {
                phaseId,
                questionId:    itemInstance.id,
                value,
                justification: justification ?? "",
            },
            responsePayload: notification,
            source:          { kind: JOB_SOURCE_KIND.RESPONSE, id: response.id },
        },
    };
}
