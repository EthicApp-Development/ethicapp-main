/**
 * The items of a phase as the student's state carries them (#1377, epic
 * #1364): each task is an item instance (`itemInstanceId`, `itemKey`,
 * `itemType`, `definitionSchema`, `definition`, `revision` and `order`, from
 * 1), and each response the latest iteration of the participant's response
 * to one (`itemInstanceId`, `iteration`, `responseSchema`, `body`,
 * `submittedAt`). A phase may mix item types (decision J of epic #1364).
 * Nothing here depends on an item's type. Every function is pure.
 */

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The item instance id of a task or a response, or null. */
export function itemInstanceIdOf(entry) {
  return positiveId(entry?.itemInstanceId);
}

/**
 * The phase's items, in order (`order`, then item instance id), without
 * entries that name no item instance.
 * @param {{ tasks?: Array<object> }|null|undefined} phase
 * @returns {Array<object>}
 */
export function phaseItems(phase) {
  const tasks = Array.isArray(phase?.tasks) ? phase.tasks : [];
  return tasks
    .filter((task) => itemInstanceIdOf(task) !== null)
    .sort((left, right) => (
      Number(left.order ?? 0) - Number(right.order ?? 0)
      || itemInstanceIdOf(left) - itemInstanceIdOf(right)
    ));
}

/**
 * The participant's stored responses of a phase, by item instance id.
 * @param {{ responses?: Array<object> }|null|undefined} phase
 * @returns {Record<number, object>}
 */
export function savedResponsesByItemInstanceId(phase) {
  const responses = Array.isArray(phase?.responses) ? phase.responses : [];
  return responses.reduce((byId, response) => {
    const id = itemInstanceIdOf(response);
    if (id !== null) byId[id] = response;
    return byId;
  }, {});
}

/**
 * The phases of a group's previous responses (GET
 * /phases/:id/user_group/:user_id/previous_responses) that have an item in
 * the place of `item`, with that item as `task`: an item of the same type at
 * the same position (`order`).
 *
 * @param {{ phases?: Array<{ phaseNumber: number, tasks?: Array<object> }> }|null} previousResponses
 * @param {{ itemType: string, order: number }} item
 * @returns {Array<object>} The phases, each with `task`.
 */
export function previousPhasesForItem(previousResponses, item) {
  const phases = Array.isArray(previousResponses?.phases) ? previousResponses.phases : [];
  const order = Number(item?.order);

  return phases
    .map((phase) => {
      const tasks = Array.isArray(phase?.tasks) ? phase.tasks : [];
      const task = tasks.find((candidate) => (
        candidate?.itemType === item?.itemType && Number(candidate?.order) === order
      ));
      return task ? { ...phase, task } : null;
    })
    .filter(Boolean);
}
