// A group's answers and chat in a phase, in the response detail panel of the
// teacher's activity dashboard (#896, epic #892). It replaces the group
// response modal and keeps its template and its controller's work: it loads
// the group's answers and chat messages, subscribes to the group's live chat
// while it lives ($onInit / $onDestroy), sends the teacher's messages and
// replies, and names the authors, the teacher as "Teacher". The chat itself
// is `teacher-group-chat`, which also sends the teacher's composing signal to
// the group (#1200).
//
// Each item shows through its type's detail template
// (helpers/dashboard-item-views.js, #1378). The group has one chat in the
// phase, its chat room (#1373): the room the descriptor lists for the group,
// or the one GET /groups/:group_id/responses names, which also finds a room
// opened after the descriptor was read.
//
// With `use-tabs`, the answers and the chat are tabs: it opens on the answers
// (or on the chat when `initial-tab` says so), the Chat tab counts the
// messages that arrived since it was last shown, and a one-line digest of the
// group's values sits above the transcript. Without it, the answers sit above
// the chat, with a splitter the teacher can drag or move with the arrow keys.
//
// The group's answers are read again whenever its members' rows in the live
// table change, so the panel follows the table.
//
// With `hide-names` (#897), the members' rows carry their pseudonyms, which
// name the answers and the chat's students; the names the server sends with
// the answers and the messages are not used, the members are listed by
// letter, and the teacher and the AI agents keep their labels.

import {
    hiddenChatAuthorName,
    participantId,
    pseudonymLabel,
} from "../helpers/hidden-names.js";
import {
    SPLIT_KEYBOARD_STEP,
    clampSplitHeight,
    detailItems,
    groupAnswerSignature,
    groupMemberRows,
    groupValueDigest,
    itemMemberAnswers,
    mergeChatMessages,
    scaleOptions,
    unreadMessageCount,
} from "../helpers/response-detail.js";

// Numbers each instance, for the ids that tie its tabs to their panels.
let instanceCount = 0;

function positiveId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

// The group's chat room in the phase, as the descriptor lists it.
export function descriptorChatRoomId(descriptor, groupId) {
    const rooms = Array.isArray(descriptor?.chatRooms) ? descriptor.chatRooms : [];
    const room = rooms.find(candidate => positiveId(candidate?.groupId) === positiveId(groupId));
    return positiveId(room?.chatRoomId);
}

function GroupResponseDetailController($scope, $translate, $window, $element,
    ActivityStateService, TeacherGroupChatService) {
    const $ctrl = this;

    $ctrl.uid = ++instanceCount;
    $ctrl.items = [];
    $ctrl.chatRoomId = null;
    $ctrl.members = [];
    $ctrl.digest = [];
    $ctrl.responses = [];
    $ctrl.responsesLoading = false;
    $ctrl.chatMessages = [];
    $ctrl.chatLoading = false;
    $ctrl.chatSending = false;
    $ctrl.chatError = "";
    $ctrl.activeTab = "answers";
    // The answers' height in px once the teacher moves the splitter; until
    // then the two parts share the panel.
    $ctrl.answersHeight = null;
    $ctrl.splitRatio = 50;

    // The messages the chat has shown; the Chat tab counts the others.
    const seenMessageIds = new Set();
    let answerSignature = null;
    let memberNamesSignature = null;
    let participantNames = {};
    let responsesRequest = 0;
    let unsubscribeFromGroupChat = null;
    let chatRequest = 0;
    // Each item's answers, worked out when the answers or the members
    // change, so the templates' repeats see the same lists between digests.
    let answersByItem = new Map();
    let stopSplitDrag = null;
    let destroyed = false;

    // Applies a change from a promise or a socket in the next digest, unless
    // the panel moved on to another row or closed in the meantime.
    function applyAsync(change) {
        $scope.$applyAsync(() => {
            if (!destroyed) {
                change();
            }
        });
    }

    function translated(key, fallback) {
        const text = typeof $translate?.instant === "function" ? $translate.instant(key) : key;
        return text && text !== key ? text : fallback;
    }

    function groupSelection() {
        return { groupId: $ctrl.group?.groupId, groupNumber: $ctrl.group?.groupNumber };
    }

    function hidesNames() {
        return $ctrl.hideNames === true;
    }

    function rebuildParticipantNames() {
        participantNames = {};
        // The answers carry the students' real names: not while they are
        // hidden.
        if (!hidesNames()) {
            $ctrl.responses.forEach(response => {
                if (response?.userId && response.userName) {
                    participantNames[response.userId] = response.userName;
                }
            });
        }
        $ctrl.members.forEach(member => {
            if (member?.userId && member.userName) {
                participantNames[member.userId] = member.userName;
            }
        });
        rebuildItemAnswers();
    }

    // Each item's answers; while names are hidden, in the members' order,
    // by letter, never by name.
    function rebuildItemAnswers() {
        const order = new Map($ctrl.members.map((member, index) => [participantId(member), index]));
        const place = answer => order.get(participantId(answer)) ?? order.size;
        answersByItem = new Map($ctrl.items.map(item => {
            const answers = itemMemberAnswers($ctrl.responses, item);
            return [item.number, hidesNames()
                ? answers.sort((left, right) => place(left) - place(right))
                : answers];
        }));
    }

    // What the members are called, and whether names are hidden: it changes
    // when the teacher turns the switch, without any answer changing.
    function namesSignature(members) {
        return `${hidesNames()}|${members.map(member => member?.userName ?? "").join("\n")}`;
    }

    // Reads the group's members from the live table. True when an answer
    // changed since the last read, not on the first one.
    function refreshMembers() {
        const members = groupMemberRows($ctrl.phaseData, groupSelection());
        const signature = groupAnswerSignature(members, $ctrl.items);
        const names = namesSignature(members);
        if (signature === answerSignature) {
            if (names !== memberNamesSignature) {
                memberNamesSignature = names;
                $ctrl.members = members;
                $ctrl.digest = groupValueDigest(members, $ctrl.items);
                rebuildParticipantNames();
            }
            return false;
        }

        const firstRead = answerSignature === null;
        answerSignature = signature;
        memberNamesSignature = names;
        $ctrl.members = members;
        $ctrl.digest = groupValueDigest(members, $ctrl.items);
        rebuildParticipantNames();
        return !firstRead;
    }

    function markMessagesSeen() {
        $ctrl.chatMessages.forEach(message => seenMessageIds.add(message.id));
    }

    $ctrl.$onChanges = function(changes) {
        if (changes.phaseData) {
            $ctrl.items = detailItems($ctrl.phaseData);
            rebuildItemAnswers();
        }
    };

    $ctrl.$onInit = function() {
        $ctrl.activeTab = $ctrl.initialTab === "chat" ? "chat" : "answers";
        refreshMembers();
        $ctrl.useChatRoom(descriptorChatRoomId($ctrl.phaseData?.descriptor, $ctrl.group?.groupId));
        $ctrl.loadResponses();
    };

    function stopFollowingRoom() {
        if (typeof unsubscribeFromGroupChat === "function") {
            unsubscribeFromGroupChat();
        }
        unsubscribeFromGroupChat = null;
    }

    // Shows the chat of this room: its transcript and, while the teacher
    // can write, its live messages. Another room starts over.
    $ctrl.useChatRoom = function(chatRoomId) {
        const roomId = positiveId(chatRoomId);
        if (destroyed || roomId === null || roomId === $ctrl.chatRoomId) {
            return;
        }
        stopFollowingRoom();
        $ctrl.chatRoomId = roomId;
        $ctrl.chatMessages = [];
        $ctrl.loadChatMessages();

        const groupId = positiveId($ctrl.group?.groupId);
        if ($ctrl.canUseLiveChat && groupId !== null) {
            unsubscribeFromGroupChat = TeacherGroupChatService.subscribeToRoom(
                { groupId, chatRoomId: roomId },
                message => applyAsync(() => {
                    if (message.chatRoomId === $ctrl.chatRoomId) {
                        $ctrl.chatMessages = mergeChatMessages($ctrl.chatMessages, [message]);
                    }
                })
            );
        }
    };

    $ctrl.$doCheck = function() {
        if (refreshMembers()) {
            $ctrl.loadResponses();
        }
        if ($ctrl.isChatVisible()) {
            markMessagesSeen();
        }
    };

    $ctrl.$onDestroy = function() {
        destroyed = true;
        stopFollowingRoom();
        if (stopSplitDrag) {
            stopSplitDrag();
        }
    };

    $ctrl.loadResponses = async function() {
        const groupId = $ctrl.group?.groupId;
        const phaseId = $ctrl.phaseData?.descriptor?.id;
        if (!groupId || !phaseId) {
            return;
        }

        const request = ++responsesRequest;
        $ctrl.responsesLoading = $ctrl.responses.length === 0;
        let read = { responses: [], chatRoomId: null };
        try {
            read = await ActivityStateService.getGroupResponses(groupId, phaseId) || read;
        } catch (error) {
            console.error("Error loading the group's responses:", error);
        }
        applyAsync(() => {
            // Only the latest read counts.
            if (request === responsesRequest) {
                $ctrl.responses = Array.isArray(read.responses) ? read.responses : [];
                $ctrl.responsesLoading = false;
                rebuildParticipantNames();
                // A room the descriptor did not list yet.
                if ($ctrl.chatRoomId === null) {
                    $ctrl.useChatRoom(read.chatRoomId);
                }
            }
        });
    };

    $ctrl.loadChatMessages = async function() {
        const chatRoomId = $ctrl.chatRoomId;
        if (!chatRoomId) {
            return;
        }

        const request = ++chatRequest;
        $ctrl.chatLoading = true;
        $ctrl.chatError = "";
        try {
            const messages = await TeacherGroupChatService.loadMessages(chatRoomId);
            applyAsync(() => {
                if (request !== chatRequest) {
                    return;
                }
                // Keep what arrived live while the transcript loaded.
                $ctrl.chatMessages = mergeChatMessages(messages, $ctrl.chatMessages);
                $ctrl.chatLoading = false;
                // The transcript the panel opens with counts as seen; the
                // Chat tab counts what arrives after it.
                markMessagesSeen();
            });
        } catch (error) {
            console.error("Error loading group chat messages:", error);
            applyAsync(() => {
                if (request !== chatRequest) {
                    return;
                }
                $ctrl.chatLoading = false;
                $ctrl.chatError = translated("response_detail_chat_load_error",
                    "Unable to load chat messages.");
            });
        }
    };

    $ctrl.sendChatMessage = async function(content, parentId = null) {
        const chatRoomId = $ctrl.chatRoomId;

        if (!content || !$ctrl.canUseLiveChat || $ctrl.chatSending || !chatRoomId) {
            return;
        }

        $ctrl.chatSending = true;
        $ctrl.chatError = "";
        try {
            const sentMessage = await TeacherGroupChatService.sendMessage({
                chatRoomId,
                content,
                parentId,
            });

            applyAsync(() => {
                if (sentMessage?.content) {
                    $ctrl.chatMessages = mergeChatMessages($ctrl.chatMessages, [sentMessage]);
                }
                $ctrl.chatSending = false;
            });
        } catch (error) {
            console.error("Error sending teacher group chat message:", error);
            applyAsync(() => {
                $ctrl.chatSending = false;
                $ctrl.chatError = translated("response_detail_chat_send_error",
                    "Unable to send chat message.");
            });
            throw error;
        }
    };

    $ctrl.buildScaleOptions = function(item) {
        return scaleOptions(item);
    };

    // The members' answers to an item as its detail template reads them:
    // `{ userId, userName, value, comment }` per member.
    $ctrl.itemAnswers = function(item) {
        return answersByItem.get(item?.number) ?? [];
    };

    // The member an answer is named by: their pseudonym while names are
    // hidden.
    $ctrl.answerName = function(answer) {
        return $ctrl.getUserName(answer?.userId);
    };

    function translateInstant(key, params) {
        return typeof $translate?.instant === "function" ? $translate.instant(key, params) : key;
    }

    $ctrl.getUserName = function(userId) {
        if (hidesNames()) {
            return participantNames[userId] || pseudonymLabel(null, translateInstant);
        }
        return participantNames[userId] || `User ${userId}`;
    };

    $ctrl.isTeacherMessage = function(message) {
        return message?.authorRole === "P";
    };

    $ctrl.getChatAuthorName = function(message) {
        const teacherLabel = translated("teacher_chat_author_label", "Teacher");
        if (hidesNames()) {
            return hiddenChatAuthorName(message, {
                memberLabels: participantNames,
                teacherLabel,
                translate:    translateInstant,
            });
        }
        if ($ctrl.isTeacherMessage(message)) {
            return teacherLabel;
        }
        return participantNames[message?.uid] || message?.authorName
            || $ctrl.getUserName(message?.uid);
    };

    // Tabs, when the panel is not tall enough for both parts.

    $ctrl.isTabSelected = function(tab) {
        return $ctrl.activeTab === tab;
    };

    $ctrl.selectTab = function(tab) {
        $ctrl.activeTab = tab === "chat" ? "chat" : "answers";
        if ($ctrl.isChatVisible()) {
            markMessagesSeen();
        }
    };

    $ctrl.isChatVisible = function() {
        return !$ctrl.useTabs || $ctrl.activeTab === "chat";
    };

    $ctrl.unreadCount = function() {
        return $ctrl.isChatVisible()
            ? 0
            : unreadMessageCount($ctrl.chatMessages, seenMessageIds, $ctrl.isTeacherMessage);
    };

    // The splitter between the answers and the chat.

    function splitElements() {
        const root = $element?.[0];
        return {
            group:    root?.querySelector?.(".response-detail-group") || null,
            answers:  root?.querySelector?.(".response-detail-answers") || null,
            splitter: root?.querySelector?.(".response-detail-splitter") || null,
        };
    }

    function availableSplitHeight() {
        const { group, splitter } = splitElements();
        return (group?.clientHeight || 0) - (splitter?.offsetHeight || 0);
    }

    function currentAnswersHeight() {
        return $ctrl.answersHeight ?? splitElements().answers?.offsetHeight ?? 0;
    }

    function moveSplitter(height, available) {
        const clamped = clampSplitHeight(height, available);
        if (clamped === null) {
            return;
        }
        $ctrl.answersHeight = clamped;
        $ctrl.splitRatio = Math.round(100 * clamped / available);
    }

    $ctrl.answersStyle = function() {
        return !$ctrl.useTabs && $ctrl.answersHeight !== null
            ? { flex: `0 1 ${$ctrl.answersHeight}px` }
            : {};
    };

    $ctrl.startSplitDrag = function(event) {
        if (!event || event.button !== 0 || typeof $window?.addEventListener !== "function") {
            return;
        }
        event.preventDefault();
        if (stopSplitDrag) {
            stopSplitDrag();
        }

        const startY = event.clientY;
        const startHeight = currentAnswersHeight();
        const available = availableSplitHeight();
        const onMove = moveEvent => {
            applyAsync(() => moveSplitter(startHeight + moveEvent.clientY - startY, available));
        };
        const onUp = () => stopSplitDrag?.();

        $window.addEventListener("mousemove", onMove);
        $window.addEventListener("mouseup", onUp);
        stopSplitDrag = () => {
            $window.removeEventListener("mousemove", onMove);
            $window.removeEventListener("mouseup", onUp);
            stopSplitDrag = null;
        };
    };

    $ctrl.onSplitterKeydown = function(event) {
        const step = { ArrowUp: -SPLIT_KEYBOARD_STEP, ArrowDown: SPLIT_KEYBOARD_STEP }[event?.key];
        if (!step) {
            return;
        }
        event.preventDefault();
        moveSplitter(currentAnswersHeight() + step, availableSplitHeight());
    };
}

export default {
    bindings: {
        // The group's summary row of the live table.
        group:          "<",
        // The phase, with its items (`phaseData.items`).
        phaseData:      "<",
        // Whether the teacher can write: only in the current phase of an
        // activity that is not finished. Otherwise the chat is read-only.
        canUseLiveChat: "<",
        // Whether the dashboard hides the students' names (#897).
        hideNames:      "<",
        // The activity case's videos (#785), for the videos in the items.
        caseVideos:     "<",
        // Tabs instead of a split, when the panel is not tall enough.
        useTabs:        "<",
        // The tab to open on: "answers" (the default) or "chat".
        initialTab:     "<",
    },
    controller: ["$scope", "$translate", "$window", "$element", "ActivityStateService",
        "TeacherGroupChatService", GroupResponseDetailController],
    templateUrl: "/assets/static/views/teacher/fragments/group-response-detail.template.html",
};
