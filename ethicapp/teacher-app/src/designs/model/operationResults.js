// What every operation of the design editor's model answers (#1552, epic
// #1505). Operations never change the document they receive:
//
// - `{ ok: true, document, change }`: the new document and the description
//   of what changed (changes.js). When the operation changes nothing, such
//   as a move to the place the phase already holds, `document` is the very
//   document received and `change` is null; editHistory.recordChange()
//   ignores it.
// - `{ ok: false, reason, ...details }`: refused, with one of
//   OPERATION_REFUSALS and the details of that reason. The UI shows the
//   reason; nothing changed.

export const OPERATION_REFUSALS = Object.freeze({
  // No phase or item has the key.
  PHASE_NOT_FOUND: 'phase-not-found',
  ITEM_NOT_FOUND: 'item-not-found',
  // The phase already holds the most items of the type it may
  // (common/modules/item-type-limits.js): `{ phaseKey, itemType, limit }`.
  ITEM_LIMIT_REACHED: 'item-limit-reached',
  // The editor cannot create items of the type yet: `{ itemType }`.
  UNKNOWN_ITEM_TYPE: 'unknown-item-type',
  // setField: the path names nothing in the document (`{ path }`), or names
  // what only the structural operations change: the phases, a phase, its
  // items, an item, a key or the schema version.
  PATH_NOT_FOUND: 'path-not-found',
  PATH_NOT_EDITABLE: 'path-not-editable',
  // editPhase and editItem: the edit changed the key.
  KEY_CHANGED: 'key-changed',
  // The document is not an ethicapp-design/v2 document with a phases list.
  NOT_A_DESIGN: 'not-a-design'
});

/** A change applied. */
export function applied(document, change) {
  return { ok: true, document, change };
}

/** Nothing to change: the same document, no change. */
export function unchanged(document) {
  return { ok: true, document, change: null };
}

/** A refusal with its reason and details. */
export function refused(reason, details = {}) {
  return { ok: false, reason, ...details };
}
