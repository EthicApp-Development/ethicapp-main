import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import redisClient from "../db/redis.js";
import { peerOfResponse, previousGroupResponsesForStudent } from "./peer-names.js";
import { phaseInstructions } from "../../common/modules/text-content-types.js";
import {
    designPhaseByNumber,
    getActivityDesign,
    getActivityDesignByPhaseId,
} from "./activity-design.js";
import externalServicesRegistry from "../services/external-services.service.js";
import { getParticipantOpenRoom } from "./chat-rooms.js";
import {
    STUDENT_ACTIVITY_DESCRIPTOR_SQL,
    getCachedStudentActivityDescriptorWith,
    invalidateStudentActivityDescriptorWith,
    studentUsableServices,
} from "./student-activity-descriptor.js";
import { previousPhaseTakesAnswers } from "./student-response-policy.js";
import {
    STUDENT_ACTIVITY_GROUPS_TTL_SECONDS,
    STUDENT_ACTIVITY_PHASES_TTL_SECONDS,
    STUDENT_PHASE_CONTENT_TTL_SECONDS,
    invalidatePhaseContentCachesWith,
    invalidatePhaseStartCachesWith,
    readPhaseContentGenerationWith,
    studentActivityGroupsCacheKey,
    studentActivityPeerResponsesCacheKey,
    studentActivityPhasesCacheKey,
    studentActivityResponsesCacheKey,
    studentActivityTasksCacheKey,
    studentPhaseTasksCacheKey,
    studentPreviousGroupResponsesCacheKey,
} from "./student-phase-state-cache.js";
import {
    PHASES_ITEM_INSTANCES_BY_NUMBER_SQL,
    PHASES_LATEST_RESPONSES_BY_NUMBER_SQL,
    PHASE_ITEM_INSTANCES_SQL,
    SESSION_ITEM_INSTANCES_SQL,
    SESSION_LATEST_RESPONSES_SQL,
    SESSION_PEER_LATEST_RESPONSES_SQL,
    byPhaseNumber,
    peerStudentResponse,
    previousGroupPhases,
    previousResponsePhaseNumbers,
    studentResponse,
    studentTask,
} from "./student-item-state.js";

// The state a student's app loads (full_state and current_phase_state,
// controllers/activities/activities-student.js): tasks are the item instances
// of each phase and responses the latest iteration of the student's
// responses to them (#1372, helpers/student-item-state.js). No reader here
// depends on the design's type.

// The cached parts below are kept for five minutes. Their keys end in `v3`:
// the entries cached before #1372 hold v1 tasks and responses. Those that
// hold item instances or responses are keyed by the session's content
// generation too, read before the database (helpers/student-phase-state-cache.js,
// #1430), so that a phase restart or a correction leaves none of them
// readable.
const STATE_PART_TTL_SECONDS = STUDENT_PHASE_CONTENT_TTL_SECONDS;

/**
 * The id of the open chat room of the participant's group in a phase with
 * chat (#1377), or null: a phase without chat, a participant without a group
 * there, or a group whose room is not open. The student app reads and posts
 * the group's chat through GET and POST /chat_rooms/:id/messages with it.
 * Not cached: phase start opens the rooms, and a restart closes them.
 *
 * @param {{ id: number, features?: { chat?: boolean } }} phase
 * @param {number} userId
 * @param {{ getRoom?: typeof getParticipantOpenRoom }} [dependencies]
 * @returns {Promise<number|null>}
 */
export async function participantChatRoomId(phase, userId,
    { getRoom = getParticipantOpenRoom } = {}) {
    if (phase?.features?.chat !== true) {
        return null;
    }
    const room = await getRoom(phase.id, userId);
    return room?.id ?? null;
}

/**
 * Sets `chatRoomId` on each phase (participantChatRoomId()). Phases are
 * changed in place, as the other parts of full_state are set.
 *
 * @param {Array<Object>} phases
 * @param {number} userId
 * @param {{ getRoom?: typeof getParticipantOpenRoom }} [dependencies]
 * @returns {Promise<Array<Object>>} The same phases.
 */
export async function withParticipantChatRooms(phases, userId, dependencies = {}) {
    await Promise.all(phases.map(async (phase) => {
        phase.chatRoomId = await participantChatRoomId(phase, userId, dependencies);
    }));
    return phases;
}

/**
 * The state of the phase `phaseId` for current_phase_state: its features,
 * its tasks, no responses yet, and the open chat room of the
 * participant's group (`chatRoomId`, #1377).
 * @param {number} phaseId
 * @param {{ userId?: number }} [participant] - The student asking.
 * @param {{ getRoom?: typeof getParticipantOpenRoom }} [dependencies]
 * @returns {Promise<{phase: Object}|null>} null when the phase or its
 *          activity's design cannot be read.
 */
export const buildInitialPhaseState = async function (phaseId, { userId } = {}, dependencies = {}) {
    try {
        const located = await getActivityDesignByPhaseId(phaseId);
        const phaseDesign = designPhaseByNumber(located?.design, located?.number);
        if (!located || !phaseDesign) {
            console.error(`[buildInitialPhaseState] No design phase for phase ${phaseId}.`);
            return null;
        }

        const { tasks } = await getCachedPhaseTasks(phaseId, false,
            { sessionId: located.sessionId });
        const features = {
            chat:              phaseDesign.chat,
            anonymity:         phaseDesign.anonymous,
            previousResponses: previousResponsePhaseNumbers(located.design, phaseDesign),
        };

        return {
            phase: {
                id:            phaseId,
                number:        located.number,
                ...phaseInstructions(phaseDesign, phaseDesign?.question),
                features,
                tasks,
                responses:     [],
                peerResponses: [],
                group:         [],
                chatRoomId:    await participantChatRoomId({ id: phaseId, features }, userId,
                    dependencies),
            }
        };
    } catch (error) {
        console.error("[buildInitialPhaseState] Error building initial phase state:", error);
        throw error; // Re-throw the error for higher-level handling if necessary
    }
};

export async function getCachedStudentActivityDescriptor(sessionId, invalidate = false) {
    if (!sessionId || isNaN(Number(sessionId))) {
        throw new Error("Invalid sessionId");
    }

    return getCachedStudentActivityDescriptorWith(
        { redis: redisClient, load: getStudentActivityDescriptor },
        sessionId,
        invalidate
    );
}

export async function invalidateCachedStudentActivityDescriptor(sessionId) {
    await invalidateStudentActivityDescriptorWith(redisClient, sessionId);
}

// A phase start changes the current phase and the list of phases (#1176).
export async function invalidateCachedStudentPhaseState(sessionId) {
    await invalidatePhaseStartCachesWith(redisClient, sessionId);
}

/**
 * A phase restart and an item correction (epic #1414) change the item
 * instances of a phase that keeps its id and number: replaces the session's
 * content generation, so that no cached part of the session that holds item
 * instances or responses is read any more, and drops the descriptor and the
 * phase list (helpers/student-phase-state-cache.js,
 * invalidatePhaseContentCachesWith(), #1430).
 *
 * @param {number} sessionId
 * @param {{ phaseIds?: number[] }} [options] The phases the caller changed.
 *     Kept for the callers (wave 4 contract 22); the generation covers every
 *     phase of the session.
 * @param {{ redis?: Object }} [dependencies]
 * @returns {Promise<void>}
 */
export async function invalidateCachedStudentPhaseContent(
    // eslint-disable-next-line no-unused-vars -- kept for the callers (contract 22)
    sessionId, options = {}, { redis = redisClient } = {}
) {
    await invalidatePhaseContentCachesWith(redis, sessionId);
}

export async function getStudentActivityDescriptor(sessionId) {
    if (!sessionId || isNaN(Number(sessionId))) {
        console.error("Invalid sessionId:", sessionId);
        return { descriptor: {} };
    }

    try {
        const descriptorResult = await rpg2.execSQL({
            dbcon:     config.dbconnString,
            sql:       STUDENT_ACTIVITY_DESCRIPTOR_SQL,
            sqlParams: [rpg2.param("plain", Number(sessionId))], // Correct usage of rpg2.param
        });

        if (descriptorResult.length === 0) {
            console.warn(`No descriptor found for sessionId ${sessionId}.`);
            return { descriptor: {} };
        }

        const {
            description, 
            design, 
            currentphasenumber: currentPhaseNumber,
            currentphaseid: currentPhaseId
        } = descriptorResult[0];

        return {
            descriptor: {
                description,
                design,
                externalServices: {
                    services: await studentUsableServices(
                        descriptorResult[0],
                        sessionId,
                        externalServicesRegistry
                    ),
                },
                currentPhaseNumber,
                currentPhaseId
            },
        };
    } catch (error) {
        console.error(
            `Unable to load the activity descriptor for sessionId ${sessionId}:`,
            error
        );
        return { descriptor: {} };
    }
}

/**
 * Wrapper function to get student activity phases with Redis caching.
 * @param {number} sessionId - The session ID.
 * @returns {Promise<Object>} An object containing the phases.
 */
export async function getCachedStudentActivityPhases(sessionId, invalidate = false) {
    if (!sessionId || isNaN(Number(sessionId))) {
        console.error("Invalid sessionId:", sessionId);
        return { phases: [] };
    }

    const cacheKey = studentActivityPhasesCacheKey(sessionId);

    try {
        // Handle cache invalidation
        if (invalidate) {
            console.debug(`Invalidating cache for sessionId: ${sessionId}`);
            await redisClient.del(cacheKey);
        } else {
            // Check Redis cache
            const cachedData = await redisClient.get(cacheKey);
            if (cachedData) {
                console.debug(`Cache hit for sessionId: ${sessionId}`);
                return JSON.parse(cachedData);
            }
        }

        // Cache miss or invalidation: Fetch from database
        console.debug(`Cache miss for sessionId: ${sessionId}, querying database.`);
        const { phases } = await getStudentActivityPhases(sessionId);

        // Cache the result
        if (phases) {
            await redisClient.set(cacheKey, JSON.stringify({ phases }), "EX",
                STUDENT_ACTIVITY_PHASES_TTL_SECONDS);
        }

        return { phases };
    } catch (error) {
        console.error(`Error in getCachedStudentActivityPhases for sessionId ${sessionId}:`, error);
        // Fallback to database if cache operation fails
        return await getStudentActivityPhases(sessionId);
    }
}

export async function getStudentActivityPhases(sessionId) {
    if (!sessionId || isNaN(Number(sessionId))) {
        console.error("Invalid sessionId:", sessionId);
        return { phases: [] };
    }

    try {
        // The design the activity runs: its snapshot (#1368).
        const design = await getActivityDesign(sessionId);
        const designPhases = Array.isArray(design?.phases) ? design.phases : [];

        // Query to get the phases
        const phasesQuery = `
            SELECT
                st.id,
                st.number, 
                st.type AS mode, 
                st.anon, 
                st.chat,
                st.question AS instructions
            FROM 
                stages st
            WHERE 
                st.sesid = $1;
        `;

        const phasesResult = await rpg2.execSQL({
            dbcon:     config.dbconnString,
            sql:       phasesQuery,
            sqlParams: [rpg2.param("plain", Number(sessionId))],
        });

        // Transform phases into the desired format
        const phases = phasesResult.map(phase => {
            const phaseDesign = designPhases[Number(phase.number) - 1] || {};

            return {
                id:       phase.id,
                number:   phase.number,
                ...phaseInstructions(phaseDesign, phase.instructions),
                features: {
                    mode:              phase.mode,
                    chat:              phase.chat,
                    anonymity:         phase.anon,
                    // By phase number; a v2 design names them by key.
                    previousResponses: previousResponsePhaseNumbers(design, phaseDesign),
                },
                tasks:         [], // Placeholder: Add query to retrieve tasks
                responses:     [], // Placeholder: Add query to retrieve responses
                peerResponses: [], // Placeholder: Add query to retrieve peer responses
                group:         {}, // Placeholder: Add query to retrieve group info
            };
        });

        return { phases };
    } catch (error) {
        console.error(`Unable to load the phases for sessionId ${sessionId}:`, error);
        return { phases: [] };
    }
}

/**
 * Wrapper function to cache the result of getStudentActivityGroups.
 * @param {number} sessionId - The session ID.
 * @param {number} userId - The user ID.
 * @param {Array} phases - The phases to integrate group data into.
 * @returns {Promise<Array>} The updated phases with group data.
 */
export async function getCachedStudentActivityGroups(sessionId, userId, phases, invalidate = false) {
    if (!sessionId || isNaN(Number(sessionId)) || !userId || isNaN(Number(userId))) {
        console.error("Invalid sessionId or userId:", { sessionId, userId });
        return phases;
    }

    const cacheKey = studentActivityGroupsCacheKey(sessionId, userId,
        phases.map(phase => phase.number));

    try {
        // Handle cache invalidation
        if (invalidate) {
            console.debug(`Invalidating cache for groups: sessionId=${sessionId}, userId=${userId}`);
            await redisClient.del(cacheKey);
        } else {
            // Check Redis cache
            const cachedData = await redisClient.get(cacheKey);
            if (cachedData) {
                console.debug(`Cache hit for groups: sessionId=${sessionId}, userId=${userId}`);
                const cachedGroups = JSON.parse(cachedData);

                // Attach cached group data to the corresponding phases
                phases.forEach(phase => {
                    const phaseNumber = phase.number;
                    phase.group = cachedGroups[phaseNumber] || { groupId: null, peers: [] };
                });

                return phases;
            }
        }

        // Cache miss or invalidation: Call the original function
        console.debug(`Cache miss for groups: sessionId=${sessionId}, userId=${userId}`);
        const updatedPhases = await getStudentActivityGroups(sessionId, userId, phases);

        // Extract group data from updated phases and cache it
        const groupsByPhase = {};
        updatedPhases.forEach(phase => {
            if (phase.group) {
                groupsByPhase[phase.number] = phase.group;
            }
        });

        // Cache the result in Redis
        await redisClient.set(cacheKey, JSON.stringify(groupsByPhase), "EX",
            STUDENT_ACTIVITY_GROUPS_TTL_SECONDS);

        return updatedPhases;
    } catch (error) {
        console.error(`Error in getCachedStudentActivityGroups: sessionId=${sessionId}, userId=${userId}`, error);
        return phases;
    }
}

export async function getStudentActivityGroups(sessionId, userId, phases) {
    if (!sessionId || isNaN(Number(sessionId)) || !userId || isNaN(Number(userId))) {
        console.error("Invalid sessionId or userId:", { sessionId, userId });
        return phases;
    }

    try {
        const groupsQuery = `
            SELECT 
                st.number AS phase_number,
                t.id AS group_id,
                u.id AS user_id,
                u.name AS user_name,
                tu.anon_mask AS anonymity_mask
            FROM 
                teamusers tu
            JOIN 
                users u ON tu.uid = u.id
            JOIN 
                teams t ON tu.tmid = t.id
            JOIN 
                stages st ON t.stageid = st.id
            WHERE 
                st.sesid = $1 AND u.id = $2
            ORDER BY 
                st.number, t.id, u.id;
        `;

        const groupsResult = await rpg2.execSQL({
            dbcon:     config.dbconnString,
            sql:       groupsQuery,
            sqlParams: [
                rpg2.param("plain", Number(sessionId)),
                rpg2.param("plain", Number(userId))
            ],
        });

        const groupsByPhase = {};
        groupsResult.forEach(row => {
            if (!groupsByPhase[row.phase_number]) {
                groupsByPhase[row.phase_number] = [];
            }

            let group = groupsByPhase[row.phase_number].find(g => g.groupId === row.group_id);
            if (!group) {
                group = { groupId: row.group_id, peers: [] };
                groupsByPhase[row.phase_number].push(group);
            }

            group.peers.push({
                id:       row.user_id,
                name:     row.user_name,
                anonMask: row.anonymity_mask,
            });
        });

        // Integrate group data into phases
        phases.forEach(phase => {
            const phaseNumber = phase.number;
            phase.group = groupsByPhase[phaseNumber] || { groupId: null, peers: [] };
        });

        return phases;
    } catch (error) {
        console.error("Failed to gather groups and integrate them into the phases:", error);
        return phases;
    }
}

async function queryRows(sql, params) {
    return rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql,
        sqlParams: params.map(value => rpg2.param("plain", value)),
    });
}

function phaseNumbersOf(phases) {
    return phases.map(phase => Number(phase.number));
}

// The session's content generation (helpers/student-phase-state-cache.js),
// read before the database.
function contentGeneration(sessionId) {
    return readPhaseContentGenerationWith(redisClient, sessionId);
}

// Reads `cacheKey`, or computes it with `load` and caches it. `invalidate`
// drops the cached copy first.
async function cachedPart(cacheKey, invalidate, load) {
    if (invalidate) {
        await redisClient.del(cacheKey);
    } else {
        const cachedData = await redisClient.get(cacheKey);
        if (cachedData) {
            return JSON.parse(cachedData);
        }
    }
    const value = await load();
    await redisClient.set(cacheKey, JSON.stringify(value), "EX", STATE_PART_TTL_SECONDS);
    return value;
}

/**
 * The session's tasks by phase number: its item instances that are not
 * superseded (helpers/student-item-state.js, studentTask).
 * @param {number} sessionId
 * @returns {Promise<Object<number, Array<Object>>>}
 */
export async function getStudentActivityTasksByPhase(sessionId) {
    const rows = await queryRows(SESSION_ITEM_INSTANCES_SQL, [Number(sessionId)]);
    return byPhaseNumber(rows, studentTask);
}

/**
 * Sets `tasks` on each phase, cached for five minutes per session and list of
 * phases.
 * @param {number} sessionId
 * @param {Array<Object>} phases - Phases with `number`.
 * @param {boolean} [invalidate=false]
 * @returns {Promise<Array<Object>>} The same phases.
 */
export async function getCachedStudentActivityTasks(sessionId, phases, invalidate = false) {
    if (!Array.isArray(phases) || phases.length === 0) {
        return phases;
    }

    try {
        const cacheKey = studentActivityTasksCacheKey(sessionId,
            await contentGeneration(sessionId), phaseNumbersOf(phases));
        const tasksByPhase = await cachedPart(cacheKey, invalidate,
            () => getStudentActivityTasksByPhase(sessionId));
        phases.forEach(phase => {
            phase.tasks = tasksByPhase[phase.number] || [];
        });
    } catch (error) {
        console.error(`Error in getCachedStudentActivityTasks: sessionId=${sessionId}`, error);
        phases.forEach(phase => {
            phase.tasks = [];
        });
    }
    return phases;
}

/**
 * The student's responses by phase number: the latest iteration of their
 * response to each item instance (studentResponse).
 * @param {number} sessionId
 * @param {number} userId
 * @returns {Promise<Object<number, Array<Object>>>}
 */
export async function getStudentActivityResponsesByPhase(sessionId, userId) {
    const rows = await queryRows(SESSION_LATEST_RESPONSES_SQL, [Number(sessionId), Number(userId)]);
    return byPhaseNumber(rows, studentResponse);
}

/**
 * Sets `responses` on each phase, cached for five minutes per session,
 * student and list of phases.
 * @param {number} sessionId
 * @param {number} userId
 * @param {Array<Object>} phases
 * @param {boolean} [invalidate=false]
 * @returns {Promise<Array<Object>>} The same phases.
 */
export async function getCachedStudentActivityResponses(
    sessionId, userId, phases, invalidate = false
) {
    if (!sessionId || isNaN(Number(sessionId)) || !userId || isNaN(Number(userId))) {
        console.error("Invalid sessionId or userId:", { sessionId, userId });
        return phases;
    }

    try {
        const cacheKey = studentActivityResponsesCacheKey(sessionId,
            await contentGeneration(sessionId), userId, phaseNumbersOf(phases));
        const responsesByPhase = await cachedPart(cacheKey, invalidate,
            () => getStudentActivityResponsesByPhase(sessionId, userId));
        phases.forEach(phase => {
            phase.responses = responsesByPhase[phase.number] || [];
        });
    } catch (error) {
        console.error("Error in getCachedStudentActivityResponses:", { sessionId, userId }, error);
        phases.forEach(phase => {
            phase.responses = [];
        });
    }
    return phases;
}

/**
 * The responses of the student's group members by phase number: in each
 * phase where the student has a group, the latest iteration of each other
 * member's response to that phase's item instances. A peer's name is left out
 * in an anonymous phase (#1199).
 * @param {number} sessionId
 * @param {number} userId
 * @returns {Promise<Object<number, Array<Object>>>}
 */
export async function getStudentActivityPeerResponsesByPhase(sessionId, userId) {
    const rows = await queryRows(SESSION_PEER_LATEST_RESPONSES_SQL,
        [Number(sessionId), Number(userId)]);
    return byPhaseNumber(rows, row => peerStudentResponse(row, peerOfResponse(row)));
}

/**
 * Sets `peerResponses` on each phase, cached for five minutes per session and
 * student.
 * @param {number} sessionId
 * @param {number} userId
 * @param {Array<Object>} phases
 * @param {boolean} [invalidate=false]
 * @returns {Promise<Array<Object>>} The same phases.
 */
export async function getCachedStudentActivityPeerResponses(
    sessionId, userId, phases, invalidate = false
) {
    if (!sessionId || isNaN(Number(sessionId)) || !userId || isNaN(Number(userId))) {
        console.error("Invalid sessionId or userId:", { sessionId, userId });
        return phases;
    }

    try {
        const cacheKey = studentActivityPeerResponsesCacheKey(sessionId,
            await contentGeneration(sessionId), userId);
        const peerResponsesByPhase = await cachedPart(cacheKey, invalidate,
            () => getStudentActivityPeerResponsesByPhase(sessionId, userId));
        phases.forEach(phase => {
            phase.peerResponses = peerResponsesByPhase[phase.number] || [];
        });
    } catch (error) {
        console.error("Error in getCachedStudentActivityPeerResponses:", { sessionId, userId }, error);
        phases.forEach(phase => {
            phase.peerResponses = [];
        });
    }
    return phases;
}

function normalizePhaseNumberList(phaseNumbers) {
    if (!Array.isArray(phaseNumbers)) {
        return [];
    }

    return Array.from(new Set(
        phaseNumbers
            .map(number => Number(number))
            .filter(number => Number.isInteger(number) && number > 0)
    )).sort((left, right) => left - right);
}

async function getCurrentPhaseGroupContext(phaseId, userId) {
    const groupRows = await rpg2.execSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT t.id AS team_id,
                   t.stageid AS phase_id,
                   st.sesid AS session_id,
                   st.anon AS phase_anonymous
            FROM teams AS t
            INNER JOIN teamusers AS tu
                ON tu.tmid = t.id
            INNER JOIN stages AS st
                ON st.id = t.stageid
            WHERE t.stageid = $1
              AND tu.uid = $2
            LIMIT 1
        `,
        sqlParams: [
            rpg2.param("plain", Number(phaseId)),
            rpg2.param("plain", Number(userId)),
        ],
    });

    if (groupRows.length === 0) {
        return null;
    }

    const group = groupRows[0];
    const participantRows = await rpg2.execSQL({
        dbcon: config.dbconnString,
        sql:   `
            SELECT tu.uid AS user_id,
                   tu.anon_mask,
                   u.firstname,
                   u.lastname,
                   u.name
            FROM teamusers AS tu
            INNER JOIN users AS u
                ON u.id = tu.uid
            WHERE tu.tmid = $1
            ORDER BY tu.uid
        `,
        sqlParams: [rpg2.param("plain", group.team_id)],
    });

    return {
        groupId:        Number(group.team_id),
        phaseId:        Number(group.phase_id),
        sessionId:      Number(group.session_id),
        phaseAnonymous: Boolean(group.phase_anonymous),
        participants:   participantRows.map(row => ({
            userId:    Number(row.user_id),
            anonMask:  row.anon_mask,
            firstname: row.firstname,
            lastname:  row.lastname,
            name:      row.name,
        })),
    };
}

function buildParticipantLookup(participants, userId) {
    return participants.reduce((acc, participant) => {
        const participantUserId = Number(participant.userId);
        const firstname = typeof participant.firstname === "string" ? participant.firstname.trim() : "";
        const lastname = typeof participant.lastname === "string" ? participant.lastname.trim() : "";
        const fullName = `${firstname} ${lastname}`.trim();

        acc[participantUserId] = {
            userId:   participantUserId,
            name:     fullName || participant.name || `User ${participantUserId}`,
            anonMask: participant.anonMask || "",
            isSelf:   participantUserId === Number(userId),
        };
        return acc;
    }, {});
}

// The cached payload of a group, as its student `userId` sees it: their own
// entries marked, and their peers' names left out in an anonymous phase
// (#1199). The cache keeps the names, so the rule applies to cached and fresh
// payloads alike.
function markPreviousGroupResponsesForUser(responsePayload, userId) {
    const normalizedUserId = Number(userId);

    return previousGroupResponsesForStudent({
        ...responsePayload,
        participants: (responsePayload.participants || []).map(participant => ({
            ...participant,
            isSelf: Number(participant.userId) === normalizedUserId,
        })),
        phases: (responsePayload.phases || []).map(phase => ({
            ...phase,
            tasks: (phase.tasks || []).map(task => ({
                ...task,
                responses: (task.responses || []).map(response => ({
                    ...response,
                    isSelf: Number(response.userId) === normalizedUserId,
                })),
            })),
        })),
    }, normalizedUserId);
}

// $1 session id, $2 phase numbers (integer[]). The session's phases with
// those numbers.
export const PHASES_BY_NUMBER_SQL = `
    SELECT id AS phase_id,
           number AS phase_number
    FROM stages
    WHERE sesid = $1
      AND number = ANY($2::integer[])
    ORDER BY number
`;

// The phases `phaseNumbers` of a session, with their item instances and the
// latest response of each of `participantIds` to each.
async function readPreviousGroupPhases(
    sessionId, phaseNumbers, participantIds, participantsByUserId
) {
    const [phaseRows, itemRows, responseRows] = await Promise.all([
        queryRows(PHASES_BY_NUMBER_SQL, [sessionId, phaseNumbers]),
        queryRows(PHASES_ITEM_INSTANCES_BY_NUMBER_SQL, [sessionId, phaseNumbers]),
        queryRows(PHASES_LATEST_RESPONSES_BY_NUMBER_SQL, [sessionId, phaseNumbers, participantIds]),
    ]);
    return previousGroupPhases(phaseRows, itemRows, responseRows, participantsByUserId);
}

/**
 * The answers of the student's group in phase `phaseId` to the earlier
 * phases `phaseNumbers` (by `stages.number`): the latest iteration of each
 * member's response to each item instance of those phases. Cached for five
 * minutes per phase and group.
 *
 * Nothing is cached while the phase before `phaseId` still takes answers,
 * in the grace window after the deadline runner started `phaseId` (#1114):
 * its students load this view as the phase starts, while drafts sent at the
 * deadline are still arriving, and a cached copy would hide those for five
 * minutes. Each request in the window reads the database.
 */
export async function getCachedPreviousGroupResponses(phaseId, userId, phaseNumbers, invalidate = false) {
    const normalizedPhaseNumbers = normalizePhaseNumberList(phaseNumbers);
    if (!phaseId || isNaN(Number(phaseId)) || !userId || isNaN(Number(userId)) || normalizedPhaseNumbers.length === 0) {
        return {
            phaseAnonymous: false,
            participants:   [],
            phases:         [],
        };
    }

    const groupContext = await getCurrentPhaseGroupContext(phaseId, userId);
    if (!groupContext || groupContext.participants.length === 0) {
        return {
            phaseAnonymous: false,
            participants:   [],
            phases:         [],
        };
    }

    const participantIds = groupContext.participants.map(participant => Number(participant.userId));
    const cacheKey = studentPreviousGroupResponsesCacheKey(
        await contentGeneration(groupContext.sessionId), phaseId, groupContext.groupId,
        normalizedPhaseNumbers);

    if (!invalidate) {
        const cachedData = await redisClient.get(cacheKey);
        if (cachedData) {
            return markPreviousGroupResponsesForUser(JSON.parse(cachedData), userId);
        }
    }

    // Decided before the answers are read, so that answers read inside the
    // window are never cached once it closes.
    const cacheable = !await previousPhaseTakesAnswers(Number(phaseId));
    const participantsByUserId = buildParticipantLookup(groupContext.participants, null);
    const phases = await readPreviousGroupPhases(
        groupContext.sessionId,
        normalizedPhaseNumbers,
        participantIds,
        participantsByUserId
    );

    const responsePayload = {
        groupId:        groupContext.groupId,
        phaseAnonymous: groupContext.phaseAnonymous,
        participants:   Object.values(participantsByUserId),
        phases,
    };

    if (cacheable) {
        await redisClient.set(cacheKey, JSON.stringify(responsePayload), "EX",
            STATE_PART_TTL_SECONDS);
    }
    return markPreviousGroupResponsesForUser(responsePayload, userId);
}

/**
 * The tasks of phase `phaseId`: its item instances that are not superseded,
 * cached for five minutes under the session's content generation.
 * @param {number} phaseId
 * @param {boolean} [invalidate=false]
 * @param {{ sessionId: number }} session The phase's session.
 * @returns {Promise<{tasks: Array<Object>}>} No tasks when they cannot be read.
 */
export async function getCachedPhaseTasks(phaseId, invalidate = false, { sessionId } = {}) {
    if (!phaseId || isNaN(Number(phaseId))) {
        console.error(`Invalid phaseId: ${phaseId}`);
        return { tasks: [] };
    }

    try {
        const cacheKey = studentPhaseTasksCacheKey(await contentGeneration(sessionId), phaseId);
        return await cachedPart(cacheKey, invalidate, async () => {
            const rows = await queryRows(PHASE_ITEM_INSTANCES_SQL, [Number(phaseId)]);
            return { tasks: rows.map(studentTask) };
        });
    } catch (error) {
        console.error(`Error in getCachedPhaseTasks: phaseId=${phaseId}`, error);
        return { tasks: [] };
    }
}
