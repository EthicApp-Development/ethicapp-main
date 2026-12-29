// The dashboard opens an activity of the generic model (#1378, epic #1364):
// it builds every phase's table from the descriptor's item instances, the
// responses' bodies and the chat counts per room, never from the design's
// type, and runs on the design snapshot the activity was launched with.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DashboardController } from "../dashboard.controller.js";

const SNAPSHOT = {
    schemaVersion: "ethicapp-design/v2",
    phases:        [
        { key: "p1", mode: "individual", chat: false, items: [] },
        { key: "p2", mode: "team", chat: true, items: [] },
    ],
};

function item(itemInstanceId, position, itemType = "semantic-differential") {
    return {
        itemInstanceId, itemKey: `k${itemInstanceId}`, itemType, position,
        definitionSchema: `${itemType}/v1`,
        definition: itemType === "semantic-differential"
            ? { q_text: `Q${itemInstanceId}`, points: 5, just_required: true }
            : { q_text: "Ordena", elements: [] },
        revision: 1,
    };
}

function descriptor() {
    return {
        status:       "in_progress",
        designId:     7,
        design:       SNAPSHOT,
        currentPhase: { id: 41, number: 2 },
        phases:       [
            { id: 40, number: 1, mode: "individual", phaseKey: "p1", items: [item(80, 0)], chatRooms: [] },
            {
                id: 41, number: 2, mode: "team", phaseKey: "p2",
                // A phase mixing item types (decision J).
                items:     [item(91, 1, "rankable-list"), item(90, 0)],
                chatRooms: [{ chatRoomId: 88, groupId: 7, closed: false }],
            },
        ],
    };
}

function response(phaseItem, userId, value, justification) {
    return { itemInstanceId: phaseItem, itemKey: `k${phaseItem}`, userId, groupId: null,
        body: justification ? { value, justification } : { value }, iteration: 1, submittedAt: null };
}

async function createDashboard({ getPhaseStats = async phaseId => ({ phaseId }) } = {}) {
    const state = {
        users:      [{ id: 1, name: "Ana", role: "A" }, { id: 2, name: "Beto", role: "A" }],
        descriptor: descriptor(),
        phases:     [{ id: 40, number: 1 }, { id: 41, number: 2 }],
        responses:  [
            { phaseId: 40, phaseNumber: 1, responses: [response(80, 1, 2, "Porque")] },
            { phaseId: 41, phaseNumber: 2, responses: [response(90, 1, 4), response(90, 2, 2)] },
        ],
    };
    const calls = [];
    const ActivityStateService = {
        subscribeToActivityEvents: () => () => {},
        registerListener() {},
        unregisterListener() {},
        loadActivityState:   async () => state,
        getInstancedPhases:  async () => state.phases,
        getPhaseClock:       () => null,
        getGroups:           async (phaseId) => {
            calls.push(["groups", phaseId]);
            return [{ id: 7, number: 1, participants: [1, 2], members: [] }];
        },
        getChatMessageCount: async (phaseId) => {
            calls.push(["counts", phaseId]);
            return [
                { chatRoomId: 88, phaseId: 41, groupId: 7, userId: 1, messageCount: 3 },
                { chatRoomId: 88, phaseId: 41, groupId: 7, userId: null, messageCount: 1 },
            ];
        },
        // GET /phases/:id/stats; the dashboard does not read it.
        getPhaseStats:       (...args) => {
            calls.push(["stats", ...args]);
            return getPhaseStats(...args);
        },
    };
    const $scope = { navigateTo() {}, $on() {}, $applyAsync: fn => fn() };
    const $translate = Object.assign(async key => key, { instant: key => (key === "group_label" ? "Grupo" : key) });
    const vm = {};
    DashboardController.call(vm, $scope, { id: "10" }, {}, $translate, fn => fn(),
        ActivityStateService, { getLaunchNotice: async () => [] },
        // The listed design was edited after the launch (decision D).
        { getDesignById: async () => ({ id: 7, design: { schemaVersion: "ethicapp-design/v2", phases: [] } }) },
        { getCaseByDesignId: async () => null }, null,
        { innerWidth: 1920, document: { title: "EthicApp" } }, null, () => 0);
    for (let i = 0; i < 5; i += 1) {
        await new Promise(resolve => setImmediate(resolve));
    }
    return { vm, calls };
}

describe("DashboardController on the generic model (#1378)", () => {
    it("runs on the activity's design snapshot, not on the listed design", async () => {
        const { vm } = await createDashboard();
        assert.equal(vm.designObj, SNAPSHOT);
        assert.equal(vm.reachedLastPhase, true);
    });

    it("builds every started phase's table from its items and responses", async () => {
        const { vm, calls } = await createDashboard();
        assert.deepEqual(vm.dashboardPhaseData.map(phase => phase.descriptor.id), [40, 41]);

        const [individual, team] = vm.dashboardPhaseData;
        assert.deepEqual(individual.items.map(phaseItem => phaseItem.itemInstanceId), [80]);
        assert.deepEqual(individual.state.map(row => [row.userId, row.r1, row.commentR1]),
            [[1, 2, "Porque"], [2, null, null]]);

        assert.deepEqual(team.items.map(phaseItem => [phaseItem.number, phaseItem.itemType,
            phaseItem.available]), [[1, "semantic-differential", true], [2, "rankable-list", false]]);
        const summary = team.state.find(row => row.groupStatistics);
        assert.deepEqual(team.state.filter(row => !row.groupStatistics)
            .map(row => [row.userId, row.r1, "r2" in row, row.totalChatCount]),
        [[1, 4, false, 3], [2, 2, false, 0]]);
        assert.deepEqual([summary.groupName, summary.totalChatCount, summary.averageR1],
            ["Grupo 1", 4, "3.00"]);
        assert.deepEqual(calls.sort(), [["counts", 41], ["groups", 41]],
            "only a team phase reads its groups and chat counts");
    });

    it("loads every started phase when the phase statistics fail", async () => {
        const { vm, calls } = await createDashboard({
            getPhaseStats: async () => {
                throw new Error("500 unavailable-type");
            },
        });
        assert.deepEqual(vm.dashboardPhaseData.map(phase => phase.descriptor.id), [40, 41]);
        assert.ok(vm.dashboardPhaseData.every(phase => !Object.hasOwn(phase, "stats")));
        assert.ok(!calls.some(([name]) => name === "stats"), "the statistics are not read");
    });
});
