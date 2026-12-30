// The downloads of the activity reports page (#1375, epic #1364): one
// responses report per item type present in the activity, and the chat
// transcript by room. Plain functions with no AngularJS dependency. Since the
// React reports page replaced the AngularJS one (#1580), only the React
// teacher app uses them, through `@ethicapp/teacher-helpers`; sub-issue 09 of
// epic #1503 (#1585) moves them there.
//
// Both leave out what corrections replaced (epic #1414): the answers to item
// instances a phase restart superseded and the chat rooms it closed. With
// `includeSuperseded` they are included (`include_superseded=true`, #1421),
// the responses report with a `superseded` column and the transcript with
// `room_closed_at`.

// The translation key of each item type's name; another type gets the
// generic one.
const ITEM_TYPE_LABEL_KEYS = Object.freeze({
    "semantic-differential": "activity_reports_item_type_semantic_differential",
    "rankable-list":         "activity_reports_item_type_rankable_list",
});
export const OTHER_ITEM_TYPE_LABEL_KEY = "activity_reports_item_type_other";

/** The translation key that names `itemType` on the page. */
export function itemTypeLabelKey(itemType) {
    return Object.hasOwn(ITEM_TYPE_LABEL_KEYS, itemType)
        ? ITEM_TYPE_LABEL_KEYS[itemType]
        : OTHER_ITEM_TYPE_LABEL_KEY;
}

/** GET /activity/:session_id/reports: the activity's item types. */
export function reportsUrl(sessionId) {
    return `/activity/${encodeURIComponent(sessionId)}/reports`;
}

/** The responses CSV of one item type, every iteration of each response. */
export function responsesReportUrl(sessionId, itemType, { includeSuperseded = false } = {}) {
    return `/activity/${encodeURIComponent(sessionId)}/full_report`
        + `?item_type=${encodeURIComponent(itemType)}`
        + (includeSuperseded === true ? "&include_superseded=true" : "");
}

/** The chat transcript CSV of the activity's rooms. */
export function chatTranscriptUrl(sessionId, { includeSuperseded = false } = {}) {
    return `/activity/${encodeURIComponent(sessionId)}/chat_transcript`
        + (includeSuperseded === true ? "?include_superseded=true" : "");
}

/**
 * The item types of a `GET /activity/:session_id/reports` body, without
 * repetitions; [] for a body that has none.
 */
export function reportItemTypes(body) {
    const itemTypes = Array.isArray(body?.itemTypes) ? body.itemTypes : [];
    return [...new Set(itemTypes.filter(type => typeof type === "string" && type !== ""))];
}
