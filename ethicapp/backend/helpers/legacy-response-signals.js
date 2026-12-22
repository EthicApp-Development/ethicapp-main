import { responseSubmittedNotification } from "./teacher-activity-responses.js";

// What a stored response tells the teacher's dashboard, in the shape it reads
// before the generic model (#1372, epic #1364).
//
// The dashboard's `onResponseSubmitted` socket payload carries the response
// in the shape of the teacher's APIs (#1374,
// helpers/teacher-activity-responses.js) and keeps the v1 fields next to it
// until #1378 stops reading them. This is the only place that maps a
// `responses` row to them, so that change replaces this function. The
// `student-response-submitted` hook context is v2 since #1376
// (`buildStudentResponseSubmittedContext`, external-services/hook-contexts.js,
// built by helpers/hook-dispatch-contexts.js).
//
// The mapping: the v1 question id is the item instance id (`did`), the value
// is `sel` and the justification `comment` (null when there is none). The v1
// design type is named after the item type.

// The v1 design type of each item type that has one.
const LEGACY_DESIGN_TYPE_BY_ITEM_TYPE = Object.freeze({
    "semantic-differential": "semantic_differential",
});

/**
 * @param {Object} args
 * @param {number} args.phaseId - The phase the response went to.
 * @param {number} args.userId
 * @param {{ id: number, itemKey: string, itemType: string }} args.itemInstance
 * @param {Object} args.response - storedResponse() (helpers/response-store.js).
 * @returns {{ notification: Object }} `notification` is the teacher socket
 *          payload.
 */
export function legacyResponseSignals({ phaseId, userId, itemInstance, response }) {
    const designType = Object.hasOwn(LEGACY_DESIGN_TYPE_BY_ITEM_TYPE, itemInstance.itemType ?? "")
        ? LEGACY_DESIGN_TYPE_BY_ITEM_TYPE[itemInstance.itemType]
        : itemInstance.itemType;
    const value = response.body?.value ?? null;
    const justification = response.body?.justification ?? null;

    // The v1 fields of the teacher's notification (#1378 stops reading them,
    // #1380 removes them).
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
    };
}
