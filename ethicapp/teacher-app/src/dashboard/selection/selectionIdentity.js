// What the dashboard keeps of the selection from the item panels (#1533,
// epic #1502): the identity of the mark the teacher picked,
// `{ itemKey, itemInstanceId, viewKey, markKey }`, never its participants.
// They, and the label, come from the phase's current item results on each
// render (resolveSelection), so the selection follows new responses, the
// page's language and item corrections.
import { isSelectionOf } from '../itemViews/selection.js';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * A mark's identity as ItemPanel hands it to `onSelect`, or null when it
 * names no view or mark.
 * @param {{ itemKey?: string|null, itemInstanceId?: unknown, viewKey?: string, markKey?: string }|null} identity
 * @returns {{ itemKey: string|null, itemInstanceId: number|null, viewKey: string, markKey: string }|null}
 */
export function normalizeIdentity(identity) {
  const { viewKey, markKey } = identity ?? {};
  if (typeof viewKey !== 'string' || viewKey === '' || typeof markKey !== 'string' || markKey === '') {
    return null;
  }
  return {
    itemKey: identity.itemKey ?? null,
    itemInstanceId: positiveId(identity.itemInstanceId),
    viewKey,
    markKey
  };
}

/** Whether two identities are the same mark of the same item and view. */
export function sameIdentity(left, right) {
  return Boolean(left && right)
    && left.itemKey === right.itemKey
    && (left.itemKey !== null || left.itemInstanceId === right.itemInstanceId)
    && left.viewKey === right.viewKey
    && left.markKey === right.markKey;
}

/**
 * The selection `identity` stands for in the phase's current item results:
 * the identity with the mark's `label` and `participantIds` (valid ids,
 * once each), or null when the item, its view or the mark is gone.
 * @param {object|null} identity normalizeIdentity()'s.
 * @param {Array<{ item: object, entry: object, statistics: object }>} results
 *     The phase's item results (itemViews/itemResults.js).
 * @param {(key: string, params?: object) => string} t
 */
export function resolveSelection(identity, results, t) {
  if (!identity) {
    return null;
  }
  const result = (Array.isArray(results) ? results : []).find((candidate) => isSelectionOf(identity, candidate.item));
  const view = result?.entry.panel.views.find((candidate) => candidate.key === identity.viewKey);
  if (typeof view?.mark !== 'function') {
    return null;
  }
  const mark = view.mark(identity.markKey, { definition: result.item, statistics: result.statistics, t });
  if (!mark) {
    return null;
  }
  const ids = (mark.participantIds ?? []).map(positiveId).filter((id) => id !== null);
  return Object.freeze({ ...identity, label: mark.label, participantIds: [...new Set(ids)] });
}
