// Field operations of the design editor's model (#1552, epic #1505): every
// change to a value of the design that is not a structural operation, each
// answering as operationResults.js says. The document passed in is never
// changed; only the objects on the way to the value are copied, so React
// keeps the phases and items the change did not touch.
//
// A path is a list of segments from the document's root, as in its JSON:
// `['title']`, `['phases', phaseKey, 'instructions']`,
// `['phases', phaseKey, 'items', itemKey, 'definition', 'l_pole']`. Inside an
// array, a string segment that is not a number names the element with that
// `key` (phases, items, rankable-list elements), so a path stays right when
// they move; a number is an index. Changes record the path with keys.
import { CHANGE_KINDS } from './changes.js';
import { findItem, findPhase, isDesignDocument, itemLabel } from './designDocument.js';
import { OPERATION_REFUSALS, applied, refused, unchanged } from './operationResults.js';

const INDEX_PATTERN = /^(?:0|[1-9][0-9]*)$/u;

function isContainer(value) {
  return value !== null && typeof value === 'object';
}

function sameValue(left, right) {
  if (Object.is(left, right)) {
    return true;
  }
  return isContainer(left) && isContainer(right) && JSON.stringify(left) === JSON.stringify(right);
}

// The index a segment names in an array, or -1.
function indexIn(array, segment) {
  if (Number.isInteger(segment)) {
    return segment >= 0 && segment < array.length ? segment : -1;
  }
  if (typeof segment === 'string' && INDEX_PATTERN.test(segment)) {
    return indexIn(array, Number(segment));
  }
  return array.findIndex((element) => element?.key === segment);
}

// Paths only the structural operations change: the phases list, a phase, its
// items list, an item, their keys and the schema version.
function isStructuralPath(path) {
  if (path[0] === 'schemaVersion') {
    return true;
  }
  if (path[0] !== 'phases') {
    return false;
  }
  if (path.length <= 2 || path[2] === 'key') {
    return true;
  }
  if (path[2] !== 'items') {
    return false;
  }
  return path.length <= 4 || path[4] === 'key';
}

/**
 * The path with phases and items (any keyed element) named by key, or null
 * when it names nothing: every segment but the last must exist, and the
 * last must be an existing index inside an array.
 */
function resolvePath(document, path) {
  const resolved = [];
  let current = document;
  for (let position = 0; position < path.length; position += 1) {
    const segment = path[position];
    const last = position === path.length - 1;
    if (Array.isArray(current)) {
      const index = indexIn(current, segment);
      if (index < 0) {
        return null;
      }
      const element = current[index];
      resolved.push(typeof element?.key === 'string' ? element.key : index);
      current = element;
    } else if (isContainer(current) && typeof segment === 'string' && segment !== '') {
      resolved.push(segment);
      current = current[segment];
      if (!last && current === undefined) {
        // A missing object on the way, such as a service's configuration,
        // is created by the write.
        current = {};
      }
    } else {
      return null;
    }
  }
  return resolved;
}

// A copy of `container` with `value` at the resolved path; undefined deletes
// an object's property.
function writeAt(container, path, value) {
  const [segment, ...rest] = path;
  if (Array.isArray(container)) {
    const index = indexIn(container, segment);
    const copy = [...container];
    copy[index] = rest.length === 0 ? value : writeAt(container[index], rest, value);
    return copy;
  }
  const copy = { ...(container ?? {}) };
  if (rest.length > 0) {
    copy[segment] = writeAt(copy[segment], rest, value);
  } else if (value === undefined) {
    delete copy[segment];
  } else {
    copy[segment] = value;
  }
  return copy;
}

function readAt(document, path) {
  let current = document;
  for (const segment of path) {
    if (Array.isArray(current)) {
      current = current[indexIn(current, segment)];
    } else {
      current = isContainer(current) ? current[segment] : undefined;
    }
  }
  return current;
}

// Where in the design a resolved path is: its phase and item, if any.
function placeOf(document, path) {
  if (path[0] !== 'phases') {
    return {};
  }
  const phase = findPhase(document, path[1]);
  const place = phase ? { phaseKey: phase.phase.key, phaseNumber: phase.phaseNumber } : {};
  if (path[2] === 'items') {
    const item = findItem(document, path[3]);
    if (item) {
      Object.assign(place, {
        itemKey: item.item.key,
        itemType: item.item.type,
        itemNumber: item.itemNumber,
        itemLabel: itemLabel(item.item)
      });
    }
  }
  return place;
}

/**
 * Sets the value at the path, or deletes the property when `value` is
 * undefined (such as `durationMinutes` when the duration is turned off).
 * `typing` (true by default) marks a value the teacher types: consecutive
 * changes to the same field stay one change in the history and in the list
 * of unsaved changes. Pass `typing: false` for switches and choices.
 * @param {object} document
 * @param {Array<string|number>} path
 * @param {unknown} value - A JSON value, or undefined.
 * @param {{ typing?: boolean }} [options]
 */
export function setField(document, path, value, { typing = true } = {}) {
  if (!isDesignDocument(document)) {
    return refused(OPERATION_REFUSALS.NOT_A_DESIGN);
  }
  const resolved = Array.isArray(path) && path.length > 0 ? resolvePath(document, path) : null;
  if (!resolved) {
    return refused(OPERATION_REFUSALS.PATH_NOT_FOUND, { path });
  }
  if (isStructuralPath(resolved)) {
    return refused(OPERATION_REFUSALS.PATH_NOT_EDITABLE, { path: resolved });
  }
  if (value === undefined && typeof resolved.at(-1) === 'number') {
    return refused(OPERATION_REFUSALS.PATH_NOT_EDITABLE, { path: resolved });
  }
  if (sameValue(readAt(document, resolved), value)) {
    return unchanged(document);
  }
  const next = writeAt(document, resolved, value);
  return applied(next, {
    kind: CHANGE_KINDS.FIELD_SET,
    path: resolved,
    typing: typing === true,
    ...placeOf(next, resolved)
  });
}

// Runs an edit on a deep copy of an element and puts the copy in its place,
// unless the edit changed nothing.
function editElement(document, path, edit, details) {
  const element = readAt(document, path);
  const copy = structuredClone(element);
  edit(copy, document);
  if (copy.key !== element.key) {
    return refused(OPERATION_REFUSALS.KEY_CHANGED, { path });
  }
  if (sameValue(element, copy)) {
    return unchanged(document);
  }
  const next = writeAt(document, path, copy);
  return applied(next, {
    kind: CHANGE_KINDS.FIELD_SET,
    path: [...path, ...details.path],
    typing: false,
    ...placeOf(next, path)
  });
}

/**
 * Changes a phase with a function that edits it in place, for the helpers
 * that write into a phase (phaseEditionHelpers.js, written for the AngularJS
 * editor): updatePhaseMode, togglePreviousPhase,
 * setPhaseDurationEnabled, setContextItemSelected... The function receives a
 * deep copy of the phase and the document (to read, never to change). `path`,
 * relative to the phase, says which setting changed, for the change's
 * description.
 * @param {object} document
 * @param {string} phaseKey
 * @param {(phase: object, document: object) => void} edit
 * @param {{ path?: Array<string|number> }} [options]
 */
export function editPhase(document, phaseKey, edit, { path = [] } = {}) {
  if (!findPhase(document, phaseKey)) {
    return refused(OPERATION_REFUSALS.PHASE_NOT_FOUND, { phaseKey });
  }
  return editElement(document, ['phases', phaseKey], edit, { path });
}

/**
 * Changes an item with a function that edits it in place, as editPhase does
 * for a phase. `path` is relative to the item, such as `['definition']`.
 * @param {object} document
 * @param {string} itemKey
 * @param {(item: object, document: object) => void} edit
 * @param {{ path?: Array<string|number> }} [options]
 */
export function editItem(document, itemKey, edit, { path = [] } = {}) {
  const found = findItem(document, itemKey);
  if (!found) {
    return refused(OPERATION_REFUSALS.ITEM_NOT_FOUND, { itemKey });
  }
  return editElement(document, ['phases', found.phase.key, 'items', itemKey], edit, { path });
}
