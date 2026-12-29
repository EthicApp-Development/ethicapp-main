// The marks a semantic differential's views select (#1533): each has a
// stable key, which the dashboard keeps as the selection, and the views'
// `mark()` gives its label and participants from the current statistics,
// so the selection follows new responses and the page's language.
//
// - Distribución: a point of the scale, key "3";
// - Por grupo: a group, key "group:7" (its group id), or the members of a
//   group at a point, key "group:7:3".
import { selectionLabel } from '../selection.js';
import { groupDots, groupName } from './groupFigures.js';

const GROUP_MARK = /^group:(.+?)(?::(\d+))?$/u;

/** The key of a point of Distribución. */
export function distributionMarkKey(value) {
  return String(value);
}

/** The key of a group of Por grupo. */
export function groupMarkKey(group) {
  return `group:${group.groupId ?? `n${group.groupNumber}`}`;
}

/** The key of the members of a group at a point of Por grupo. */
export function groupDotMarkKey(group, value) {
  return `${groupMarkKey(group)}:${value}`;
}

function point(statistics, value) {
  return statistics.distribution.find((candidate) => String(candidate.value) === String(value)) ?? null;
}

/**
 * Distribución's mark `markKey`: the point's label ("I1 · 3") and the
 * participants who picked it, or null once the scale has no such point.
 * @param {string} markKey
 * @param {{ definition: object, statistics: object, t: Function }} context
 */
export function distributionMark(markKey, { definition, statistics, t }) {
  const found = point(statistics, markKey);
  if (!found || distributionMarkKey(found.value) !== markKey) {
    return null;
  }
  return { label: selectionLabel(t, definition, String(found.value)), participantIds: [...found.participantIds] };
}

/**
 * Por grupo's mark `markKey`: a group's members, or those of its members at a
 * point of the scale (none while nobody of the group picked it), or null
 * once the group or the point is gone.
 * @param {string} markKey
 * @param {{ definition: object, statistics: object, t: Function }} context
 */
export function groupMark(markKey, { definition, statistics, t }) {
  const match = GROUP_MARK.exec(String(markKey));
  if (!match) {
    return null;
  }
  const group = statistics.groups.find((candidate) => groupMarkKey(candidate) === `group:${match[1]}`);
  if (!group) {
    return null;
  }
  const name = groupName(t, group);
  if (match[2] === undefined) {
    return { label: selectionLabel(t, definition, name), participantIds: [...group.participantIds] };
  }
  const value = Number(match[2]);
  if (!point(statistics, value)) {
    return null;
  }
  const dot = groupDots(group).find((candidate) => candidate.value === value);
  return { label: selectionLabel(t, definition, `${name} · ${value}`), participantIds: dot ? [...dot.participantIds] : [] };
}
