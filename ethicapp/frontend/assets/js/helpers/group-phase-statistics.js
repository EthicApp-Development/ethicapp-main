// The group-phase table's per-group figures (#919, #1378): for each item
// whose type has group figures (helpers/dashboard-item-views.js), such as the
// average and the coefficient of variation of a semantic differential, over
// the values of the group's members. The item type's statistics module
// computes them (common/modules/item-statistics/, #1525), as it does for
// GET /phases/:id/stats. A student without a group in the phase belongs to
// no group: they get no group figures and no summary row.

import { itemGroupsFigures } from "./dashboard-item-views.js";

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

// Each group's members with their answer under an item, from its column.
function membersAnswers(groups, item) {
    return [...groups].map(([groupNumber, members]) => ({
        groupId: groupNumber,
        members: members.map(row => ({
            participantId: row.userId,
            value:         row[`r${item.number}`] ?? null,
            comment:       row[`commentR${item.number}`] ?? null,
        })),
    }));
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
    const groups = membersByGroup(rows);
    const summaries = new Map();
    groups.forEach((members, groupNumber) => {
        let summary = rows.find(row =>
            row.groupStatistics && Number(row.groupNumber) === groupNumber);
        if (!summary) {
            summary = { groupStatistics: true, groupNumber };
            rows.push(summary);
        }
        summaries.set(groupNumber, summary);
    });
    columns.forEach(item => {
        const figures = itemGroupsFigures(item, membersAnswers(groups, item));
        figures?.forEach(({ average, cv }, groupNumber) => {
            Object.assign(summaries.get(groupNumber), {
                [`averageR${item.number}`]: average,
                [`cvR${item.number}`]:      cv,
            });
        });
    });
    return rows;
}
