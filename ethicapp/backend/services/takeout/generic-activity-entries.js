import { poolQuery } from "../external-service-jobs.service.js";
import { ACTIVITY_EXPORT_SCHEMA_VERSION, toLocalId } from "./activity-document.js";
import {
    bySession,
    exportContextOf,
    readLegacyActivityDocuments,
    rowsOf,
    toActivityEntries,
} from "./activity-entries.js";
import {
    ACTIVITY_SESSIONS_SQL,
    GROUPS_SQL,
    PARTICIPANTS_SQL,
    PHASES_SQL,
} from "./activity-queries.js";
import {
    buildGenericActivityDocument,
    GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION,
} from "./generic-activity-document.js";
import {
    AI_SERVICE_RESULTS_SQL,
    CHAT_MESSAGES_SQL,
    CHAT_ROOMS_SQL,
    ITEM_INSTANCES_SQL,
    MEDIATION_DECISION_MESSAGES_SQL,
    MEDIATION_DECISIONS_SQL,
    RESPONSES_SQL,
} from "./generic-activity-queries.js";

/**
 * The activity entries of a teacher's takeout package on the generic item
 * model (#1379, epic #1364): the activity exporter the package builder uses
 * (activity-exporter.js). Its contract is activity-entries.js's, and it
 * resolves to `{ entries, format }`.
 *
 * Which format each activity gets. An activity uses the generic item model
 * when its latest activity row has a design snapshot (#1368) or its session
 * has item instances or chat rooms (V56): `uses_generic_model` in
 * ACTIVITY_SESSIONS_SQL. Such an activity is exported as
 * `ethicapp-activity-export/v2`. Until #1380 wipes them, an activity that
 * does not, launched before the generic model, is exported as
 * `ethicapp-activity-export/v1` from the legacy tables
 * (readLegacyActivityDocuments).
 *
 * Which format the manifest names (`format`, the manifest's
 * `activityFormat`): v1 when every activity document of the package is v1,
 * v2 otherwise, a package without activities included. A teacher with
 * activities of both models gets a package holding documents of both formats
 * (canonical-schemas/takeout/README.md, "Activity documents"); each document
 * names its own in `schemaVersion`. Only a database migrated to V56 before
 * #1380 can hold both, and the cutover release ships with #1380, so no
 * released package does.
 *
 * Entries keep session id order across both formats. The reads are a fixed
 * number of statements for the whole teacher, whatever the number of
 * activities.
 */

async function readGenericSessionRows(dbQuery, sessionIds) {
    const read = async sql => bySession(await dbQuery(sql, [sessionIds]));
    return {
        phases:                    await read(PHASES_SQL),
        groups:                    await read(GROUPS_SQL),
        participants:              await read(PARTICIPANTS_SQL),
        itemInstances:             await read(ITEM_INSTANCES_SQL),
        chatRooms:                 await read(CHAT_ROOMS_SQL),
        responses:                 await read(RESPONSES_SQL),
        chatMessages:              await read(CHAT_MESSAGES_SQL),
        aiServiceResults:          await read(AI_SERVICE_RESULTS_SQL),
        mediationDecisions:        await read(MEDIATION_DECISIONS_SQL),
        mediationDecisionMessages: await read(MEDIATION_DECISION_MESSAGES_SQL),
    };
}

/**
 * The `ethicapp-activity-export/v2` documents of the given sessions, by
 * session id.
 *
 * @param {Object} options
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} options.dbQuery
 * @param {object[]} options.sessions - ACTIVITY_SESSIONS_SQL rows.
 * @param {string} options.exportedAt
 * @returns {Promise<Map<number, object>>}
 */
export async function readGenericActivityDocuments({ dbQuery, sessions, exportedAt }) {
    const usable = sessions
        .map(session => ({ session, sessionId: toLocalId(session.id) }))
        .filter(({ sessionId }) => sessionId !== null);
    if (usable.length === 0) {
        return new Map();
    }
    const rows = await readGenericSessionRows(dbQuery, usable.map(({ sessionId }) => sessionId));
    return new Map(usable.map(({ session, sessionId }) => [
        sessionId,
        buildGenericActivityDocument({
            session,
            phases:                    rowsOf(rows.phases, sessionId),
            groups:                    rowsOf(rows.groups, sessionId),
            participants:              rowsOf(rows.participants, sessionId),
            itemInstances:             rowsOf(rows.itemInstances, sessionId),
            chatRooms:                 rowsOf(rows.chatRooms, sessionId),
            responses:                 rowsOf(rows.responses, sessionId),
            chatMessages:              rowsOf(rows.chatMessages, sessionId),
            aiServiceResults:          rowsOf(rows.aiServiceResults, sessionId),
            mediationDecisions:        rowsOf(rows.mediationDecisions, sessionId),
            mediationDecisionMessages: rowsOf(rows.mediationDecisionMessages, sessionId),
        }, exportedAt),
    ]));
}

/**
 * Whether a session row's activity is exported as v2.
 * @param {{ uses_generic_model?: unknown }} session
 */
export function usesGenericModel(session) {
    return session?.uses_generic_model === true;
}

/**
 * The manifest's `activityFormat` for the given documents: v1 when every
 * document is v1, v2 otherwise.
 * @param {object[]} documents
 */
export function activityFormatOf(documents) {
    return documents.length > 0
        && documents.every(document => document.schemaVersion === ACTIVITY_EXPORT_SCHEMA_VERSION)
        ? ACTIVITY_EXPORT_SCHEMA_VERSION
        : GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION;
}

/**
 * @param {Object} options
 * @param {number} options.userId - The teacher whose activities are exported.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 * @param {() => (Date|number|string)} [options.now]
 * @param {{ warn: Function }} [options.logger]
 * @returns {Promise<{ entries: Array<{
 *     path: string, kind: string, mediaType: string, document: object
 * }>, format: string }>}
 */
export async function buildGenericActivityEntries({
    userId,
    dbQuery = poolQuery,
    now = () => new Date(),
    logger = console,
} = {}) {
    const { teacherId, exportedAt } = exportContextOf({ userId, now });
    const sessions = await dbQuery(ACTIVITY_SESSIONS_SQL, [teacherId]);
    const generic = await readGenericActivityDocuments({
        dbQuery, sessions: sessions.filter(usesGenericModel), exportedAt,
    });
    const legacy = await readLegacyActivityDocuments({
        dbQuery,
        sessions: sessions.filter(session => !usesGenericModel(session)),
        exportedAt,
        logger,
    });

    const documents = sessions
        .map((session) => {
            const sessionId = toLocalId(session.id);
            return generic.get(sessionId) ?? legacy.get(sessionId);
        })
        .filter(Boolean);
    return { entries: toActivityEntries(documents), format: activityFormatOf(documents) };
}
