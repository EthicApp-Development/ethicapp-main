import { JOB_SOURCE_KIND } from "../services/external-service-jobs.service.js";

// What a stored response tells the teacher's dashboard and the AI services,
// in the shapes they read before the generic model (#1372, epic #1364).
//
// The dashboard's `onResponseSubmitted` socket payload and the
// `student-response-submitted` hook context keep their v1 shapes until their
// owners switch them: #1374 and #1378 the payload, #1376 the hook context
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
 * @param {{ id: number, itemType: string }} args.itemInstance
 * @param {{ id: number, body: Object }} args.response - storedResponse()
 *        (helpers/response-store.js).
 * @returns {{ notification: Object, hookContext: Object }} `notification` is
 *          the teacher socket payload; `hookContext` the hook context.
 */
export function legacyResponseSignals({ sessionId, phaseId, userId, itemInstance, response }) {
    const designType = Object.hasOwn(LEGACY_DESIGN_TYPE_BY_ITEM_TYPE, itemInstance.itemType ?? "")
        ? LEGACY_DESIGN_TYPE_BY_ITEM_TYPE[itemInstance.itemType]
        : itemInstance.itemType;
    const value = response.body?.value ?? null;
    const justification = response.body?.justification ?? null;

    const notification = {
        type:    designType,
        uid:     userId,
        did:     itemInstance.id,
        sel:     value,
        comment: justification,
    };

    return {
        notification,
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
