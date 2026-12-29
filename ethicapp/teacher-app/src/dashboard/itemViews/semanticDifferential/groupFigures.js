// What a semantic differential's "Por grupo" shows of each group (#1532),
// for the view and its table alike.

/** Over this coefficient of variation a group's members disagree: it is marked. */
export const HIGH_VARIATION = 0.5;

/** A group's name, as the table's summary row names it ("Grupo 1"). */
export function groupName(t, group) {
  return `${t('group_label')} ${group.groupNumber ?? ''}`.trim();
}

/** Whether a group's coefficient of variation is over HIGH_VARIATION. */
export function highVariation(group) {
  return typeof group.coefficientOfVariation === 'number' && group.coefficientOfVariation > HIGH_VARIATION;
}

/**
 * The distinct values a group's members picked, in scale order, each with
 * the members who picked it: `[{ value, participantIds }]`.
 */
export function groupDots(group) {
  const byValue = new Map();
  for (const { participantId, value } of group.values) {
    if (!byValue.has(value)) {
      byValue.set(value, []);
    }
    byValue.get(value).push(participantId);
  }
  return [...byValue].sort(([left], [right]) => left - right)
    .map(([value, participantIds]) => ({ value, participantIds }));
}
