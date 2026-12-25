import { getItemTypeRegistry } from "../../services/item-types/index.js";
import { RESPONSES_REPORT_COMMON_COLUMNS, SUPERSEDED_COLUMN } from "./report-query-builders.js";

/**
 * The columns of the responses CSV of one item type (#1375): the common
 * columns, `superseded` when superseded item instances are included, then
 * the type's own columns (the registry's `reportColumns`).
 *
 * @param {string} itemType
 * @param {Object} [options]
 * @param {boolean} [options.includeSuperseded=false]
 * @param {Object} [options.registry] - The item type registry.
 * @returns {string[]}
 * @throws {ItemTypeRuntimeError} For an unknown or unavailable type.
 * @throws {Error} When a type column repeats a common column.
 */
export function responsesReportColumns(itemType, {
    includeSuperseded = false,
    registry = getItemTypeRegistry(),
} = {}) {
    const common = includeSuperseded
        ? [...RESPONSES_REPORT_COMMON_COLUMNS, SUPERSEDED_COLUMN]
        : [...RESPONSES_REPORT_COMMON_COLUMNS];
    const typeColumns = registry.reportColumns(itemType);
    const repeated = typeColumns.filter(column => common.includes(column));
    if (repeated.length > 0) {
        throw new Error(`Item type "${itemType}" declares report columns of the common ones: `
            + `${repeated.join(", ")}.`);
    }
    return [...common, ...typeColumns];
}

/**
 * The responses CSV's rows from `buildResponsesReportSql()` rows: each SQL
 * row with its position from 1, the item's text (`itemText`) and the type's
 * columns (`reportRow`) of its definition, the revision the response
 * answered, and body. The SQL row's other fields stay, so the row keys of the
 * report-building hook can be read from them; the CSV writes only its
 * columns.
 *
 * @param {Object[]} rows
 * @param {Object} [options]
 * @param {Object} [options.registry] - The item type registry.
 * @returns {Object[]}
 * @throws {ItemTypeRuntimeError} For an unknown or unavailable type, or a
 *     definition that does not match its schema.
 */
export function responsesReportRows(rows, { registry = getItemTypeRegistry() } = {}) {
    // A revision's text is the same on each response that answered it.
    const textByRevision = new Map();
    const textOf = row => {
        const key = row.item_instance_id == null
            ? row
            : `${row.item_instance_id}:${row.item_revision}`;
        if (!textByRevision.has(key)) {
            textByRevision.set(key, registry.itemText({
                itemType: row.item_type, definition: row.definition,
            }));
        }
        return textByRevision.get(key);
    };

    return rows.map(row => ({
        ...row,
        ...registry.reportRow({
            itemType: row.item_type, definition: row.definition, body: row.body,
        }),
        position:  Number(row.position) + 1,
        item_text: textOf(row),
    }));
}
