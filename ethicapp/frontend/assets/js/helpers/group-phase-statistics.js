// The group-phase table's per-group figures (#919, #1378): for each item
// whose type has group figures (helpers/dashboard-item-views.js), such as the
// average and the coefficient of variation of a semantic differential, over
// the values of the group's members. A student without a group in the phase
// belongs to no group: they get no group figures and no summary row.

import { itemGroupFigures } from "./dashboard-item-views.js";

function hasGroup(row) {
    return row?.groupNumber !== null && row?.groupNumber !== undefined && row?.groupNumber !== "";
}

/**
 * The students' rows of each group, by group number. Summary rows and
 * groupless students are left out.
 */
export function membersByGroup(rows) {
    const groups = new Map();
    (rows || []).forEach(row => {
        if (row?.groupStatistics || !hasGroup(row)) {
            return;
        }
        const groupNumber = Number(row.groupNumber);
        if (!groups.has(groupNumber)) {
            groups.set(groupNumber, []);
        }
        groups.get(groupNumber).push(row);
    });
    return groups;
}

function itemStatistics(members, items) {
    const stats = {};
    items.forEach(item => {
        const figures = itemGroupFigures(item, members.map(member => member[`r${item.number}`]));
        if (figures) {
            stats[`averageR${item.number}`] = figures.average;
            stats[`cvR${item.number}`] = figures.cv;
        }
    });
    return stats;
}

/**
 * Each group's summary row gets its figures per item, as `averageR<n>` and
 * `cvR<n>` for the item in column `<n>`. A group without a summary row gets
 * one at the end.
 *
 * @param {Array<Object>} rows The phase's rows.
 * @param {Array<Object>} items phaseItems() of the phase.
 * @returns {Array<Object>} The same rows.
 */
export function addGroupItemStatistics(rows, items) {
    const columns = Array.isArray(items) ? items : [];
    membersByGroup(rows).forEach((members, groupNumber) => {
        let summary = rows.find(row =>
            row.groupStatistics && Number(row.groupNumber) === groupNumber);
        if (!summary) {
            summary = { groupStatistics: true, groupNumber };
            rows.push(summary);
        }
        Object.assign(summary, itemStatistics(members, columns));
    });
    return rows;
}
