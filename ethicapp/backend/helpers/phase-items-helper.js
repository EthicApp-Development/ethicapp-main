/**
 * The items of a phase, materialized when the phase starts (#1371, epic
 * #1364): one `item_instances` row (V56) per item of the design's phase, in
 * the phase's order, from the activity's design snapshot (#1368).
 *
 * Each item goes through the item type registry's `materializeItem`
 * (services/item-types/registry.js), which refuses an item whose type is not
 * available and copies its definition, so the instance shares nothing with the
 * snapshot. `position` is the item's index in the phase, from 0, and every
 * instance starts at revision 1 (roadmap #1294 decision 2).
 *
 * The rows are inserted with one statement, on the client of the transaction
 * that starts the phase.
 *
 * A phase restart (helpers/phase-restart-helper.js, epic #1414) supersedes
 * the phase's current instances (SUPERSEDE_ITEM_INSTANCES_SQL) and then
 * materializes and inserts new ones the same way, at revision 1. Superseded
 * instances keep their responses; the unique index of V56 allows one current
 * instance per phase and item key, so the old ones are superseded first.
 */
import { getItemTypeRegistry, ItemTypeRuntimeError } from "../services/item-types/index.js";

// $1 session id, $2 phase id, $3-$7 one array per column, in the items'
// order. The definitions come as JSON text, cast here.
export const INSERT_ITEM_INSTANCES_SQL = `
    INSERT INTO item_instances (
        session_id, phase_id, item_key, position, item_type, definition_schema,
        definition, revision
    )
    SELECT $1,
           $2,
           item.item_key,
           item.position,
           item.item_type,
           item.definition_schema,
           item.definition::jsonb,
           1
    FROM unnest(
        $3::uuid[], $4::integer[], $5::text[], $6::text[], $7::text[]
    ) AS item (item_key, position, item_type, definition_schema, definition)
    ORDER BY item.position
`;

// $1 phase id. Supersedes the phase's current item instances, with the
// database's now(), and returns their ids in their order.
export const SUPERSEDE_ITEM_INSTANCES_SQL = `
    UPDATE item_instances
    SET superseded_at = now()
    WHERE phase_id = $1
      AND superseded_at IS NULL
    RETURNING id, position
`;

/**
 * Why an item of the design's phase cannot be materialized, as far as its
 * type tells: the first item whose type the registry does not make available
 * (an unknown type included), or null when every item's type is available.
 *
 * @param {Object} phase A phase of an `ethicapp-design/v2` document.
 * @param {{ isAvailable: (type: unknown) => boolean }} [registry]
 * @returns {string|null}
 */
export function unavailableItemTypeProblem(phase, registry = getItemTypeRegistry()) {
    const items = Array.isArray(phase?.items) ? phase.items : [];
    const index = items.findIndex(item => !registry.isAvailable(item?.type));
    if (index === -1) {
        return null;
    }
    return `Item ${index + 1} of the phase has a type that is not available: `
        + `${JSON.stringify(items[index]?.type ?? null)}`;
}

/**
 * The item instances of a design's phase, in the phase's order: each item
 * materialized by the registry, with its position from 0.
 *
 * @param {Object} phase A phase of an `ethicapp-design/v2` document.
 * @param {{ materializeItem: Function }} [registry]
 * @returns {Array<{ itemKey: string, position: number, itemType: string,
 *     definitionSchema: string, definition: Object }>}
 * @throws {import("../services/item-types/index.js").ItemTypeRuntimeError}
 *     for an item the registry refuses.
 */
export function materializePhaseItems(phase, registry = getItemTypeRegistry()) {
    const items = Array.isArray(phase?.items) ? phase.items : [];
    return items.map((item, position) => ({ ...registry.materializeItem(item), position }));
}

/**
 * The item instances of a design's phase (materializePhaseItems()), or the
 * reason the registry refused one of its items. Any other error is thrown.
 *
 * @param {Object} phase A phase of an `ethicapp-design/v2` document.
 * @param {{ materializeItem: Function }} [registry]
 * @returns {{ instances: ReturnType<typeof materializePhaseItems> }
 *     | { problem: string }}
 */
export function tryMaterializePhaseItems(phase, registry = getItemTypeRegistry()) {
    try {
        return { instances: materializePhaseItems(phase, registry) };
    } catch (error) {
        if (error instanceof ItemTypeRuntimeError) {
            return { problem: error.message };
        }
        throw error;
    }
}

/**
 * Inserts the item instances of phase `phaseId`, in their order, and resolves
 * to how many it inserted. A phase without items inserts nothing.
 *
 * @param {{ query: Function }} client
 * @param {{ sessionId: number, phaseId: number,
 *     instances: ReturnType<typeof materializePhaseItems> }} request
 * @returns {Promise<number>}
 */
export async function insertItemInstances(client, { sessionId, phaseId, instances }) {
    if (instances.length === 0) {
        return 0;
    }
    await client.query(INSERT_ITEM_INSTANCES_SQL, [
        sessionId,
        phaseId,
        instances.map(instance => instance.itemKey),
        instances.map(instance => instance.position),
        instances.map(instance => instance.itemType),
        instances.map(instance => instance.definitionSchema),
        instances.map(instance => JSON.stringify(instance.definition)),
    ]);
    return instances.length;
}

/**
 * Supersedes the current item instances of phase `phaseId` and resolves to
 * their ids, in their order. Their responses stay as they are.
 *
 * @param {{ query: Function }} client
 * @param {number} phaseId
 * @returns {Promise<number[]>}
 */
export async function supersedeItemInstances(client, phaseId) {
    const { rows } = await client.query(SUPERSEDE_ITEM_INSTANCES_SQL, [phaseId]);
    return rows
        .slice()
        .sort((left, right) => Number(left.position) - Number(right.position)
            || Number(left.id) - Number(right.id))
        .map(row => Number(row.id));
}
