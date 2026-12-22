// What a stored response tells the teacher's dashboard, in the shape it reads
// before the generic model (#1372, epic #1364).
//
// The dashboard's `onResponseSubmitted` socket payload keeps its v1 shape
// until its owners switch it (#1374 and #1378). This is the only place that
// maps a `responses` row to it, so those changes replace this function. The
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
 * @param {number} args.userId
 * @param {{ id: number, itemType: string }} args.itemInstance
 * @param {{ id: number, body: Object }} args.response - storedResponse()
 *        (helpers/response-store.js).
 * @returns {{ notification: Object }} `notification` is the teacher socket
 *          payload.
 */
export function legacyResponseSignals({ userId, itemInstance, response }) {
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

    return { notification };
}
