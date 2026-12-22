// The response detail panel and its contents (#896, epic #892): the panel's
// keys, focus and layout, a student's answers, and a group's answers and live
// chat, which load, subscribe and send as the group modal did. Since #1378
// the items come from the descriptor's item instances, the answers from the
// responses' bodies, and the chat is the group's chat room.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import responseDetailPanelComponent from "../response-detail-panel.component.js";
import groupResponseDetailComponent, {
    descriptorChatRoomId,
} from "../group-response-detail.component.js";
import studentResponseDetailComponent from "../student-response-detail.component.js";
import { phaseNavigatorTemplateUrl } from "../phase-navigator.component.js";
import { fakeResizeWindow } from "../../helpers/__tests__/fake-windows.mjs";

// The controller is the last entry of each component's annotated array.
const PanelController = responseDetailPanelComponent.controller.at(-1);
const GroupController = groupResponseDetailComponent.controller.at(-1);
const StudentController = studentResponseDetailComponent.controller.at(-1);

const readAsset = path => readFileSync(new URL(path, import.meta.url), "utf8");
const locale = name => JSON.parse(readAsset(`../../../locales/${name}.json`));
const FRAGMENTS = "../../../static/views/teacher/fragments";

// Lets pending promises and the digests they queue run.
const settle = () => new Promise(resolve => setImmediate(resolve));

function sdItem(itemInstanceId, position, definition) {
    return {
        itemInstanceId, itemKey: `k${itemInstanceId}`, itemType: "semantic-differential", position,
        definitionSchema: "semantic-differential/v1", definition, revision: 1,
    };
}

function groupPhaseData(state, { chatRooms = [{ chatRoomId: 88, groupId: 7, closed: false }] } = {}) {
    return {
        descriptor: {
            id:     41,
            number: 2,
            mode:   "team",
            chat:   true,
            items:  [
                sdItem(90, 0, { q_text: "¿Avisar?", points: 4, just_required: true }),
                sdItem(91, 1, { q_text: "¿Cuánto pesa?", points: 6, just_required: false }),
            ],
            chatRooms,
        },
        state,
    };
}

function groupState() {
    return [
        { userId: 1, userName: "Ana", groupId: 7, groupNumber: 1, r1: 2, r2: 3 },
        { userId: 2, userName: "Beto", groupId: 7, groupNumber: 1, r1: null, r2: null },
        {
            groupStatistics: true,
            groupId:         7,
            groupNumber:     1,
            groupName:       "Grupo 1",
            totalChatCount:  2,
        },
    ];
}

function createPanel(bindings = {}, { innerHeight = 1080, rows = {} } = {}) {
    const timeouts = [];
    const focused = [];
    const calls = { navigate: [], close: 0, openGroup: [] };
    const heading = { focus: () => focused.push("heading") };
    const element = {
        querySelector: selector => (selector === ".response-detail-heading" ? heading : null),
    };
    const $window = fakeResizeWindow(1920);
    $window.innerHeight = innerHeight;
    $window.document = {
        querySelector: selector => {
            const key = /data-detail-key="([^"]+)"/.exec(selector)?.[1];
            return rows[key] ? { focus: () => focused.push(key) } : null;
        },
    };
    const $scope = { $applyAsync: fn => fn() };
    const $timeout = (fn, delay, invokeApply) => timeouts.push({ fn, delay, invokeApply });
    const vm = new PanelController($scope, [element], $timeout, $window);
    Object.assign(vm, {
        onNavigate: locals => calls.navigate.push(locals.step),
        onClose:    () => {
            calls.close += 1;
        },
        onOpenGroup: locals => calls.openGroup.push(locals.group),
    }, bindings);
    const flush = () => {
        while (timeouts.length > 0) {
            timeouts.shift().fn();
        }
    };
    return { vm, $window, timeouts, focused, calls, flush };
}

const change = (currentValue, first = false) => ({ currentValue, isFirstChange: () => first });

describe("response detail panel", () => {
    it("focuses its heading on open and whenever it shows another row", () => {
        const selection = { kind: "student", key: "student:1" };
        const { vm, focused, flush, timeouts } = createPanel({ selection });
        vm.$onInit();
        vm.$onChanges({ selection: change(selection, true) });
        assert.deepEqual(vm.contents, [selection]);
        assert.equal(timeouts.length, 0, "the heading is not linked yet");

        vm.$postLink();
        assert.equal(timeouts[0].invokeApply, false);
        flush();
        assert.deepEqual(focused, ["heading"]);

        const next = { kind: "group", key: "group:7" };
        vm.selection = next;
        vm.$onChanges({ selection: change(next) });
        flush();
        assert.deepEqual(vm.contents, [next]);
        assert.deepEqual(focused, ["heading", "heading"]);
    });

    it("keeps its content while the same row is selected again", () => {
        const selection = { kind: "group", key: "group:7" };
        const { vm } = createPanel({ selection });
        vm.$onChanges({ selection: change(selection, true) });
        const contents = vm.contents;

        vm.$onChanges({ selection: change({ ...selection }) });
        assert.equal(vm.contents, contents, "the group's chat stays subscribed");
    });

    it("closes on Escape and on ×, and gives the focus back to the row", () => {
        const selection = { kind: "student", key: "student:3" };
        const rows = { "student:3": true };
        const { vm, calls, focused, flush } = createPanel({ selection }, { rows });
        let prevented = 0;

        vm.onKeydown({ key: "Escape", target: {}, preventDefault: () => prevented++ });
        flush();
        assert.equal(calls.close, 1);
        assert.equal(prevented, 1);
        assert.deepEqual(focused, ["student:3"]);

        vm.close();
        flush();
        assert.equal(calls.close, 2);
    });

    it("moves to the previous and next rows with ‹ › and ↑ ↓, not past either end", () => {
        const { vm, calls } = createPanel({
            selection: { kind: "student", key: "student:3" }, hasPrevious: true, hasNext: false,
        });
        const target = { tagName: "H3", getAttribute: () => null };

        vm.onKeydown({ key: "ArrowUp", target, preventDefault() {} });
        vm.onKeydown({ key: "ArrowDown", target, preventDefault() {} });
        vm.navigate(-1);
        vm.navigate(1);
        vm.onKeydown({ key: "ArrowDown", target: { tagName: "INPUT" }, preventDefault() {} });
        assert.deepEqual(calls.navigate, [-1, -1]);
    });

    it("shows a group as tabs in a short window and follows the window's height", () => {
        const { vm, $window } = createPanel({}, { innerHeight: 768 });
        vm.$onInit();
        assert.equal(vm.useTabs, true);

        $window.innerHeight = 1080;
        $window.resize(1920);
        assert.equal(vm.useTabs, false);

        vm.$onDestroy();
        assert.equal($window.listeners.size, 0);
    });

    it("links a student of a group phase to the group, and counts a group's members", () => {
        const phaseData = groupPhaseData(groupState());
        const { vm, calls } = createPanel({
            selection: { kind: "student", key: "student:1", userId: 1 },
            row:       phaseData.state[0],
            phaseData,
        });
        assert.equal(vm.studentGroup(), phaseData.state[2]);
        vm.openStudentGroup();
        assert.deepEqual(calls.openGroup, [phaseData.state[2]]);

        vm.selection = { kind: "group", key: "group:7", groupId: 7 };
        vm.row = phaseData.state[2];
        assert.equal(vm.studentGroup(), null);
        assert.deepEqual(vm.groupCounts(), { answered: 1, participants: 2 });
        phaseData.state[1].r1 = 4;
        assert.deepEqual(vm.groupCounts(), { answered: 1, participants: 2 }, "one of two answered");
        phaseData.state[1].r2 = 5;
        assert.deepEqual(vm.groupCounts(), { answered: 2, participants: 2 }, "both questions");
        assert.equal(vm.isChatPhase(), true);
    });

    it("has no group link outside a group", () => {
        const phaseData = { descriptor: { id: 40, mode: "individual" }, state: [{ userId: 5 }] };
        const { vm, calls } = createPanel({
            selection: { kind: "student", key: "student:5" }, row: phaseData.state[0], phaseData,
        });
        vm.openStudentGroup();
        assert.equal(vm.studentGroup(), null);
        assert.deepEqual(calls.openGroup, []);
        assert.equal(vm.phaseModeKey(), "activity_bar_phase_mode_individual");
    });
});

describe("student response detail", () => {
    it("shows the student's live answers and justifications", () => {
        const vm = new StudentController();
        vm.phaseData = groupPhaseData([]);
        vm.response = { userId: 1, r1: 3, commentR1: "Porque sí" };
        vm.$onChanges({ phaseData: change(vm.phaseData, true) });

        assert.deepEqual(vm.items.map(item => item.number), [1, 2]);
        assert.equal(vm.getResponseValue(vm.items[0]), 3);
        assert.equal(vm.getResponseComment(vm.items[0]), "Porque sí");
        assert.equal(vm.getResponseValue(vm.items[1]), null);
        assert.equal(vm.getResponseComment(vm.items[1]), "");
        assert.deepEqual(vm.buildScaleOptions(vm.items[0]), [1, 2, 3, 4]);

        const answers = vm.itemAnswers(vm.items[0]);
        assert.deepEqual(answers, [{ userId: 1, value: 3, comment: "Porque sí" }]);
        assert.equal(vm.answerName(answers[0]), null);

        vm.response = { userId: 1, r1: 4 };
        assert.equal(vm.getResponseValue(vm.items[0]), 4, "a new answer shows at once");
        assert.equal(vm.itemAnswers(vm.items[0]), answers, "the same list on every digest");
        assert.equal(answers[0].value, 4);
    });
});

describe("group response detail", () => {
    function createGroup(bindings = {}, {
        responses = [], messages = [], loadError = null, responsesRoomId = 88,
    } = {}) {
        const calls = { responses: [], loads: [], subscribed: [], unsubscribed: 0, sent: [] };
        let onLiveMessage = null;
        const ActivityStateService = {
            getGroupResponses: async (groupId, phaseId) => {
                calls.responses.push([groupId, phaseId]);
                return { responses, chatRoomId: responsesRoomId };
            },
        };
        const TeacherGroupChatService = {
            loadMessages: async (chatRoomId) => {
                calls.loads.push(chatRoomId);
                if (loadError) {
                    throw loadError;
                }
                return messages;
            },
            subscribeToRoom: (target, onMessage) => {
                calls.subscribed.push(target);
                onLiveMessage = onMessage;
                return () => {
                    calls.unsubscribed += 1;
                };
            },
            sendMessage: async payload => {
                calls.sent.push(payload);
                return { id: 100, uid: 50, authorRole: "P", chatRoomId: 88, content: payload.content };
            },
        };
        const labels = {
            teacher_chat_author_label:     "Docente",
            dashboard_hidden_name_pending: "Participante …",
        };
        const $translate = { instant: key => labels[key] ?? key };
        const $scope = { $applyAsync: fn => fn() };
        const element = [{ querySelector: () => null }];
        const vm = new GroupController($scope, $translate, fakeResizeWindow(1920), element,
            ActivityStateService, TeacherGroupChatService);
        const state = groupState();
        Object.assign(vm, {
            group:          state[2],
            phaseData:      groupPhaseData(state),
            canUseLiveChat: true,
            useTabs:        false,
            initialTab:     "answers",
        }, bindings);
        vm.$onChanges({ phaseData: change(vm.phaseData, true) });
        vm.$onInit();
        vm.$doCheck();
        return { vm, calls, live: message => onLiveMessage(message) };
    }

    // GET /groups/:group_id/responses entries: one per member and item.
    const RESPONSES = [
        { itemInstanceId: 90, userId: 1, userName: "Ana", body: { value: 2, justification: "Sí" } },
        { itemInstanceId: 90, userId: 2, userName: "Beto", body: null },
        { itemInstanceId: 91, userId: 1, userName: "Ana", body: { value: 3 } },
        { itemInstanceId: 91, userId: 2, userName: "Beto", body: null },
    ];
    const MESSAGES = [
        { id: 1, uid: 1, authorRole: "A", chatRoomId: 88, content: "Hola" },
        { id: 2, uid: 50, authorRole: "P", chatRoomId: 88, content: "¿Por qué?" },
    ];

    it("loads the group's answers and its room's chat, and follows the room until it goes", async () => {
        const { vm, calls, live } = createGroup({}, { responses: RESPONSES, messages: MESSAGES });
        await settle();

        assert.deepEqual(calls.responses, [[7, 41]]);
        assert.deepEqual(calls.loads, [88]);
        assert.deepEqual(calls.subscribed, [{ groupId: 7, chatRoomId: 88 }]);
        assert.equal(vm.chatRoomId, 88);
        assert.deepEqual(vm.itemAnswers(vm.items[0]),
            [{ userId: 1, userName: "Ana", value: 2, comment: "Sí" },
                { userId: 2, userName: "Beto", value: null, comment: null }]);
        assert.equal(vm.itemAnswers(vm.items[0]), vm.itemAnswers(vm.items[0]),
            "the same list on every digest");
        assert.equal(vm.answerName(vm.itemAnswers(vm.items[0])[0]), "Ana");
        assert.deepEqual(vm.chatMessages.map(message => message.id), [1, 2]);

        live({ id: 3, uid: 2, authorRole: "A", chatRoomId: 88, content: "Nuevo" });
        live({ id: 3, uid: 2, authorRole: "A", chatRoomId: 88, content: "Nuevo" });
        live({ id: 4, uid: 2, authorRole: "A", chatRoomId: 77, content: "Otra sala" });
        assert.deepEqual(vm.chatMessages.map(message => message.id), [1, 2, 3]);

        vm.$onDestroy();
        assert.equal(calls.unsubscribed, 1);
    });

    it("names the teacher \"Docente\" and the students by name", async () => {
        const { vm } = createGroup({}, { responses: RESPONSES, messages: MESSAGES });
        await settle();
        assert.equal(vm.getChatAuthorName(MESSAGES[1]), "Docente");
        assert.equal(vm.getChatAuthorName(MESSAGES[0]), "Ana");
        assert.equal(vm.getChatAuthorName({ uid: 2 }), "Beto", "a member who has not answered yet");
        assert.equal(vm.isTeacherMessage(MESSAGES[1]), true);
    });

    it("sends the teacher's messages and replies to the group's chat", async () => {
        const { vm, calls } = createGroup({}, { messages: MESSAGES });
        await settle();

        await vm.sendChatMessage("Buen punto", 1);
        await settle();
        assert.deepEqual(calls.sent, [{ chatRoomId: 88, content: "Buen punto", parentId: 1 }]);
        assert.deepEqual(vm.chatMessages.map(message => message.id), [1, 2, 100]);
        assert.equal(vm.chatSending, false);
    });

    it("keeps an earlier phase's chat read-only: no subscription, nothing sent", async () => {
        const { vm, calls } = createGroup({ canUseLiveChat: false }, { messages: MESSAGES });
        await settle();
        await vm.sendChatMessage("Hola");

        assert.deepEqual(calls.subscribed, []);
        assert.deepEqual(calls.sent, []);
        assert.deepEqual(vm.chatMessages.map(message => message.id), [1, 2]);
    });

    it("opens its tabs on the answers and counts the messages that arrive meanwhile", async () => {
        const { vm, live } = createGroup({ useTabs: true }, { messages: MESSAGES });
        await settle();
        vm.$doCheck();
        assert.equal(vm.isTabSelected("answers"), true);
        assert.equal(vm.unreadCount(), 0, "the transcript it opened with counts as seen");

        live({ id: 3, uid: 1, authorRole: "A", chatRoomId: 88, content: "¿Y ahora?" });
        live({ id: 4, uid: 50, authorRole: "P", chatRoomId: 88, content: "Mío" });
        vm.$doCheck();
        assert.equal(vm.unreadCount(), 1, "the teacher's own message is not counted");

        vm.selectTab("chat");
        vm.$doCheck();
        assert.equal(vm.unreadCount(), 0);
        vm.selectTab("answers");
        assert.equal(vm.unreadCount(), 0, "seen once shown");
    });

    it("finds a room the descriptor did not list in the group's responses", async () => {
        const state = groupState();
        const { vm, calls } = createGroup({
            group: state[2], phaseData: groupPhaseData(state, { chatRooms: [] }),
        }, { responses: RESPONSES, messages: MESSAGES, responsesRoomId: 95 });
        assert.equal(calls.loads.length, 0, "no room yet");
        await settle();
        await settle();

        assert.equal(vm.chatRoomId, 95);
        assert.deepEqual(calls.loads, [95]);
        assert.deepEqual(calls.subscribed, [{ groupId: 7, chatRoomId: 95 }]);
    });

    it("has no chat for a group without a room, and sends nothing", async () => {
        const state = groupState();
        const { vm, calls } = createGroup({
            group: state[2], phaseData: groupPhaseData(state, { chatRooms: [] }),
        }, { responsesRoomId: null });
        await settle();
        await vm.sendChatMessage("Hola");
        assert.equal(vm.chatRoomId, null);
        assert.deepEqual([calls.loads, calls.subscribed, calls.sent], [[], [], []]);
    });

    it("reads the group's room from the descriptor's chat rooms", () => {
        const descriptor = { chatRooms: [{ chatRoomId: 88, groupId: 7 }, { chatRoomId: 89, groupId: 8 }] };
        assert.equal(descriptorChatRoomId(descriptor, 8), 89);
        assert.equal(descriptorChatRoomId(descriptor, "7"), 88);
        assert.equal(descriptorChatRoomId(descriptor, 9), null);
        assert.equal(descriptorChatRoomId({}, 7), null);
    });

    it("opens on the chat when the teacher came from a student's link", () => {
        const { vm } = createGroup({ useTabs: true, initialTab: "chat" });
        assert.equal(vm.isTabSelected("chat"), true);
        assert.equal(vm.isChatVisible(), true);
    });

    it("sums up the group's values and reads the answers again when one changes", async () => {
        const { vm, calls } = createGroup({}, { responses: RESPONSES });
        await settle();
        assert.deepEqual(vm.digest.map(item => item.text), ["2 · —", "3 · —"]);

        vm.$doCheck();
        assert.equal(calls.responses.length, 1, "nothing changed");

        const state = groupState();
        state[1].r1 = 4;
        vm.phaseData = groupPhaseData(state);
        vm.$onChanges({ phaseData: change(vm.phaseData) });
        vm.$doCheck();
        await settle();
        assert.equal(calls.responses.length, 2);
        assert.deepEqual(vm.digest.map(item => item.text), ["2 · 4", "3 · —"]);
    });

    it("says so when the chat cannot load, in the teacher's language", async () => {
        const { vm } = createGroup({}, { loadError: new Error("offline") });
        const originalError = console.error;
        console.error = () => {};
        try {
            await settle();
        } finally {
            console.error = originalError;
        }
        assert.equal(vm.chatLoading, false);
        assert.equal(vm.chatError, "Unable to load chat messages.");
    });

    // The members' rows as the dashboard hands them while names are hidden
    // (#897): Ana is "Integrante B", Beto "Integrante A", ordered by letter.
    function hiddenGroupState() {
        return [
            { userId: 2, userName: "Integrante A", groupId: 7, groupNumber: 1, groupLetter: "A" },
            { ...groupState()[0], userName: "Integrante B", groupLetter: "B" },
            groupState()[2],
        ];
    }

    function hiddenBindings() {
        const state = hiddenGroupState();
        return { hideNames: true, group: state[2], phaseData: groupPhaseData(state) };
    }

    const AGENT = "Agente de discusión";
    const BOTH_ANSWERS = [
        { itemInstanceId: 90, userId: 1, userName: "Ana", body: { value: 2 } },
        { itemInstanceId: 90, userId: 2, userName: "Beto", body: { value: 4 } },
        { itemInstanceId: 90, userId: 9, userName: "Zoe", body: { value: 1 } },
    ];

    it("names the students by pseudonym while names are hidden (#897)", async () => {
        const messages = [
            { id: 1, uid: 1, authorRole: "A", authorName: "Ana", content: "Hola" },
            { id: 2, uid: 50, authorRole: "P", authorName: "Prof. Rojas", content: "¿Por qué?" },
            { id: 3, uid: 1, authorRole: "external_service", authorName: AGENT, content: "¿Y?" },
            { id: 4, uid: 9, authorRole: "A", authorName: "Zoe", content: "Ya" },
        ];
        const { vm } = createGroup(hiddenBindings(), { responses: BOTH_ANSWERS, messages });
        await settle();

        assert.deepEqual(messages.map(message => vm.getChatAuthorName(message)),
            ["Integrante B", "Docente", AGENT, "Participante …"]);
        assert.equal(vm.getUserName(1), "Integrante B", "not the name the answers carry");
        assert.equal(vm.getUserName(9), "Participante …");
        assert.deepEqual(vm.itemAnswers(vm.items[0]).map(answer => answer.userId),
            [2, 1, 9], "the answers by letter, never by name");
        assert.deepEqual(vm.itemAnswers(vm.items[0]).map(answer => vm.answerName(answer)),
            ["Integrante A", "Integrante B", "Participante …"]);
    });

    it("renames the members when the switch turns, without reading the answers again", async () => {
        const { vm, calls } = createGroup({}, { responses: BOTH_ANSWERS, messages: MESSAGES });
        await settle();
        assert.equal(vm.getChatAuthorName(MESSAGES[0]), "Ana");

        Object.assign(vm, hiddenBindings());
        vm.$doCheck();
        assert.equal(vm.getChatAuthorName(MESSAGES[0]), "Integrante B");
        assert.equal(vm.getUserName(2), "Integrante A");
        assert.equal(calls.responses.length, 1);

        Object.assign(vm, { hideNames: false, phaseData: groupPhaseData(groupState()) });
        vm.$doCheck();
        assert.equal(vm.getChatAuthorName(MESSAGES[0]), "Ana");
    });

    it("ignores what arrives after it closed", async () => {
        const { vm, live } = createGroup({}, { responses: RESPONSES, messages: MESSAGES });
        vm.$onDestroy();
        await settle();
        live?.({ id: 3, uid: 1, authorRole: "A", chatRoomId: 88, content: "Tarde" });
        assert.deepEqual(vm.responses, []);
        assert.deepEqual(vm.chatMessages, []);
    });

    it("moves the splitter with the arrow keys, leaving room for both parts", () => {
        const elements = {
            ".response-detail-group":    { clientHeight: 612 },
            ".response-detail-answers":  { offsetHeight: 300 },
            ".response-detail-splitter": { offsetHeight: 12 },
        };
        const vm = new GroupController({ $applyAsync: fn => fn() }, {}, fakeResizeWindow(1920),
            [{ querySelector: selector => elements[selector] || null }], {}, {});
        let prevented = 0;
        const key = name => ({ key: name, preventDefault: () => prevented++ });

        vm.onSplitterKeydown(key("ArrowDown"));
        assert.equal(vm.answersHeight, 324);
        assert.deepEqual(vm.answersStyle(), { flex: "0 1 324px" });
        for (let i = 0; i < 20; i++) {
            vm.onSplitterKeydown(key("ArrowUp"));
        }
        assert.equal(vm.answersHeight, 140);
        vm.onSplitterKeydown(key("Home"));
        assert.equal(prevented, 21);

        vm.useTabs = true;
        assert.deepEqual(vm.answersStyle(), {});
    });
});

describe("response detail templates", () => {
    it("folds the rail into phase dots with layout=\"dots\"", () => {
        assert.match(phaseNavigatorTemplateUrl("dots"), /\/phase-dots\.template\.html$/);
        assert.match(phaseNavigatorTemplateUrl("other"), /\/phase-navigator\.template\.html$/);
    });

    it("reuses the chat unchanged and has every key in both locales", () => {
        const panel = readAsset(`${FRAGMENTS}/response-detail-panel.template.html`);
        const group = readAsset(`${FRAGMENTS}/group-response-detail.template.html`);
        const student = readAsset(`${FRAGMENTS}/student-response-detail.template.html`);
        const sources = [
            panel,
            group,
            student,
            readAsset(`${FRAGMENTS}/item-detail-semantic-differential.template.html`),
            readAsset(`${FRAGMENTS}/item-detail-unavailable.template.html`),
            readAsset(`${FRAGMENTS}/phase-dots.template.html`),
            readAsset("../response-detail-panel.component.js"),
            readAsset("../group-response-detail.component.js"),
        ].join("\n");
        // Every quoted identifier with an underscore is a translation key.
        const keys = new Set([...sources.matchAll(/["']([a-z][a-z0-9]*_[a-z0-9_]+)["']/g)]
            .map(match => match[1]));
        keys.add("answerOf");

        assert.match(group, /<teacher-group-chat/);
        // Each item through its type's detail template (#1378).
        assert.match(group, /ng-include="item\.detailTemplate"/u);
        assert.match(student, /ng-include="item\.detailTemplate"/u);
        assert.match(panel, /<student-response-detail /u);
        assert.match(panel, /<group-response-detail /u);
        assert.ok(keys.has("dashboard_item_type_unavailable"));
        assert.ok(keys.has("response_detail_close"));
        assert.ok(keys.has("response_detail_unread_messages"));
        assert.ok(keys.has("response_detail_chat_load_error"));
        for (const name of ["es_CL", "en_US"]) {
            const catalog = locale(name);
            for (const key of keys) {
                assert.equal(typeof catalog[key], "string", `${name} has ${key}`);
            }
        }
    });
});
