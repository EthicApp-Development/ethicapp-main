// What the item panels read from an activity store's state (#1532, epic
// #1502): each item of a started phase with its view registry entry and its
// statistics, computed by the item type's shared statistics module over the
// responses the store holds. The store merges each response that arrives
// (helpers/submitted-responses.js) and builds the phase's data again, so the
// panels follow it live and agree with the table, which reads the same
// responses (selectors.js selectPhaseData).
import { isParticipantRow } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { membersByGroup } from '@ethicapp/teacher-helpers/group-phase-statistics.js';
import { toPlainText } from '@ethicapp/teacher-helpers/rich-text.js';
import { phaseResponses } from '@ethicapp/teacher-helpers/submitted-responses.js';
import { itemViewEntry } from './registry.js';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// A team phase's groups, as the table groups its rows (by group number, the
// summary rows and groupless participants left out), in number order.
function phaseGroups(rows) {
  return [...membersByGroup(rows)]
    .sort(([left], [right]) => left - right)
    .map(([groupNumber, members]) => ({
      groupId: members[0]?.groupId ?? groupNumber,
      groupNumber,
      participantIds: members.map((member) => member.userId)
    }));
}

// Each participant's latest response to an item, as the statistics modules
// take them.
function itemResponses(responses, item) {
  return responses
    .filter((response) => Number(response?.itemInstanceId) === item.itemInstanceId)
    .filter((response) => positiveId(response?.userId) !== null)
    .map((response) => ({
      participantId: Number(response.userId),
      body: response.body ?? null,
      submittedAt: response.submittedAt ?? null
    }));
}

// The item's text on one line: what phaseItems() describes, or, for a type
// the dashboard cannot describe, the definition's `q_text`, which the item
// types share.
function itemText(item, descriptor) {
  if (item.plainText) {
    return item.plainText;
  }
  const definition = (Array.isArray(descriptor?.items) ? descriptor.items : [])
    .find((candidate) => Number(candidate?.itemInstanceId) === item.itemInstanceId)?.definition;
  const text = typeof definition?.q_text === 'string' ? definition.q_text : '';
  const contentType = typeof definition?.q_text_content_type === 'string' ? definition.q_text_content_type : null;
  return toPlainText(text, contentType).replace(/\s+/gu, ' ').trim();
}

// The results of each phase data, with the responses they were built from.
const resultsCache = new WeakMap();

/**
 * The item results of a started phase, one per item in the item's order:
 *
 *     { item, text, entry, statistics, answered, participants }
 *
 * where `item` is the phaseItems() entry, `text` its text on one line,
 * `entry` its registry entry
 * (registry.js itemViewEntry), `statistics` what the entry's `statistics()`
 * computes, `answered` how many participants answered it and `participants`
 * how many the phase's table has. The same array while the phase's data and
 * responses stay the same.
 * @param {object} state The store's state.
 * @param {number|string} phaseId
 * @param {object|null} phase The phase's data (selectPhaseData).
 * @returns {Array<object>}
 */
export function selectPhaseItemResults(state, phaseId, phase) {
  if (!phase) {
    return [];
  }
  const responses = phaseResponses(state.responses, phaseId);
  const cached = resultsCache.get(phase);
  if (cached && cached.responses === responses) {
    return cached.value;
  }

  const rows = Array.isArray(phase.state) ? phase.state : [];
  const participants = rows.filter(isParticipantRow).length;
  const groups = phase.descriptor?.mode === 'team' ? phaseGroups(rows) : [];
  const value = (Array.isArray(phase.items) ? phase.items : []).map((item) => {
    const entry = itemViewEntry(item);
    const statistics = entry.statistics(item, itemResponses(responses, item), groups, { participants });
    return Object.freeze({
      item,
      text: itemText(item, phase.descriptor),
      entry,
      statistics,
      answered: entry.answeredCount(statistics),
      participants
    });
  });

  resultsCache.set(phase, { responses, value });
  return value;
}
