// A limited rich text editor for teacher-written texts (#767): bold, italic,
// bulleted and numbered lists, line breaks and clear formatting. It loads
// text by its content type and reports every change as text/markdown, in the
// CommonMark subset of canonical-schemas/rich-text/README.md.
//
// Bindings: `text` and `contentType` (one-way: the parent stores what
// `onChange({ text, contentType })` reports), `label` and `placeholder` for
// the editable area, and `invalid` for the warning style.
//
// `videos` (#787) takes the case's videos (`GET /cases/:id`). When it holds
// any, the toolbar offers "Insert a case video", which opens a dialog to
// choose one. Video cards show their duration from it, and warn about videos
// it does not hold. Leave it unset where the case is unknown.
//
// The editor's schema, commands, toolbar buttons and Markdown conversion are
// in frontend-shared/rich-text-editor/, which the React RichTextEditor uses
// too (#1550).

import { EditorView } from "prosemirror-view";

import { TEXT_MARKDOWN } from "../../../../common/modules/text-content-types.js";
import { markdownFromDoc } from "@ethicapp/shared/rich-text-editor/richTextMarkdown.js";
import {
    EDITOR_COMMANDS, TOOLBAR_GROUPS, contentAttributes, createEditorState, shortcutPrefix,
    toolbarState,
} from "@ethicapp/shared/rich-text-editor/richTextEditorState.js";
import {
    VideoCardView, insertVideo,
} from "@ethicapp/shared/rich-text-editor/richTextEditorVideo.js";
import { embeddedVideoStatus } from "../helpers/case-video-embeds.js";

function RichTextEditorController($element, $scope, $rootScope, $translate,
    CaseVideoPickerService) {
    const vm = this;
    let view = null;
    let lastEmitted;
    let stopListening = null;
    // Whether the teacher has placed the cursor in the current text.
    let hasCursor = false;

    vm.active = {};
    vm.shortcutKey = shortcutPrefix();

    // A new object each time, so that setting it redraws every video card.
    function nodeViews() {
        const context = {
            translate: key => $translate.instant(key),
            status:    videoId => embeddedVideoStatus(vm.videos, videoId),
        };
        return {
            video: (node, editorView, getPos) => new VideoCardView(node, editorView, getPos,
                context),
        };
    }

    function attributes(state) {
        return contentAttributes(state, { label: vm.label, placeholder: vm.placeholder });
    }

    function refreshToolbar(state) {
        vm.active = toolbarState(state);
    }

    vm.run = function(name) {
        if (!view) {
            return;
        }
        EDITOR_COMMANDS[name](view.state, view.dispatch, view);
        view.focus();
    };

    vm.hasVideos = function() {
        return Array.isArray(vm.videos) && vm.videos.length > 0;
    };

    // Inserts the chosen video at the cursor, or at the end when the text was
    // never focused, so it has no cursor of the teacher's. Dismissing the
    // dialog gives the focus back to where it was.
    vm.openVideoDialog = function() {
        if (!view || !vm.hasVideos()) {
            return;
        }
        const atEnd = !hasCursor;
        CaseVideoPickerService.open(vm.videos).then(choice => {
            if (!view || !choice) {
                return;
            }
            insertVideo(choice, { atEnd })(view.state, view.dispatch);
            view.focus();
        }, () => {});
    };

    function redrawVideoCards() {
        view?.setProps({ nodeViews: nodeViews() });
    }

    vm.$postLink = function() {
        lastEmitted = vm.text;
        view = new EditorView($element[0].querySelector(".rich-text-editor-host"), {
            state:           createEditorState(vm.text, vm.contentType),
            nodeViews:       nodeViews(),
            attributes,
            handleDOMEvents: {
                focus() {
                    hasCursor = true;
                    return false;
                },
            },
            dispatchTransaction(transaction) {
                const state = view.state.apply(transaction);
                view.updateState(state);
                $scope.$evalAsync(() => {
                    refreshToolbar(state);
                    if (!transaction.docChanged) {
                        return;
                    }
                    const text = markdownFromDoc(state.doc);
                    if (text !== lastEmitted) {
                        lastEmitted = text;
                        vm.onChange({ text, contentType: TEXT_MARKDOWN });
                    }
                });
            },
        });
        refreshToolbar(view.state);
        // Card labels are read when cards are drawn: draw them again once
        // translations load or the language changes.
        stopListening = $rootScope.$on("$translateChangeEnd", redrawVideoCards);
    };

    vm.$onChanges = function(changes) {
        if (!view) {
            return;
        }
        // Reload only for text that did not come from this editor.
        if (changes.text && changes.text.currentValue !== lastEmitted) {
            lastEmitted = changes.text.currentValue;
            hasCursor = false;
            view.updateState(createEditorState(vm.text, vm.contentType));
            refreshToolbar(view.state);
        }
        if (changes.label || changes.placeholder) {
            view.setProps({ attributes });
        }
        if (changes.videos) {
            redrawVideoCards();
        }
    };

    vm.$onDestroy = function() {
        stopListening?.();
        view?.destroy();
        view = null;
    };
}

function toolbarButton({ name, icon, label, shortcut, pressable }) {
    const title = shortcut
        ? `{{ '${label}' | translate }} ({{ $ctrl.shortcutKey }}${shortcut})`
        : `{{ '${label}' | translate }}`;
    const pressed = !pressable
        ? ""
        : `aria-pressed="{{ $ctrl.active.${name} ? 'true' : 'false' }}"
                ng-class="{ active: $ctrl.active.${name} }"`;
    return `
            <button type="button" class="btn btn-default btn-sm" title="${title}"
                ${pressed}
                ng-mousedown="$event.preventDefault()"
                ng-click="$ctrl.run('${name}')">
                <i class="fa-solid ${icon}" aria-hidden="true"></i>
                <span class="sr-only">{{ '${label}' | translate }}</span>
            </button>`;
}

const richTextEditorComponent = {
    bindings: {
        text:        "<",
        contentType: "<",
        label:       "@",
        placeholder: "@",
        invalid:     "<",
        videos:      "<?",
        onChange:    "&",
    },
    template: `
    <div class="rich-text-editor" ng-class="{ 'rich-text-editor-invalid': $ctrl.invalid }">
        <div class="btn-toolbar rich-text-editor-toolbar" role="toolbar"
            aria-label="{{ 'rich_text_toolbar_label' | translate }}">
${TOOLBAR_GROUPS.map(group => `
            <div class="btn-group" role="group">${group.map(toolbarButton).join("")}
            </div>`).join("")}
            <div class="btn-group" role="group" ng-if="$ctrl.hasVideos()">
                <button type="button" class="btn btn-default btn-sm rich-text-editor-insert-video"
                    aria-haspopup="dialog"
                    ng-mousedown="$event.preventDefault()"
                    ng-click="$ctrl.openVideoDialog()">
                    <i class="fa-solid fa-film" aria-hidden="true"></i>
                    {{ 'rich_text_editor_video_insert' | translate }}
                </button>
            </div>
        </div>
        <div class="rich-text-editor-host"></div>
    </div>
    `,
    controller: [
        "$element", "$scope", "$rootScope", "$translate", "CaseVideoPickerService",
        RichTextEditorController,
    ],
};

export default richTextEditorComponent;
