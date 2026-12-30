# frontend-shared

Frontend code that more than one EthicApp app uses (#1508, epic #1501): plain ES modules and React components, with their tests. `ethicapp-student/frontend` and the React teacher app (`ethicapp/teacher-app/`) use it, and the AngularJS teacher app (`ethicapp/frontend/`) imports the rich text editor's ProseMirror helpers (#1550).

The folder has no `package.json` and no `node_modules`. Each consuming app imports it through an alias, installs the packages it needs, and runs its tests.

## Layout

| Folder | Contents |
| --- | --- |
| `rich-text/` | `RichText.jsx`, which renders teacher-written text by content type; `richText.js`, the parser bound to markdown-it; `richTextElements.js`, the tree-to-elements mapping (#764, #766, #786). |
| `rich-text-editor/` | `RichTextEditor.jsx`, the React editor of teacher-written texts, and its stylesheet `richTextEditor.css`; the ProseMirror modules it shares with the AngularJS editor (`ethicapp/frontend/assets/js/components/rich-text-editor.component.js`): `richTextEditorSchema.js`, the document model; `richTextMarkdown.js`, loading text by content type and saving it as Markdown; `richTextEditorVideo.js`, case videos (insertion, the trailing paragraph, the card); `richTextEditorState.js`, the state, commands, shortcuts, toolbar and the editable area's attributes (#767, #787, #1550). |
| `videos/` | `VideoFacade.jsx`, the YouTube facade; `videoFacade.js`, its pure helpers; `CaseVideosContext.jsx`, the case's video metadata by id (#786). |
| `case-material/` | `CaseDocumentViewer.jsx` and `caseDocument.js`, the rendered case pages with the protected PDF as fallback; `CaseMaterial.jsx` and `caseMaterial.js`, the case's videos and Google documents (#788, #794). |
| `participant-items/` | What draws an item of a phase to a participant and checks an answer (#1551): `itemRenderers.js`, the renderer registry by item type and definition schema; `SemanticDifferentialItemForm.jsx`, `PreviousPhaseResponsesAccordion.jsx`, `UnavailableItemView.jsx` and `PhaseInstructions.jsx`; `semanticDifferentialAnswer.js`, the server's response rules; `phaseItems.js` and `phaseInstructions.js`, pure helpers on a phase's item instances. See "Participant items" below. |
| `participant-phase/` | What the phase page shows around the items (#1560): `PhaseTimer.jsx` and `phaseTimerText.js`, the timer's strip, states and words; `ChatMessageList.jsx`, `chatMessageView.js` and `AtsFeedbackBubble.jsx`, the group chat's messages. See "Participant phase" below. |
| `i18n/` | `translator.js`, the catalog translator (`t(key, params)`, `{{ name }}` placeholders); `i18nContext.js`, the `{ locale, t }` context the components read; `locales.js`, the canonical locale rule (`es`, `es_*` → `es_CL`, else `en_US`) and the browser's preference under it; `catalogs.js`, catalog helpers (`mergeCatalogs`, `catalogText`, `placeholdersOf`); `componentCatalogs.js`, the shared components' own texts in both locales (#1509). |
| `api/` | `apiErrorKinds.js`, the kinds of failed API call (`expired`, `forbidden`, `unavailable`, `network`, `timeout`, `application`) that each app's own error classifier returns (#626, #1510). |
| `realtime/` | `realtimeConnectionMonitor.js`, which turns Socket.IO connection failures into a realtime issue after an HTTP session check, with the app's error classifier injected (#1510). |
| `tooling/` | `shared-config.mjs`, the aliases and peer dependencies; `node-test-aliases.mjs`, the same aliases for the Node test runner. |

Tests sit in `__tests__/` beside the code. Pure logic lives in `.js` modules, tested in `*.node-test.mjs` files that the Node test runner checks without a browser or a JSX transform; `ethicapp-student/frontend` runs them, except those of `rich-text-editor/`, which import ProseMirror, which the student app does not install: `ethicapp/frontend` runs those. Component rendering tests are `*.test.jsx` files, which the teacher app's Vitest suite runs with Testing Library on happy-dom (#1512, `TESTING.md` section 1.1).

## Aliases

| Alias | Folder |
| --- | --- |
| `@ethicapp/shared/...` | `frontend-shared/` |
| `@ethicapp/common/...` | `ethicapp/common/modules/` |

The rich text parser (`rich-text.js`) and the URL modules (`youtube-urls.js`, `google-document-urls.js`) stay in `ethicapp/common/modules/` because the backend and the AngularJS teacher app import them too. Shared code imports them through `@ethicapp/common`, and imports its own files with relative paths. `tooling/shared-config.mjs` defines both aliases once, as absolute paths computed from its own location.

## Package resolution

Shared files import `react` and `markdown-it`, but no `node_modules` sits above `frontend-shared/`, so a lookup that starts from a shared file finds nothing, or finds an unrelated copy at the repository root. Each tool is told to resolve those imports from the consuming app:

- **Vite.** `resolve.alias` maps the aliases, and `resolve.dedupe` lists the peer dependencies, so Vite resolves them from the app's root and the bundle holds one React. `server.fs.allow` adds both folders, so the dev server serves them and nothing else outside the app.
- **Node test runner.** The app's `npm test` loads a setup file with `node --import`, which calls `registerSharedAliases` from `tooling/node-test-aliases.mjs` with the app's `package.json`. Its `module.registerHooks` resolve hook maps the aliases, and resolves a bare import made from a shared file as if the app had made it. Node propagates `--import` to the processes that run each test file.

- **esbuild (the AngularJS bundle).** `ethicapp/scripts/build-frontend-assets.sh` and `watch-frontend-assets.sh` pass `--alias:@ethicapp/shared=/frontend-shared` and `--alias:@ethicapp/common=/app/common/modules`, and set `NODE_PATH` to the app's `node_modules`, where esbuild looks for a bare import that finds no `node_modules` above the importing file. Those are the container paths: the image's final stage copies `frontend-shared/` to `/frontend-shared`, where the development container mounts it, and `scripts/build-ethicapp-assets.sh` mounts it there too.

The tooling modules use the `.mjs` extension so that Node and Vite's config loader read them as ES modules where no `package.json` declares `"type": "module"`, as inside the image build stages.

## Peer dependencies

Each consuming app declares these in its `dependencies`:

| Package | Version |
| --- | --- |
| `markdown-it` | `^15.0.3` |
| `react` | `^19.2.4` |

An app that uses the rich text editor (`rich-text-editor/`) also declares these, which are `RICH_TEXT_EDITOR_PEER_DEPENDENCIES`, with the versions of the AngularJS teacher app (`ethicapp/frontend/package.json`):

| Package | Version |
| --- | --- |
| `prosemirror-commands` | `^1.7.2` |
| `prosemirror-history` | `^1.5.1` |
| `prosemirror-keymap` | `^1.2.3` |
| `prosemirror-model` | `^1.25.12` |
| `prosemirror-schema-list` | `^1.5.1` |
| `prosemirror-state` | `^1.4.4` |
| `prosemirror-view` | `^1.42.7` |

ProseMirror breaks with two copies of `prosemirror-model` in one bundle, so the app lists them in `resolve.dedupe` too, as `ethicapp/teacher-app/vite.config.js` does.

`SHARED_PEER_DEPENDENCIES` and `RICH_TEXT_EDITOR_PEER_DEPENDENCIES` in `tooling/shared-config.mjs` are the lists the tooling and the checks read; change them together with these tables. `sharedDependencyProblems(packageJson)` reports each package an app leaves out or declares with another major version or a lower minimum, and each app runs it on its own `package.json` in a test.

## What the components expect from the app

- **Translations.** `RichText` and `VideoFacade` read `t` from `I18nContext` (`i18n/i18nContext.js`), so the app provides that context with its own translator. `CaseDocumentViewer` and `CaseMaterial` take `t` as a prop. The keys they use are under `sessionDetail.`, and the phase timer's under `phaseTimer.` (#1560); `i18n/componentCatalogs.js` holds their texts in `es_CL` and `en_US`, and a test checks that every key of those groups a shared file uses is there, and that it holds no other. Each app merges `COMPONENT_CATALOGS` under its own with `mergeCatalogs`, as the teacher app (`ethicapp/teacher-app/src/i18n/catalogs.js`) and the student app (`ethicapp-student/frontend/src/i18n/translations.js`) do. The student app's catalogs still hold their own copy of the texts of the components shared before #1551, and of the keys its own views also use; a student test checks that those copies match.
- **The rich text editor.** `RichTextEditor` reads `t` from `I18nContext`, with the teacher catalogs' keys that the AngularJS editor uses (`rich_text_*`, `rich_text_editor_video_*`, `case_videos_source_youtube`, `case_videos_duration`), so an app other than the teacher app would need those texts; `ethicapp/teacher-app/src/i18n/__tests__/richTextEditorKeys.test.js` checks them. It imports its own stylesheet (Bootstrap 5 variables) and uses Font Awesome icons. The case's videos come from the app: `pickVideo()` opens the app's picker and resolves with `{ videoId, title }` or null, and `videoStatus(videoId)` gives each card's `{ duration, warningKey }`, which the teacher app takes from `embeddedVideoStatus` of the AngularJS helpers (`@ethicapp/teacher-helpers/case-video-embeds.js`). The component's JSDoc lists its props.
- **Video metadata.** `VideoFacade` reads durations and availability from `CaseVideosProvider` (`videos/CaseVideosContext.jsx`); outside a provider, no video has metadata.
- **Styles.** The components use Bootstrap 5 classes and the `rich-text`, `video-facade*`, `case-material*` and `case-document-*` classes, whose rules are still in `ethicapp-student/frontend/src/styles/student.css`. A second app needs those rules too, until they move here.

## Participant items

`participant-items/` holds the views of a phase's items as participants see them (#1551), so the student app and the design editor's participant preview (#1560) render the same thing. The components keep no data, call no API and import nothing from either app: the app passes the item instance, the answer to show and callbacks, and keeps drafts and submissions itself. The student app's `PhaseView.jsx` (loads previous responses, chat) and `SemanticDifferentialItemView.jsx` (drafts, submission, the draft note after the deadline) stay in the student app and use these.

An item instance is the object a phase lists: `{ itemInstanceId, itemType, definitionSchema, definition, order }`. Every component takes `t(key, params)` as a prop; the texts are under `sessionDetail.` in `i18n/componentCatalogs.js`.

**`itemRenderers.js`.** `resolveItemRenderer(item)` returns the renderer id of an item (`ITEM_RENDERERS.semanticDifferential`), or null for an item the app cannot show: an unknown type, or a definition schema its renderer does not read. `phaseItemViews(phase)` lists `{ item, itemInstanceId, renderer, first }` for a phase's items in order. Each app maps renderer ids to its own components, and shows `UnavailableItemView` for null.

**`SemanticDifferentialItemForm`.**

| Prop | Meaning |
| --- | --- |
| `item` | The item instance. The form reads `itemInstanceId` (field ids) and `definition` (`semantic-differential/v1`: question, poles, points, justification rules). |
| `answer` | `{ value, justification }` to show; `value` is an integer or null. |
| `onAnswerChange(change)` | Called with `{ value }` or `{ justification }` when the participant changes a field. |
| `onSubmit()` | Called by the submit button. |
| `readOnly` | Locks the scale, the justification and the submit button (a phase that is over). |
| `submitDisabled` | Locks only the submit button, so the fields stay fillable (the preview). |
| `submitting`, `externalResponseProcessing` | Lock the submit button and change its label. |
| `feedback` | `{ type, message }`, an alert beside the button (`type` is a Bootstrap contextual class), or null. |
| `draftNote` | `{ kind, text }`, a note about the draft (`kind`: `sending`, `sent`, `kept` or `open`), or null. |
| `previousResponses` | `{ enabled, loading, error, data, useAnonymousLabels }`, or null. When `enabled`, the form shows `PreviousPhaseResponsesAccordion` with `data`, the body of GET `/phases/:id/user_group/:user_id/previous_responses`. The preview can pass sample data. |
| `chatAction` | A node shown left of the submit button (the student app's chat button). |

The justification field, its word count and its minimum show when the definition has `just_required: true`; the preview needs only a definition that asks for one.

**`PreviousPhaseResponsesAccordion`.** `previousResponses` (the data above), `item`, `useAnonymousLabels`, `loading`, `errorMessage` and `t`. It keeps only which phases are open.

**`UnavailableItemView`.** `chatAction` and `t`.

**`PhaseInstructions`.** `phase` and `t`; it reads `instructions`, `instructionsContentType` and the legacy `question` (`phaseInstructions.js`), and shows nothing when they are empty.

**Answer rules.** `semanticDifferentialAnswer.js` applies the rules of the server's item type registry: `answerProblem(definition, answer)`, `responseBody(answer)`, `savedAnswer(response)`, `effectiveAnswer(draft, saved)` and the helpers they use.

**Styles.** These components have no rules of their own: they use Bootstrap 5 classes, Font Awesome's solid icons and `RichText`'s `rich-text` class. What makes them look as they do in the student app is that app's theme in `ethicapp-student/frontend/src/styles/student.css`: the EthicApp primary color (`--bs-primary`, the `.btn-primary` variables), the Nunito font and the `.rich-text` rules. Those rules style the whole student app, so they stay there; a view that must look the same elsewhere, such as the participant preview, applies the same values within its own frame.

## Participant phase

`participant-phase/` holds the parts of the student app's phase page around the items that the design editor's participant preview (#1560) also draws. Like the participant items, they keep no data and call no API.

**`PhaseTimer`.** `timer`, `visible` and `t`. `timer` is the snapshot to show: `state` (one of `TIMER_STATES`), `display` (the digits), `remainingSeconds`, `extended` and `announcement`, which the student app's `useActivityPhaseTimer` counts from the server's clock and the preview gives still, from the phase's duration. `phaseTimerText.js` holds the states, `formatRemaining`, `remainingParts`, `spokenRemaining` and `phaseTimerAnnouncement`; the student app's `utils/phaseClock.js` keeps the clock and re-exports them. Its texts are the `phaseTimer.` group of the component catalogs, which moved there whole.

**`ChatMessageList`.** `messages`, `participantsByUserId`, `isAnonymous`, `userId`, `readOnly`, `onReply(messageId)` and `t`: the group chat's messages as the student app shows them, with authors (`resolveDisplayName` in `chatMessageView.js`), times, replies nested up to three levels, an external agent's Markdown and the argument tutor's feedback (`AtsFeedbackBubble`). The student app's `PhaseChatOverlay.jsx` keeps the overlay, loading and sending, the composing signals and the composer.

**Styles.** `PhaseTimer`'s rules (`phase-timer*`) are in `ethicapp-student/frontend/src/styles/student.css`, which positions it under the student app's top bar; the preview repeats them within its own frame. The chat's messages use Bootstrap classes and inline colors only.

## Using it from an app

1. **Vite.** In `vite.config.js`, import `SHARED_ALIASES` and `SHARED_PEER_DEPENDENCIES` from `tooling/shared-config.mjs` with a relative path, and set `resolve.alias`, `resolve.dedupe` and `server.fs.allow` as `ethicapp-student/frontend/vite.config.js` does.
2. **Tests.** For the Node tests, add a setup file that calls `registerSharedAliases(new URL('../package.json', import.meta.url))`, as `ethicapp-student/frontend/test/register-shared-aliases.mjs` does. Load it with `node --import` in the `test` script, and add the shared tests to the glob: `"<relative path>/frontend-shared/**/*.node-test.mjs"`. For the component tests, extend the app's Vite config with Vitest, add `<relative path>/frontend-shared/**/*.test.{js,jsx}` to `test.include`, and list the testing packages in `resolve.dedupe`, as `ethicapp/teacher-app/vitest.config.js` does.
3. **Dependencies.** Declare the peer dependencies above, and add a test that asserts `sharedDependencyProblems(packageJson)` is empty, as `ethicapp-student/frontend/src/__tests__/sharedFrontendDependencies.node-test.mjs` does. An app that uses the rich text editor also checks `sharedDependencyProblems(packageJson, RICH_TEXT_EDITOR_PEER_DEPENDENCIES)`, as `ethicapp/teacher-app/src/__tests__/sharedFrontendDependencies.test.js` does.
4. **Image.** The images build from the repository root. Keep the repository layout in the build stage, `COPY frontend-shared` to the same relative path, and copy only the modules of `ethicapp/common/modules/` that shared code imports, as `ethicapp-student/Dockerfile` does. The shared tests also read `canonical-schemas/rich-text`.
5. **Development container.** A dev container that mounts only the app's folder must also mount `frontend-shared/` and `ethicapp/common/modules/` at the same paths relative to the app.
