/**
 * The outcomes of the items an import has finished with
 * (takeout_imports.item_outcomes, V63; #1463, epic #1460).
 *
 * The processor runs an import again from the start when its lease ends.
 * Each item's step stores the item's outcome in the transaction that writes
 * the item (a failed item's right after its rollback), and a re-run reuses
 * the stored outcome instead of importing the item again. The stored summary
 * is therefore the same after a re-run as after an uninterrupted run, and an
 * item already written is never written twice.
 *
 * Keys are `<kind>:<source uuid>` (IMPORT_ITEM_KINDS of case-import-plan.js);
 * a value is `{ entry, local }`: the item's summary entry (import-summary.js)
 * and the local item it maps to (`{ id, uuid }`, null for a failed item).
 */

/** The key of an item's stored outcome. */
export function itemOutcomeKey(kind, sourceUuid) {
    return `${kind}:${String(sourceUuid).toLowerCase()}`;
}

// $1 import id. No row: the import is no longer being processed.
export const ITEM_OUTCOMES_SQL = `
    SELECT item_outcomes
    FROM takeout_imports
    WHERE id = $1
      AND status = 'processing'
`;

// $1 import id, $2 key, $3 the outcome. No row: the import is no longer
// being processed (forgetting the account deleted it).
export const RECORD_ITEM_OUTCOME_SQL = `
    UPDATE takeout_imports
    SET item_outcomes = item_outcomes || jsonb_build_object($2::text, $3::jsonb)
    WHERE id = $1
      AND status = 'processing'
    RETURNING id
`;

/**
 * The stored outcomes of an import, or null when it is no longer being
 * processed.
 * @param {{ query: Function }} client
 * @param {string} importId
 * @returns {Promise<Map<string, { entry: object, local: object|null }>|null>}
 */
export async function loadItemOutcomes(client, importId) {
    const { rows } = await client.query(ITEM_OUTCOMES_SQL, [importId]);
    if (rows.length === 0) {
        return null;
    }
    return new Map(Object.entries(rows[0].item_outcomes ?? {}));
}

/**
 * Stores one item's outcome, on the client of the item's transaction.
 * @returns {Promise<boolean>} false when the import is no longer being
 *     processed.
 */
export async function recordItemOutcome(client, importId, key, outcome) {
    const { rows } = await client.query(RECORD_ITEM_OUTCOME_SQL,
        [importId, key, JSON.stringify(outcome)]);
    return rows.length > 0;
}
