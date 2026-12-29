// The rows of a started phase's response table in the teacher's activity
// dashboard (#1378, epic #1364), from the generic model's APIs:
//
// - the phase's items, as helpers/dashboard-item-views.js `phaseItems()`
//   gives them from the descriptor;
// - its responses, the latest iteration per item instance and participant
//   (GET /activities/:session_id/responses): `{ itemInstanceId, itemKey,
//   userId, groupId, body, iteration, submittedAt }`;
// - the session's users (GET /sessions/:id/users);
// - in a team phase, its groups (GET /phases/:id/groups) and the messages per
//   chat room and author (GET /phases/:id/message_count): `{ chatRoomId,
//   phaseId, groupId, userId, messageCount }`, an agent's messages under
//   `userId` null. A group has one chat per phase (its room), and a room's
//   group is the one the phase's `chatRooms` name (`{ chatRoomId, groupId,
//   closed }`, in the descriptor and GET /activities/:session_id/phases), or
//   else the count's own `groupId`.
//
// A participant's row is `{ userId, userName, totalChatCount, r<n>,
// commentR<n> }`, where `<n>` is an item's column number and `r<n>` is null
// until the participant answers it. Only items whose type the dashboard can
// show get an `r<n>`, so an unavailable item never counts as unanswered. In a
// team phase each row also has `groupId`, `groupNumber` and `groupLetter`,
// and each group gets a summary row after its members (`groupStatistics:
// true`) with the messages of its room, `totalChatCount`, and its figures
// per item (helpers/group-phase-statistics.js).


import { itemAnswer } from "../itemViews/dashboardItemViews.js";
import { addGroupItemStatistics } from "../itemViews/groupPhaseStatistics.js";

function positiveId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

// The messages of each author (by user id) and of each group (by group id,
// every author of its room: members, the teacher and AI agents). A count's
// room gives its group through `chatRooms`.
export function chatMessageTotals(chatMessageCount, chatRooms = []) {
    const roomGroups = new Map((Array.isArray(chatRooms) ? chatRooms : [])
        .filter(room => positiveId(room?.chatRoomId) !== null && positiveId(room?.groupId) !== null)
        .map(room => [positiveId(room.chatRoomId), positiveId(room.groupId)]));
    const byUser = new Map();
    const byGroup = new Map();
    (Array.isArray(chatMessageCount) ? chatMessageCount : []).forEach(count => {
        const messages = Number(count?.messageCount) || 0;
        const userId = positiveId(count?.userId);
        const groupId = roomGroups.get(positiveId(count?.chatRoomId)) ?? positiveId(count?.groupId);
        if (userId !== null) {
            byUser.set(userId, (byUser.get(userId) ?? 0) + messages);
        }
        if (groupId !== null) {
            byGroup.set(groupId, (byGroup.get(groupId) ?? 0) + messages);
        }
    });
    return { byUser, byGroup };
}

/**
 * The participants' rows of a phase.
 *
 * @param {Array<Object>} items phaseItems() of the phase.
 * @param {Array<Object>} responses The phase's responses.
 * @param {Array<Object>} users The session's users; only students (`A`) get
 *     a row, and a participant who answered gets one even when not listed.
 * @param {Array<Object>|null} chatMessageCount Null in a phase without chat.
 * @param {Array<Object>|null} [existingData] The phase's previous rows, which
 *     keep their place and are updated.
 * @returns {Array<Object>}
 */
export function joinPhaseData(items, responses, users, chatMessageCount, existingData = null) {
    const columns = (Array.isArray(items) ? items : []).filter(item => item.available);
    const answers = Array.isArray(responses) ? responses : [];
    const { byUser } = chatMessageTotals(chatMessageCount);

    const usersMap = new Map();
    const addUser = (userId, userName) => {
        if (userId !== null && !usersMap.has(userId)) {
            usersMap.set(userId, { userId, userName });
        }
    };
    (Array.isArray(users) ? users : [])
        .filter(user => user?.role === "A")
        .forEach(user => addUser(positiveId(user.id), user.name));
    // A participant who answered stays visible when they are no longer in
    // the users list.
    answers.forEach(response => {
        const userId = positiveId(response?.userId);
        addUser(userId, `User ${userId}`);
    });

    usersMap.forEach(user => {
        columns.forEach(column => {
            user[`r${column.number}`] = null;
            user[`commentR${column.number}`] = null;
        });
        user.totalChatCount = byUser.get(user.userId) ?? 0;
    });

    columns.forEach(column => {
        answers
            .filter(response => Number(response?.itemInstanceId) === column.itemInstanceId)
            .forEach(response => {
                const user = usersMap.get(positiveId(response.userId));
                if (user) {
                    const { value, comment } = itemAnswer(column, response);
                    user[`r${column.number}`] = value;
                    user[`commentR${column.number}`] = comment;
                }
            });
    });

    if (!Array.isArray(existingData)) {
        return [...usersMap.values()];
    }

    // The previous rows keep their place and take the new values.
    const merged = new Map();
    existingData
        .filter(row => row && !row.groupStatistics && positiveId(row.userId) !== null)
        .forEach(row => merged.set(Number(row.userId), row));
    usersMap.forEach((user, userId) => {
        if (merged.has(userId)) {
            Object.assign(merged.get(userId), user);
        } else {
            merged.set(userId, user);
        }
    });
    return [...merged.values()];
}

/**
 * Each participant's group in the phase (GET /phases/:id/groups): its id,
 * number and the member's letter (`anon_mask`, which the dashboard shows
 * while names are hidden, #897). The rows come back ordered by group, then
 * by name; participants without a group go last.
 */
export function addParticipantGroupInfo(phaseData, groups) {
    const participantGroupMap = (Array.isArray(groups) ? groups : []).reduce((map, group) => {
        const letters = (group.members || []).reduce((acc, member) => {
            acc[member.id] = member.anon_mask ?? null;
            return acc;
        }, {});
        (group.participants || []).forEach(participantId => {
            map[participantId] = {
                groupId:     group.id,
                groupNumber: group.number,
                groupLetter: letters[participantId] ?? null,
            };
        });
        return map;
    }, {});

    const updatedUsers = phaseData.map(user => {
        const groupInfo = participantGroupMap[user.userId]
            || { groupId: null, groupNumber: null, groupLetter: null };
        return {
            ...user,
            groupId:     groupInfo.groupId,
            groupNumber: groupInfo.groupNumber,
            groupLetter: groupInfo.groupLetter,
        };
    });

    return updatedUsers.sort((a, b) => {
        if (a.groupNumber === null && b.groupNumber !== null) return 1;
        if (b.groupNumber === null && a.groupNumber !== null) return -1;
        if (a.groupNumber !== b.groupNumber) return a.groupNumber - b.groupNumber;
        return a.userName.localeCompare(b.userName);
    });
}

/**
 * A summary row after each group's members: its name and the messages of its
 * room in the phase, every author's. Summary rows from a previous build are
 * replaced, so the totals never add up twice.
 *
 * @param {Array<Object>} data The phase's rows, with their groups.
 * @param {(key: string) => string} translator
 * @param {Array<Object>|null} [chatMessageCount]
 * @param {Array<Object>} [chatRooms] The phase's `chatRooms`.
 */
export function updateGroupStatistics(data, translator, chatMessageCount = null, chatRooms = []) {
    const { byGroup } = chatMessageTotals(chatMessageCount, chatRooms);
    const filteredData = data.filter(user => !user.groupStatistics);

    // Groups in the order their id first appears.
    const usersByGroup = new Map();
    filteredData.forEach(user => {
        if (!usersByGroup.has(user.groupId)) {
            usersByGroup.set(user.groupId, []);
        }
        usersByGroup.get(user.groupId).push(user);
    });
    const groupedData = Array.from(usersByGroup, ([groupId, users]) => ({ groupId, users }));

    return groupedData.flatMap(({ groupId, users }) => {
        if (groupId === null || groupId === undefined) {
            return users;
        }
        const groupNumber = users[0].groupNumber;
        return [...users, {
            groupStatistics: true,
            groupId,
            groupName:       `${translator("group_label")} ${groupNumber}`,
            groupNumber,
            totalChatCount:  byGroup.get(Number(groupId)) ?? 0,
        }];
    });
}

/**
 * A started phase's rows: the participants' answers and messages and, in a
 * team phase, their groups and each group's summary row with its figures.
 *
 * @param {Object} args
 * @param {Object} args.descriptor The phase's descriptor (`mode`, `chatRooms`).
 * @param {Array<Object>} args.items phaseItems() of the phase.
 * @param {Array<Object>} args.responses
 * @param {Array<Object>} args.users
 * @param {Array<Object>|null} args.groups Null outside a team phase.
 * @param {Array<Object>|null} args.chatMessageCount
 * @param {(key: string) => string} args.translate
 * @param {Array<Object>|null} [args.previousState]
 * @returns {Array<Object>}
 */
export function buildPhaseState({
    descriptor, items, responses, users, groups, chatMessageCount, translate,
    previousState = null,
}) {
    let state = joinPhaseData(items, responses, users, chatMessageCount, previousState);
    if (descriptor?.mode === "team") {
        state = addParticipantGroupInfo(state, groups || []);
        state = updateGroupStatistics(state, translate, chatMessageCount,
            descriptor.chatRooms);
        addGroupItemStatistics(state, items);
    }
    return state;
}
