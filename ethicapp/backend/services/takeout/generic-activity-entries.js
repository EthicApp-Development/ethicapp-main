import { poolQuery } from "../external-service-jobs.service.js";
import { toLocalId } from "./activity-document-common.js";
import {
    bySession,
    exportContextOf,
    rowsOf,
    toActivityEntries,
} from "./activity-entries.js";
import {
    ACTIVITY_SESSIONS_SQL,
    GROUPS_SQL,
    PARTICIPANTS_SQL,
    PHASES_SQL,
} from "./activity-queries.js";
import { buildGenericActivityDocument } from "./generic-activity-document.js";
import {
    AI_SERVICE_RESULTS_SQL,
    CHAT_MESSAGES_SQL,
    CHAT_ROOMS_SQL,
    ITEM_INSTANCE_REVISIONS_SQL,
    ITEM_INSTANCES_SQL,
    MEDIATION_DECISION_MESSAGES_SQL,
    MEDIATION_DECISIONS_SQL,
    PHASE_RESTARTS_SQL,
    RESPONSES_SQL,
} from "./generic-activity-queries.js";

/**
 * The activity entries of a teacher's takeout package on the generic item
 * model (#1379, epic #1364): the activity exporter the package builder uses
 * (activity-exporter.js). Its contract is activity-entries.js's: every
 * activity of the teacher, as an `ethicapp-activity-export/v2` document.
 * Every activity has a design snapshot and one activity row per session
 * (V57), so there is no other format to choose.
 *
 * The reads are a fixed number of statements for the whole teacher,
 * whatever the number of activities.
 */

async function readGenericSessionRows(dbQuery, sessionIds) {
    const read = async sql => bySession(await dbQuery(sql, [sessionIds]));
    return {
        phases:                    await read(PHASES_SQL),
        groups:                    await read(GROUPS_SQL),
        participants:              await read(PARTICIPANTS_SQL),
        itemInstances:             await read(ITEM_INSTANCES_SQL),
        itemInstanceRevisions:     await read(ITEM_INSTANCE_REVISIONS_SQL),
        phaseRestarts:             await read(PHASE_RESTARTS_SQL),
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
            itemInstanceRevisions:     rowsOf(rows.itemInstanceRevisions, sessionId),
            phaseRestarts:             rowsOf(rows.phaseRestarts, sessionId),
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
 * @param {Object} options
 * @param {number} options.userId - The teacher whose activities are exported.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 *     Runs one statement and resolves to its rows; by default the backend's
 *     pool, as the takeout request store uses.
 * @param {() => (Date|number|string)} [options.now] - The time of the package,
 *     written as each document's `exportedAt`.
 * @returns {Promise<{ entries: Array<{
 *     path: string, kind: string, mediaType: string, document: object
 * }> }>}
 */
export async function buildGenericActivityEntries({
    userId,
    dbQuery = poolQuery,
    now = () => new Date(),
} = {}) {
    const { teacherId, exportedAt } = exportContextOf({ userId, now });
    const sessions = await dbQuery(ACTIVITY_SESSIONS_SQL, [teacherId]);
    const documents = await readGenericActivityDocuments({ dbQuery, sessions, exportedAt });
    return {
        entries: toActivityEntries(sessions
            .map(session => documents.get(toLocalId(session.id)))
            .filter(Boolean)),
    };
}
