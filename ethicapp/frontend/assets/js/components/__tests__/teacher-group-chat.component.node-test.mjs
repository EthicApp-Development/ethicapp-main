// The teacher's group chat sends the teacher's composing signal (epic #601,
// #1200) through the teacher socket: on edits, blur, submit, a change of
// chat room (#1378), and when it goes away. It listens to no composing
// notice. The timing itself is tested in helpers/__tests__. It renders an AI
// agent's Markdown message as Markdown and every other message as plain
// text (decision I of #1364).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import teacherGroupChatComponent from "../teacher-group-chat.component.js";

// The controller is the last entry of the component's annotated array.
const TeacherGroupChatController = teacherGroupChatComponent.controller.at(-1);

const readAsset = path => readFileSync(new URL(path, import.meta.url), "utf8");
const FRAGMENTS = "../../../static/views/teacher/fragments";

function createFakeSocketService({ connected = true } = {}) {
    const emitted = [];
    const listened = [];
    return {
        connected,
        emitted,
        listened,
        isConnected() {
            return this.connected;
        },
        emitEvent: (eventName, payload) => emitted.push({ eventName, payload }),
        onEvent:   eventName => listened.push(eventName),
        fromEvent: (eventName) => {
            listened.push(eventName);
            return { subscribe: () => ({ unsubscribe() {} }) };
        },
    };
}

const BINDINGS = Object.freeze({ chatRoomId: 88, canUseLiveChat: true });

// A chat as AngularJS builds it: bindings, the first $onChanges, $onInit.
function createChat({ socketService = createFakeSocketService(), bindings = {} } = {}) {
    const sent = [];
    const $timeout = () => {};
    const $element = [{ querySelector: () => null }];
    const vm = new TeacherGroupChatController($timeout, $element, socketService);
    Object.assign(vm, BINDINGS, bindings, {
        messages: [],
        onSend:   (locals) => {
            sent.push({ ...locals, signals: socketService.emitted.length });
            return Promise.resolve();
        },
    });
    const initial = {};
    for (const name of Object.keys(BINDINGS)) {
        initial[name] = { currentValue: vm[name], isFirstChange: () => true };
    }
    vm.$onChanges(initial);
    vm.$onInit();
    return { vm, socketService, sent };
}

function change(vm, values) {
    const changes = {};
    for (const [name, value] of Object.entries(values)) {
        changes[name] = { previousValue: vm[name], currentValue: value, isFirstChange: () => false };
        vm[name] = value;
    }
    vm.$onChanges(changes);
}

function signals(socketService) {
    return socketService.emitted.map(({ eventName, payload }) =>
        [eventName, payload.chatRoomId, payload.kind]);
}

describe("the teacher's group chat composing signal", () => {
    it("sends composing on the draft's first edit with the chat's ids, never the draft", () => {
        const { vm, socketService } = createChat();
        vm.draftMessage = "Recuerden justificar";
        vm.onDraftChange();
        vm.onDraftChange();
        vm.$onDestroy();

        assert.deepEqual(socketService.emitted[0], {
            eventName: "chatComposing",
            payload:   { chatRoomId: 88, kind: "composing" },
        });
        assert.doesNotMatch(JSON.stringify(socketService.emitted), /Recuerden/u);
    });

    it("sends stopped on blur", () => {
        const { vm, socketService } = createChat();
        vm.onDraftChange();
        vm.onDraftBlur();
        assert.deepEqual(signals(socketService), [
            ["chatComposing", 88, "composing"],
            ["chatComposing", 88, "stopped"],
        ]);
        vm.$onDestroy();
    });

    it("sends stopped on submit, before the message is posted", () => {
        const { vm, socketService, sent } = createChat();
        vm.draftMessage = "Hola";
        vm.onDraftChange();
        vm.sendMessage();

        assert.deepEqual(signals(socketService).map(signal => signal[2]), ["composing", "stopped"]);
        assert.deepEqual(sent, [{ content: "Hola", parentId: null, signals: 2 }]);
        vm.$onDestroy();
    });

    it("sends stopped to the previous chat room when it changes", () => {
        const { vm, socketService } = createChat();
        vm.onDraftChange();
        change(vm, { chatRoomId: 89 });
        vm.onDraftChange();
        vm.$onDestroy();

        assert.deepEqual(signals(socketService), [
            ["chatComposing", 88, "composing"],
            ["chatComposing", 88, "stopped"],
            ["chatComposing", 89, "composing"],
            ["chatComposing", 89, "stopped"],
        ]);
    });

    it("sends stopped when the chat becomes read-only, and nothing while it is", () => {
        const { vm, socketService } = createChat();
        vm.onDraftChange();
        change(vm, { canUseLiveChat: false });
        vm.onDraftChange();
        vm.$onDestroy();
        assert.deepEqual(signals(socketService).map(signal => signal[2]), ["composing", "stopped"]);
    });

    it("sends stopped when the chat goes away", () => {
        const { vm, socketService } = createChat();
        vm.onDraftChange();
        vm.$onDestroy();
        vm.onDraftChange();
        assert.deepEqual(signals(socketService).map(signal => signal[2]), ["composing", "stopped"]);
    });

    it("sends nothing while the teacher socket is disconnected", () => {
        const socketService = createFakeSocketService({ connected: false });
        const { vm } = createChat({ socketService });
        vm.onDraftChange();
        vm.onDraftBlur();
        vm.$onDestroy();
        assert.deepEqual(socketService.emitted, []);
    });

    it("sends nothing without the chat room", () => {
        const { vm, socketService } = createChat({ bindings: { chatRoomId: null } });
        vm.onDraftChange();
        vm.$onDestroy();
        assert.deepEqual(socketService.emitted, []);
    });

    it("keeps the chat working when the socket fails", () => {
        const socketService = createFakeSocketService();
        socketService.emitEvent = () => {
            throw new Error("socket closed");
        };
        const { vm, sent } = createChat({ socketService });
        vm.draftMessage = "Hola";
        assert.doesNotThrow(() => vm.onDraftChange());
        vm.sendMessage();
        vm.$onDestroy();
        assert.equal(sent.length, 1);
    });

    it("listens to no composing notice", () => {
        const { vm, socketService } = createChat();
        vm.onDraftChange();
        vm.$onDestroy();
        assert.deepEqual(socketService.listened, []);
    });

    it("is wired to the draft's input and to the chat's ids in the templates", () => {
        const chat = readAsset(`${FRAGMENTS}/teacher-group-chat.template.html`);
        assert.match(chat, /ng-change="\$ctrl\.onDraftChange\(\)"/u);
        assert.match(chat, /ng-blur="\$ctrl\.onDraftBlur\(\)"/u);

        const group = readAsset(`${FRAGMENTS}/group-response-detail.template.html`);
        assert.match(group, /chat-room-id="\$ctrl\.chatRoomId"/u);
        assert.doesNotMatch(group, /question-id=|phase-id=|group-id=/u);
        assert.equal(teacherGroupChatComponent.bindings.chatRoomId, "<");
        assert.deepEqual(
            ["phaseId", "questionId", "groupId"].map(name => teacherGroupChatComponent.bindings[name]),
            [undefined, undefined, undefined]
        );
    });

    it("renders only an AI agent's Markdown message as Markdown", () => {
        const { vm } = createChat();
        const agent = { authorRole: "external_service", contentType: "text/markdown" };
        assert.equal(vm.rendersAsMarkdown(agent), true);
        assert.equal(vm.rendersAsMarkdown({ ...agent, contentType: "text/plain" }), false);
        assert.equal(vm.rendersAsMarkdown({ authorRole: "A", contentType: "text/markdown" }), false,
            "a participant's message is plain text");
        assert.equal(vm.rendersAsMarkdown({ authorRole: "P", contentType: "text/markdown" }), false);
        vm.$onDestroy();

        const chat = readAsset(`${FRAGMENTS}/teacher-group-chat.template.html`);
        assert.match(chat, /<rich-text ng-if="\$ctrl\.rendersAsMarkdown\(message\)"/u);
        assert.match(chat, /ng-if="!\$ctrl\.rendersAsMarkdown\(message\)">\{\{ message\.content \}\}/u);
    });
});
