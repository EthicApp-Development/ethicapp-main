// The activity dashboard's views of a phase's items, by item type (#1378,
// epic #1364). A phase holds item instances of any registered type
// (decision J), each `{ itemInstanceId, itemKey, itemType, position,
// definitionSchema, definition, revision }` in the descriptor's
// `phases[].items` (GET /activities/:session_id/descriptor). The response
// tables and the response detail ask this registry how to show each one:
//
// - `describe(definition)`: the item's text, poles, scale and whether it asks
//   for a justification, for the column headers and the detail;
// - `answer(body)`: a response body as the table shows it, `{ value, comment }`;
// - `groupFigures(values)`: a group's figures over its members' values, or
//   none for a type that has none;
// - `detailTemplate`: the fragment that shows one item and its answers in the
//   response detail.
//
// A type the dashboard has no view for, such as a rankable list until its
// own epic, gets UNAVAILABLE_ITEM_VIEW: its column and its detail say that
// the type is not available yet, and it never counts as answered.
//
// Plain ES module with no AngularJS, so the React dashboard of #904 can
// reuse it.
import {
    SEMANTIC_DIFFERENTIAL_TYPE,
} from "../../../../common/modules/design-templates/sd.template.js";
import { toPlainText } from "./rich-text.js";

const FRAGMENTS = "/assets/static/views/teacher/fragments";

function hasValue(value) {
    return value !== null && value !== undefined && value !== "";
}

function nonEmptyString(value) {
    return typeof value === "string" && value !== "" ? value : null;
}

// The mean and the coefficient of variation of a group's values, as the
// group's summary row shows them: two decimals, or "-" without values.
function meanAndVariation(values) {
    const numbers = (Array.isArray(values) ? values : [])
        .filter(hasValue)
        .map(Number)
        .filter(Number.isFinite);
    if (numbers.length === 0) {
        return { average: "-", cv: "-" };
    }
    const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    const variance = numbers.reduce((sum, value) => sum + (value - average) ** 2, 0)
        / numbers.length;
    const cv = average !== 0 ? Math.sqrt(variance) / average : 0;
    return { average: average.toFixed(2), cv: cv.toFixed(2) };
}

const semanticDifferentialView = Object.freeze({
    type:           SEMANTIC_DIFFERENTIAL_TYPE,
    available:      true,
    detailTemplate: `${FRAGMENTS}/item-detail-semantic-differential.template.html`,

    // canonical-schemas/items/semantic-differential/definition-v1.schema.json
    describe(definition) {
        const points = Number(definition?.points);
        return {
            text:        typeof definition?.q_text === "string" ? definition.q_text : "",
            contentType: nonEmptyString(definition?.q_text_content_type),
            leftPole:    nonEmptyString(definition?.l_pole),
            rightPole:   nonEmptyString(definition?.r_pole),
            range:       Number.isInteger(points) && points > 0 ? points : 0,
            justify:     definition?.just_required === true,
        };
    },

    // semantic-differential-response/v1: `{ value, justification? }`.
    answer(body) {
        const value = Number(body?.value);
        return {
            value:   Number.isInteger(value) && value > 0 ? value : null,
            comment: nonEmptyString(body?.justification),
        };
    },

    groupFigures: meanAndVariation,
});

/** The view of an item type the dashboard cannot show yet. */
export const UNAVAILABLE_ITEM_VIEW = Object.freeze({
    type:           null,
    available:      false,
    detailTemplate: `${FRAGMENTS}/item-detail-unavailable.template.html`,
    describe:       () => ({
        text: "", contentType: null, leftPole: null, rightPole: null, range: 0, justify: false,
    }),
    answer:       () => ({ value: null, comment: null }),
    groupFigures: null,
});

/** The dashboard's item views, by item type. */
export const ITEM_VIEWS = Object.freeze({
    [SEMANTIC_DIFFERENTIAL_TYPE]: semanticDifferentialView,
});

/**
 * The view of an item type, or UNAVAILABLE_ITEM_VIEW.
 * @param {unknown} itemType
 */
export function itemView(itemType) {
    return typeof itemType === "string" && Object.hasOwn(ITEM_VIEWS, itemType)
        ? ITEM_VIEWS[itemType]
        : UNAVAILABLE_ITEM_VIEW;
}

// An instance's revision, 1 when it has none.
function revisionOf(item) {
    const revision = Number(item?.revision);
    return Number.isInteger(revision) && revision > 0 ? revision : 1;
}

/**
 * A phase's items as the response tables and the detail show them, in their
 * order: the descriptor's item instances by position, numbered from 1 as the
 * tables' columns. Each is
 *
 *     { number, itemInstanceId, itemKey, itemType, available, detailTemplate,
 *       text, contentType, plainText, leftPole, rightPole, range, justify,
 *       revision }
 *
 * where `plainText` is the text on one line, for the column header's tip,
 * and `revision` the instance's revision, above 1 once the teacher corrected
 * its text (epic #1414): the column header marks it.
 *
 * @param {{ items?: Array<Object> }} phaseDescriptor
 * @returns {Array<Object>}
 */
export function phaseItems(phaseDescriptor) {
    const items = Array.isArray(phaseDescriptor?.items) ? phaseDescriptor.items : [];
    return items
        .filter(item => item && typeof item === "object")
        .map((item, index) => ({ item, index }))
        .sort((left, right) => (Number(left.item.position) - Number(right.item.position))
            || left.index - right.index)
        .map(({ item }, index) => {
            const view = itemView(item.itemType);
            const described = view.describe(item.definition);
            return {
                number:         index + 1,
                itemInstanceId: Number(item.itemInstanceId),
                itemKey:        item.itemKey ?? null,
                itemType:       item.itemType ?? null,
                available:      view.available,
                detailTemplate: view.detailTemplate,
                ...described,
                plainText:      toPlainText(described.text, described.contentType)
                    .replace(/\s+/gu, " ")
                    .trim(),
                revision: revisionOf(item),
            };
        });
}

/**
 * A response as the table shows it under its item's column: the item type's
 * `{ value, comment }`.
 * @param {{ itemType: string }} item A phaseItems() entry.
 * @param {{ body?: Object }|null} response
 */
export function itemAnswer(item, response) {
    return itemView(item?.itemType).answer(response?.body ?? null);
}

/**
 * A group's figures for an item over its members' values, or null for an
 * item type that has none.
 * @param {{ itemType: string }} item
 * @param {Array<unknown>} values
 */
export function itemGroupFigures(item, values) {
    const figures = itemView(item?.itemType).groupFigures;
    return typeof figures === "function" ? figures(values) : null;
}
