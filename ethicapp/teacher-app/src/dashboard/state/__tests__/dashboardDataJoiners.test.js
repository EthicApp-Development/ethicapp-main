// The rows of a started phase's response table from the generic model's
// APIs (#1378, epic #1364): the descriptor's item instances, the responses'
// bodies, and the chat counts per room. No legacy field (`did`, `sel`,
// `comment`, `uid`, `tmid`, `questionId`, `teamId`) is read.
import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { phaseResponseCounts } from "../activityDashboard.js";
import {
    addParticipantGroupInfo,
    buildPhaseState,
    chatMessageTotals,
    joinPhaseData,
    updateGroupStatistics,
} from "../dashboardDataJoiners.js";
import { phaseItems } from "../../itemViews/dashboardItemViews.js";

function sdItem(itemInstanceId, position, definition = {}) {
    return {
        itemInstanceId,
        itemKey:          `key-${itemInstanceId}`,
        itemType:         "semantic-differential",
        position,
        definitionSchema: "semantic-differential/v1",
        definition:       { q_text: `Q${itemInstanceId}`, points: 5, just_required: true, ...definition },
        revision:         1,
    };
}

function response(userId, itemInstanceId, value, justification) {
    const body = justification === undefined ? { value } : { value, justification };
    return { itemInstanceId, itemKey: `key-${itemInstanceId}`, userId, groupId: null, body, iteration: 1 };
}

const USERS = [
    { id: 1, name: "Ada", role: "A" },
    { id: 2, name: "Bruno", role: "A" },
    { id: 3, name: "Cleo", role: "A" },
    { id: 9, name: "Teacher", role: "P" },
];

const answerKeys = row => Object.keys(row).filter(key => /^r\d+$/.test(key)).sort();

describe("joinPhaseData (#1378)", () => {
    const items = phaseItems({ items: [sdItem(12, 1), sdItem(11, 0)] });

    it("puts each response's body under its item's column, in position order", () => {
        const state = joinPhaseData(items, [
            response(1, 11, 2, "Porque sí"),
            response(1, 12, 4),
            // Legacy fields alone are not read.
            { did: 11, sel: 5, uid: 2, comment: "no" },
        ], USERS, null);

        assert.deepEqual(state.map(row => row.userId), [1, 2, 3]);
        assert.equal(state[0].r1, 2, "item 11 sits at position 0");
        assert.equal(state[0].commentR1, "Porque sí");
        assert.equal(state[0].r2, 4);
        assert.equal(state[0].commentR2, null);
        assert.equal(state[1].r1, null);
        state.forEach(row => assert.deepEqual(answerKeys(row), ["r1", "r2"]));
    });

    it("keeps a participant who answered and is no longer listed", () => {
        const state = joinPhaseData(items, [response(4, 11, 3)], USERS.slice(0, 1), null);
        assert.deepEqual(state.map(row => [row.userId, row.userName, row.r1]),
            [[1, "Ada", null], [4, "User 4", 3]]);
    });

    it("gives an unavailable item no answer key, so it never counts as unanswered", () => {
        const mixed = phaseItems({ items: [sdItem(11, 0), {
            itemInstanceId: 13, itemKey: "rl", itemType: "rankable-list", position: 1,
            definition: { q_text: "Order", elements: [] },
        }] });
        const state = joinPhaseData(mixed, [response(1, 11, 2), {
            itemInstanceId: 13, userId: 1, body: { order: ["a", "b"] },
        }], USERS, null);

        state.forEach(row => assert.deepEqual(answerKeys(row), ["r1"]));
        assert.deepEqual(phaseResponseCounts({ state }), { answered: 1, participants: 3 });
    });

    it("counts each participant's messages over the phase's rooms", () => {
        const counts = [
            { chatRoomId: 88, phaseId: 41, groupId: 7, userId: 1, messageCount: 3 },
            { chatRoomId: 89, phaseId: 41, groupId: 7, userId: 1, messageCount: 1 },
            { chatRoomId: 88, phaseId: 41, groupId: 7, userId: null, messageCount: 5 },
        ];
        const state = joinPhaseData(items, [], USERS, counts);
        assert.deepEqual(state.map(row => row.totalChatCount), [4, 0, 0]);
    });

    it("updates the previous rows in place and replaces their totals", () => {
        const first = joinPhaseData(items, [response(1, 11, 2)], USERS, [
            { chatRoomId: 88, groupId: 7, userId: 1, messageCount: 3 },
        ]);
        const refreshed = joinPhaseData(items, [response(1, 11, 5), response(2, 12, 1)], USERS, [
            { chatRoomId: 88, groupId: 7, userId: 1, messageCount: 4 },
        ], first);

        assert.equal(refreshed[0], first[0], "the same row object");
        assert.equal(refreshed[0].r1, 5);
        assert.equal(refreshed[0].totalChatCount, 4);
        assert.equal(refreshed[1].r2, 1);
    });
});

describe("chat counts by room (#1378)", () => {
    it("joins a room's messages to the group the phase's chat rooms name", () => {
        const counts = [
            { chatRoomId: 88, groupId: null, userId: 1, messageCount: 2 },
            { chatRoomId: 88, userId: null, messageCount: 1 },
            { chatRoomId: 90, groupId: 8, userId: 3, messageCount: 4 },
            { chatRoomId: 91, questionId: 11, teamId: 9, userId: 5, messageCount: 6 },
        ];
        const { byUser, byGroup } = chatMessageTotals(counts, [{ chatRoomId: 88, groupId: 7 }]);
        assert.deepEqual([...byGroup.entries()], [[7, 3], [8, 4]], "teamId is not read");
        assert.deepEqual([...byUser.entries()], [[1, 2], [3, 4], [5, 6]]);
    });

    it("gives each group's summary row every message of its room, once", () => {
        const counts = [
            { chatRoomId: 88, groupId: 7, userId: 1, messageCount: 2 },
            { chatRoomId: 88, groupId: 7, userId: 9, messageCount: 1 },
            { chatRoomId: 88, groupId: 7, userId: null, messageCount: 2 },
        ];
        const rows = [{ userId: 1, userName: "Ada", groupId: 7, groupNumber: 1 }];
        const first = updateGroupStatistics(rows, () => "Group", counts);
        const second = updateGroupStatistics(first, () => "Group", counts);
        const summary = second.find(row => row.groupStatistics);

        assert.equal(second.filter(row => row.groupStatistics).length, 1);
        assert.equal(summary.groupName, "Group 1");
        assert.equal(summary.totalChatCount, 5);
    });
});

describe("group info (#897)", () => {
    it("gives each group member their letter within the group", () => {
        const state = [
            { userId: 1, userName: "Ada" },
            { userId: 2, userName: "Bruno" },
            { userId: 3, userName: "Cleo" },
        ];
        const groups = [{
            id:           7,
            number:       1,
            participants: [1, 2],
            members:      [{ id: 1, anon_mask: "B" }, { id: 2, anon_mask: "A" }],
        }];

        const rows = addParticipantGroupInfo(state, groups);

        assert.deepEqual(rows.map(row => [row.userId, row.groupNumber, row.groupLetter]),
            [[1, 1, "B"], [2, 1, "A"], [3, null, null]]);
    });

    it("leaves the letters out when the groups carry no members", () => {
        const rows = addParticipantGroupInfo(
            [{ userId: 1, userName: "Ada" }], [{ id: 7, number: 1, participants: [1] }]
        );
        assert.equal(rows[0].groupId, 7);
        assert.equal(rows[0].groupLetter, null);
    });
});

describe("buildPhaseState (#1378)", () => {
    const items = phaseItems({ items: [sdItem(11, 0), sdItem(12, 1)] });
    const responses = [
        response(1, 11, 2), response(1, 12, 4),
        response(2, 11, 4),
    ];

    it("builds an individual phase's rows without groups", () => {
        const state = buildPhaseState({
            descriptor: { mode: "individual" }, items, responses, users: USERS,
            groups: null, chatMessageCount: null, translate: key => key,
        });
        assert.equal(state.some(row => row.groupStatistics), false);
        assert.deepEqual(phaseResponseCounts({ state }), { answered: 1, participants: 3 });
    });

    it("builds a team phase's rows, summary rows, figures and room totals", () => {
        const state = buildPhaseState({
            descriptor:       { mode: "team", chatRooms: [{ chatRoomId: 88, groupId: 7, closed: false }] },
            items,
            responses,
            users:            USERS,
            groups:           [{ id: 7, number: 1, participants: [1, 2] }],
            chatMessageCount: [
                { chatRoomId: 88, groupId: 7, userId: 1, messageCount: 2 },
                { chatRoomId: 88, groupId: 7, userId: null, messageCount: 1 },
            ],
            translate:        () => "Grupo",
        });

        const summary = state.find(row => row.groupStatistics);
        assert.deepEqual(state.map(row => row.userId ?? "summary"), [1, 2, "summary", 3]);
        assert.equal(summary.groupName, "Grupo 1");
        assert.equal(summary.totalChatCount, 3);
        assert.equal(summary.averageR1, "3.00");
        assert.equal(summary.cvR1, "0.33");
        assert.equal(summary.averageR2, "4.00");
        assert.equal(state[0].totalChatCount, 2);
        assert.deepEqual(phaseResponseCounts({ state }), { answered: 1, participants: 3 });
    });
});
