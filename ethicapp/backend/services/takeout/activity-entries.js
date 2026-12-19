import { poolQuery } from "../external-service-jobs.service.js";
import {
    buildActivityDocument,
    designTypeOf,
    DESIGN_TYPE,
    groupBy,
    toIsoDateTime,
    toLocalId,
} from "./activity-document.js";
import {
    ACTIVITY_SESSIONS_SQL,
    AI_SERVICE_RESULTS_SQL,
    GROUPS_SQL,
    MEDIATION_DECISIONS_SQL,
    PARTICIPANTS_SQL,
    PHASES_SQL,
    RANKING_CHAT_SQL,
    RANKING_ITEMS_SQL,
    RANKING_RESPONSES_SQL,
    SEMANTIC_DIFFERENTIAL_CHAT_SQL,
    SEMANTIC_DIFFERENTIAL_ITEMS_SQL,
    SEMANTIC_DIFFERENTIAL_RESPONSES_SQL,
} from "./activity-queries.js";

/**
 * The activity entries of a teacher's takeout package (#1301, epic #1296).
 *
 * Builder contract, shared with the case and design builders (#1300); the
 * package assembly (#1302) writes each entry to the zip and lists it in the
 * manifest:
 *
 *     buildActivityEntries({ userId, dbQuery?, now?, logger? })
 *         => Promise<{ entries: Array<{ path, kind, mediaType, document }> }>
 *
 * - One entry per activity of the teacher: each session the teacher created
 *   (`sessions.creator = userId`) that was launched (has an `activity` row),
 *   finished or not, archived or not. A session's latest `activity` row
 *   names its design. A session created but never launched has no design and
 *   no phase, and is left out, as the activities list leaves it out.
 * - Entries are in session id order, which is creation order. `path` is
 *   `activities/<n>/activity.json`, `n` the position from 1; the session id
 *   stays out of the path (canonical-schemas/takeout/README.md).
 * - `kind` is `activity_document` and `mediaType` `application/json`.
 * - `document` is a plain object, valid against
 *   canonical-schemas/takeout/ethicapp-activity-export-v1.schema.json. The
 *   assembly serializes it.
 * - Nothing is written: no file, no zip, no database row. Only stored data is
 *   read: no AI service is called, and `raw_payload` is never exported
 *   (#1296, review decision 6 as amended during wave 1). No participant
 *   email and no device is read.
 * - A session whose design type cannot be told (neither its design's `type`
 *   nor `sessions.type` names one) is left out with a warning naming its id.
 *
 * The reads are a fixed number of statements for the whole teacher
 * (activity-queries.js), not a number per activity.
 */

export const ACTIVITY_ENTRY_KIND = "activity_document";
export const ACTIVITY_ENTRY_MEDIA_TYPE = "application/json";

/**
 * The package path of the activity at `position` (from 1).
 * @param {number} position
 * @returns {string}
 */
export function activityEntryPath(position) {
    if (!Number.isSafeInteger(position) || position < 1) {
        throw new RangeError("An activity position is a positive integer.");
    }
    return `activities/${position}/activity.json`;
}

const ITEMS_SQL = Object.freeze({
    [DESIGN_TYPE.SEMANTIC_DIFFERENTIAL]: SEMANTIC_DIFFERENTIAL_ITEMS_SQL,
    [DESIGN_TYPE.RANKING]:               RANKING_ITEMS_SQL,
});

const RESPONSES_SQL = Object.freeze({
    [DESIGN_TYPE.SEMANTIC_DIFFERENTIAL]: SEMANTIC_DIFFERENTIAL_RESPONSES_SQL,
    [DESIGN_TYPE.RANKING]:               RANKING_RESPONSES_SQL,
});

const CHAT_SQL = Object.freeze({
    [DESIGN_TYPE.SEMANTIC_DIFFERENTIAL]: SEMANTIC_DIFFERENTIAL_CHAT_SQL,
    [DESIGN_TYPE.RANKING]:               RANKING_CHAT_SQL,
});

function bySession(rows) {
    return groupBy(rows, row => toLocalId(row.session_id));
}

/**
 * Reads the rows of the given sessions, each statement once, and groups them
 * by session. Items, responses and chat messages are read from the tables of
 * each session's design type only.
 */
async function readSessionRows(dbQuery, sessionIds, sessionsByType) {
    const params = [sessionIds];
    const typed = async (sqlByType) => {
        const rows = [];
        for (const [designType, ids] of sessionsByType) {
            if (ids.length > 0) {
                rows.push(...await dbQuery(sqlByType[designType], [ids]));
            }
        }
        return bySession(rows);
    };

    return {
        phases:             bySession(await dbQuery(PHASES_SQL, params)),
        items:              await typed(ITEMS_SQL),
        groups:             bySession(await dbQuery(GROUPS_SQL, params)),
        participants:       bySession(await dbQuery(PARTICIPANTS_SQL, params)),
        responses:          await typed(RESPONSES_SQL),
        chatMessages:       await typed(CHAT_SQL),
        aiServiceResults:   bySession(await dbQuery(AI_SERVICE_RESULTS_SQL, params)),
        mediationDecisions: bySession(await dbQuery(MEDIATION_DECISIONS_SQL, params)),
    };
}

/**
 * @param {Object} options
 * @param {number} options.userId - The teacher whose activities are exported.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 *     Runs one statement and resolves to its rows; by default the backend's
 *     pool, as the takeout request store uses.
 * @param {() => (Date|number|string)} [options.now] - The time of the package,
 *     written as each document's `exportedAt`.
 * @param {{ warn: Function }} [options.logger]
 * @returns {Promise<{ entries: Array<{
 *     path: string, kind: string, mediaType: string, document: object
 * }> }>}
 */
export async function buildActivityEntries({
    userId,
    dbQuery = poolQuery,
    now = () => new Date(),
    logger = console,
} = {}) {
    const teacherId = toLocalId(userId);
    if (teacherId === null) {
        throw new TypeError("buildActivityEntries needs the teacher's user id.");
    }
    const exportedAt = toIsoDateTime(now());
    if (exportedAt === null) {
        throw new TypeError("buildActivityEntries needs a valid time for exportedAt.");
    }

    const sessions = [];
    const sessionsByType = new Map(Object.values(DESIGN_TYPE).map(type => [type, []]));
    for (const session of await dbQuery(ACTIVITY_SESSIONS_SQL, [teacherId])) {
        const sessionId = toLocalId(session.id);
        const designType = designTypeOf(session);
        if (sessionId === null || designType === null) {
            logger.warn(
                `[takeout] Activity of session ${session.id} left out: unknown design type.`
            );
            continue;
        }
        sessions.push({ session, sessionId, designType });
        sessionsByType.get(designType).push(sessionId);
    }
    if (sessions.length === 0) {
        return { entries: [] };
    }

    const rows = await readSessionRows(
        dbQuery,
        sessions.map(({ sessionId }) => sessionId),
        sessionsByType
    );
    const rowsOf = (map, sessionId) => map.get(sessionId) ?? [];

    const entries = sessions.map(({ session, sessionId, designType }, index) => ({
        path:      activityEntryPath(index + 1),
        kind:      ACTIVITY_ENTRY_KIND,
        mediaType: ACTIVITY_ENTRY_MEDIA_TYPE,
        document:  buildActivityDocument({
            session,
            designType,
            phases:             rowsOf(rows.phases, sessionId),
            items:              rowsOf(rows.items, sessionId),
            groups:             rowsOf(rows.groups, sessionId),
            participants:       rowsOf(rows.participants, sessionId),
            responses:          rowsOf(rows.responses, sessionId),
            chatMessages:       rowsOf(rows.chatMessages, sessionId),
            aiServiceResults:   rowsOf(rows.aiServiceResults, sessionId),
            mediationDecisions: rowsOf(rows.mediationDecisions, sessionId),
        }, exportedAt),
    }));
    return { entries };
}
