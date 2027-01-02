# Designs area

The teacher's designs pages (epic #1505). This folder holds the API client and the editor's document model (#1552), the library and the create page (#1553), the share switch that the library and the viewer mount, the viewer (#1554), and the design editor (#1555 to #1560).

The old hash routes `/home#!/designs`, `/home#!/designs/new`, `/home#!/designs/:id` and `/home#!/designs/:id/edit` lead here with their query (`GET /home` redirects to `/teacher/`, and `src/router/legacyHashRoutes.js` replaces the `#!` route, #1622). The plain helpers live beside the code that uses them, each with its Vitest suite; those the launch wizard and the cases pages also use are in `model/` (`listedDesign.js`, `launchDesignList.js`, `phaseDuration.js`, `serviceConfigurationForm.js`, `serviceConfigurationSummary.js`) and `library/designActionFeedback.js`. Where a setting is stored as the earlier editor stored it, the text below says so: designs written before keep the same shape.

## Links (`designLinks.js`)

Every link to a design's viewer, its editor and the launch wizard goes through one target function:

| Function | Leads to |
| --- | --- |
| `designsLibraryTarget({ tab, status, q })`, `newDesignTarget({ caseId })` | `/designs`, `/designs/new` |
| `designViewerTarget(id)`, `designEditorTarget(id)` | `/designs/:id`, `/designs/:id/edit` |
| `launchWizardTarget(id?)` | `/activities/new[/:id]`, the React launch wizard (#1581) |
| `casePageTarget(id)`, `newCaseTarget()` | re-exported from `src/cases/caseLinks.js` (#1602): `/cases/:id`, `/cases/new` |

A target is a router path below `/teacher/`, such as `/designs/7/edit`, as in the case and activity targets. The router's `<Link to={target}>` draws one and its `navigate(target)` goes to one. `reactHref(target)` (`src/shell/navigation.js`) is a target's full URL, `/teacher/designs/7/edit`, for a plain link that leaves the router (a new tab): the case page links of `CaseSearchSelector`, `ChosenCasePreview`, `CasePublicationDialog` and the dashboard rail's `ActivityCard` use it. `browserLocation.assign` is a full navigation that tests can watch; only the dashboard bar's `ActivityControls` uses it, when no router is around.

## Library (`library/`) and create page (`create/`)

`/teacher/designs` (`DesignsLibraryPage.jsx`) and `/teacher/designs/new` (`NewDesignPage.jsx`), after `docs/design/designs-index/` (epic #966). They use the plain helpers of `library/` (`designsTable.js`, `designsSharedTable.js`, `designsFilters.js`, `designStatus.js`, `designActionFeedback.js`), `model/listedDesign.js` and `src/cases/model/newDesignFromCase.js`. Both pages take a `services` prop (`library/libraryServices.js`), the API modules, so tests pass modules over a fake client (`library/__tests__/designsTestSupport.jsx`).

- The library keeps its tab, status filter and search in the URL (`?tab=`, `?status=`, `?q=`): a chip adds a history entry, typing replaces it.
- The create page (#1644, built from `docs/design/design-create/` and its decisions of 2027-01-01) is a short page in the case editor's style, with the case editor's bar, state, problem summary, end actions and leave question (see `src/cases/README.md`, "What a page uses"):
  - `NewDesignPage.jsx` holds the form's state and the creating; `NewDesignCaseSection.jsx` is the "Caso" card (the notices of `?caseId=` and of a refused create as warnings, "Ver casos archivados", "Reintentar" through `useCasePreselection`'s `retry`, then the search or the preview); `NewDesignDataSection.jsx` is the "Título, idioma y etiquetas" card; `AfterCreatingNote.jsx` is "Después de crear", beside the form from 1200 px and under it below.
  - The title is required; the case and the tags are optional. `?caseId=` preselects a case (#1019), drops the parameter without a history entry and focuses the title once the case loads.
  - The language follows the chosen case until the teacher picks one by hand, else the profile's (`newDesignLanguage` in `newDesignForm.js`, decision 3); the help text says when it came from the case. Until the languages list and the UI locale are known (`localeSettled` of the i18n provider), and no case gives the language, the field is disabled and says "Cargando...", and "Crear diseño" waits, so it shows no language the teacher did not choose (#1654).
  - A missing title shows the problem summary, focused, and the bar's count, and creates nothing. Leaving with a case chosen or anything typed asks first; the case of the address and the language's default do not count. "Cancelar" goes back to the page before, or to the library without one.
  - Creating opens the editor through `designEditorTarget` with `replace`, so Back from the editor returns to where the teacher started and cannot create a second design.
- `CaseSearchSelector.jsx` has two variants (`CASE_SELECTOR_VARIANTS` in `caseChoice.js`). The design editor's `CaseField` uses the default, `line`: the case's label in the field, plain results and the "Caso actual" line. The create page uses `preview`: result rows with the match in bold, the authors, the language, "Privado" or "Compartido" and "De otro docente" (`CaseResultRow.jsx`), a last line with the count and "Crear caso", "Tus casos recientes" on focus from GET `/cases` (`useRecentCases.js`, the five changed last), and the chosen case as `ChosenCasePreview.jsx` with "Ver caso", "Cambiar caso" and "Quitar". `caseChoice.js` holds the plain helpers.

## Share switch (`share/`)

`share/DesignShareSwitch.jsx` shares a design with other teachers or stops sharing it. The library's Compartido column mounts it, and so does the viewer, with the switch's visible label.

| Prop | |
| --- | --- |
| `design` (required) | the design as GET `/designs` lists it or GET `/designs/:id` answers it: `id`, `visibility`, `archived`, `complete`, `available`, `caseId`, and `associatedCase` when the list gives it (otherwise the switch reads GET `/designs/:id/case`) |
| `title` | the design's title, for the accessible name `<designs_share_switch_label>: <title>` |
| `showLabel` | draws `designs_share_switch_label` as visible text before the switch, a `<label>` for it, so clicking the text toggles the switch (#1638). The viewer sets it; the library does not, since its column header labels the switch. The accessible name stays the `aria-label` above, which starts with the visible text |
| `onChanged({ visibility, associatedCase })` (required) | after a change: the new visibility, and the case as the publication dialog saved it (else null); the caller updates its copy, since the switch shows `design.visibility` |
| `onNotice(notice)` | why sharing failed, a notice of `library/designActionFeedback.js` (`{ messageKey, params, tone, actions }`, tone `danger` or `warning`); without it the switch shows the message under itself |
| `disabled` | the caller's own reason to hold the switch |

The switch is disabled, with the reason as its title and description, for an archived design, one with errors and one not available yet (`sharingState` of `library/designsTable.js`). Sharing a design whose case is not public, or whose server refuses with `CASE_VISIBILITY_REQUIRED`, opens `CasePublicationDialog.jsx`: the case's summary, its visibility, license and rights, and the notice of the Cases page (`case_publication_notice_body`, `case_publication_notice_private_later`): once public, the case stays readable by the teachers who used it in their designs (epic #923). Saving the dialog saves the case's sharing (PATCH `/cases/:id/sharing`) and then shares the design. The flow itself is `share/designPublication.js`.

## API (`api/`)

One module per backend controller, each a factory over an API client (`src/api/apiClient.js`) plus an instance over `teacherApi` for the pages. Tests build their own client with a fake fetch (`api/__tests__/apiTestSupport.js`). The cases client (`search`, `byId`, `updateSharing` and the rest) and the case analyses client, whose `get` the claim typology reads, are in `src/cases/api/` (#1602; see its README).

| Module | Methods | Routes |
| --- | --- | --- |
| `designsApi.js` | `list()`, `get(id)`, `getWithTags(id)`, `create(fields)`, `update(id, fields)`, `togglePublic(id)`, `setArchived(id, archived)`, `duplicate(id)`, `remove(id)`, `isValid(id)`, `aiServices(id)` (the launch wizard's, #1581), `designCase(id)`, `checkCaseInputs({ design, caseId, designId })`, `licenses()`, `languages()` | `controllers/designs.js` |
| `designAnalysesApi.js` | `list(id)`, `get(id, serviceId)`, `save(id, serviceId, document)`, `generate(id, serviceId)` | `controllers/design-analyses.js` |
| `externalServicesApi.js` | `catalog({ scopes, locale })`, `registeredIds()`, `instanceConfiguration(serviceId, { locale })` | `controllers/external-services.js` |
| `tagsApi.js` | `search(query, { scope = 'design', locale })` | `controllers/tags.js` |
| `activitiesApi.js` | `list()` | `GET /activities` |

Methods resolve the useful part of the answer. A refusal rejects with the client's `ApiError`; `designRefusalOf(error)` in `designRefusals.js` returns `{ code, status, message, ... }` for the known codes and null for anything else:

- `DESIGN_CHANGED` carries `contentRevision`, the stored revision (null from the analyses route);
- `MISSING_CASE_INPUTS` and `INVALID_SERVICE_CONFIGURATION` carry `errors` and `warnings`;
- `INVALID_DESIGN_DOCUMENT` carries `errors`, each `{ code, path, phaseKey?, itemKey? }`;
- `DESIGN_ANALYSIS_DOCUMENT_INVALID` carries `errors` (the server's `details`);
- `DESIGN_CASE_LOCKED`, `DESIGN_IN_USE`, `DESIGN_CASE_NOT_IMPORTABLE`, `CASE_VISIBILITY_REQUIRED`, `CASE_NOT_AVAILABLE`, `INVALID_EXPECTED_CONTENT_REVISION` and the other analysis codes carry only their code.

Things the server does that callers must know:

- `update` and `create` require `caseId` (null for none) and `tagIds` (an array) and throw a TypeError without them, because PATCH `/designs/:id` stores a missing `caseId` as no case and missing `tagIds` as no tags.
- `update` sends `expectedContentRevision` unless it is null or undefined, and resolves the new `contentRevision`, with `complete` and `completenessErrors`, the completeness the save stored (#1559; null when the answer has none).
- GET `/designs/:id` has no tags. `getWithTags(id)` reads the list as well and adds the design's tags.
- `catalog` sends one `scope` parameter per scope; the server reads a comma-joined value as one unknown scope.

## Model (`model/`)

Plain functions over `ethicapp-design/v2` documents, with no React; `model/index.js` exports them all. Operations never change the document they receive, and copy only what changes, so untouched phases and items keep their identity. They use the helpers `model/phaseEditionHelpers.js` and `model/contextItems.js`, and the common templates and limits through `@ethicapp/common`.

Every operation answers one of:

- `{ ok: true, document, change }`, with `change` null and `document` the same object when nothing changed (a move to where the phase already is);
- `{ ok: false, reason, ...details }`, `reason` from `OPERATION_REFUSALS`. `item-limit-reached` comes with `{ phaseKey, itemType, limit }`.

| Operation | Notes |
| --- | --- |
| `addPhase(document)` | an individual phase with no items, at the end |
| `duplicatePhase(document, phaseKey)` | right after it; new keys for the phase and its items; context items remapped to the copies |
| `movePhase(document, phaseKey, toIndex)` | to a position (clamped); `prevPhasesResponse` keeps only earlier phases |
| `deletePhase(document, phaseKey)` | its key leaves the later phases' `prevPhasesResponse` |
| `addItem(document, phaseKey, itemType, { index })` | types in `ADDABLE_ITEM_TYPES`; refused past the per-phase limit |
| `duplicateItem(document, itemKey)` | right after it, new key; refused past the limit |
| `moveItem(document, itemKey, toPhaseKey, toIndex)` | one operation, within a phase or to another; into another phase it is refused past the limit there |
| `deleteItem(document, itemKey)` | its key leaves the phase's context items |
| `setField(document, path, value, { typing })` | `undefined` deletes the property |
| `editPhase(document, phaseKey, edit, { path })`, `editItem(document, itemKey, edit, { path })` | `edit(copy, document)` writes into a deep copy, for helpers such as `updatePhaseMode` or `setContextItemSelected` |

Queries for the UI: `findPhase`, `findItem`, `itemLabel`, `phaseDeletionImpact` (frame E's list), `addItemRefusal`, `duplicateItemRefusal`, `moveItemRefusal`.

Context items (`externalServices.contextItemKeys`) follow the rules designs were stored with: a new, copied or arriving item joins an explicit list, a deleted or departing item leaves it, and a list left empty is removed, which means every item.

A path is a list of segments from the root. Inside an array, a string that is not a number names the element with that `key`, so `['phases', phaseKey, 'items', itemKey, 'definition', 'l_pole']` stays right when things move. Changes record paths with keys. Paths to the phases list, a phase, an items list, an item, a key or `schemaVersion` are refused: those belong to the structural operations.

### Change descriptions

Each change is plain data the UI turns into text with a translation key per `kind` (`CHANGE_KINDS`): `phase-added`, `phase-duplicated`, `phase-moved`, `phase-deleted`, `item-added`, `item-duplicated`, `item-moved`, `item-deleted`, `field-set`, `column-set` (the row fields `caseId`, `languageCode`, `tagIds`, from `columnChange(field)`), and `undo` and `redo` wrapping the change they revert or repeat. Changes carry keys, the numbers the editor shows (from 1), item types and labels; `changes.js` lists the fields of each kind. `isStructuralChange(change)` tells the changes to save at once from those to save after typing stops.

### Undo history and unsaved changes

`editHistory.js` keeps immutable snapshots of whatever the editor's store holds, for instance `{ document, columns }`. Snapshots are compared by identity.

- `createHistory(snapshot)`, then `recordChange(history, nextSnapshot, change)` after each operation; null changes are ignored.
- `undo`, `redo`, `canUndo`, `canRedo`, and `lastChange` for the "Deshacer" notice.
- Consecutive `field-set` changes with `typing: true` on the same path stay one undo step and one listed change.
- Saving: read `savePoint(history)` when a save starts and pass it to `markSaved(history, point)` when it succeeds. Changes made while the save was in flight stay unsaved.
- `unsavedChanges(history)` lists the changes since the last save, for the banner of a save refused with `DESIGN_CHANGED`; `hasUnsavedChanges(history)` compares the present snapshot with the saved one.
- After a reload, start again with `createHistory(storedSnapshot)`.

## Viewer (`viewer/`)

The route `designs/:id` (#1554). `DesignViewerPage` reads the design from GET /designs, so the summary has its tags, author, lineage and case; an id it does not list is "unavailable".

- `designViewerData.js` builds the summary: the status and its label (`library/designStatus.js`, `library/designsTable.js`) and the owner's actions, "Launch activity" for a complete, available design that is not archived, and the library's action for the state ("Edit", "Fix" or "Restore"; "View" is left out).
- Its links go through the area's targets (`designLinks.js` above): the launch wizard (#1581), the library, the editor and the viewer of an original design and the case page (`casePageTarget`) are React routes.
- The phases are the dashboard's `DesignTab` with two render props, `renderPhaseFooter(phase)` and `renderItemFooter(phase, item)`: each phase closes with its AI services (`PhaseServicesSummary`, over the rail's reader and `PhaseServiceList` with `expandReady`), and each tutor question is followed by its claim typology. Without the props the dashboard's tab is unchanged.
- `typology/` is the claim typology: `useClaimTypology(design)` reads the analysis and the case's evidence inventory (`caseAnalysesApi.get` of `src/cases/api/`), polls while a generation is in flight and asks for a new one after the teacher confirms; `ClaimTypologyPanel` shows its state; `ClaimTypologyQuestion` goes under the question's item (a unit's id is its item's key).
- The owner's summary mounts `share/DesignShareSwitch.jsx` in `DesignSummary`'s `shareControl` slot. A change updates the visibility shown (`replaceDesign`), and a failure shows in the viewer's notice above the summary, where a failed restore shows too.

## Editor (`editor/`)

The design editor at `/teacher/designs/:id/edit` (#1555), after `docs/design/design-editor/` (frames A, D, E, G and H; J and K for the participant preview, #1560). The route sets `handle: { sidebarCollapsed: true }`. `DesignEditorPage` loads the design into a store and renders `DesignEditor`:

- the editor bar (`EditorBar`): back to "Diseños", the title, and three slots;
- from 1200 px (`useThreeAreas`), three areas side by side, each scrolling on its own: the outline (`outline/Outline`, 250 px, 300 px from 1600 px), the phase area (`phaseArea/PhaseArea`: the selected phase, or "Datos del diseño" in `designData/DesignDataForm`) and the inspector (`inspector/Inspector`, 340 px, 380 px from 1600 px);
- below 1200 px, the phase pills (`outline/PhasePills`) above the phase, and the outline and the inspector as drawers (`common/EditorDrawer`), the inspector opened by "Ajustes", a settings chip or a question's "Ajustes".

The selected phase shows its questions as cards (`phaseArea/ItemCard`), all open by default (#1639): the header of each folds it to one line and opens it again (`aria-expanded`), which keeps what was typed, since every field writes to the store as it changes. A click or the focus inside a card selects its question, for the inspector, the outline and the preview; folding does not change the selection. A card selected from elsewhere (the outline, "Ir", a copy just made) scrolls into view.

The design's data reuses the create page's pickers, `create/CaseSearchSelector` and `create/TagSelector` (with their `disabled` prop for a read-only editor); a design in use shows its case locked instead (`designData/CaseField`). Links go through `designLinks.js` (the library, the case page).

The page saves as the teacher types (`saving/`, below).

### Editor store (`editorStore.js`)

`createDesignEditorStore({ designId, api })` is plain JavaScript (`getState()`, `subscribe(listener)`); `useDesignEditorStore(designId)` creates and loads one, and `useEditorState(store)` reads it. The state is a frozen snapshot, replaced on each change:

| Field | Holds |
| --- | --- |
| `status` | `EDITOR_STATUS`: `loading`, `ready`, `not-found` (404), `not-owned` (another teacher's design), `unsupported` (not a v2 document), `failed` |
| `history` | the model's undo history (`editHistory.js`) over snapshots `{ document, columns }` |
| `document`, `columns` | the present snapshot's parts. `columns` is `{ caseId, case, languageCode, tags }`: `case` the case object shown (title, authors), `tags` tag objects |
| `row` | the rest of the GET answer: `visibility`, `licenseCode`, `attributionText`, `complete`, `completenessErrors`, `available`, `inUse`, `userOwned` |
| `columnsLocked` | the design is in use: its case and language cannot change |
| `readOnly` | every change is refused (`setReadOnly`) |
| `contentRevision` | the revision the next save expects (#1438) |
| `languages` | GET `/languages` |
| `selection` | `{ phaseKey, itemKey, tab }`: `phaseKey` null for "Datos del diseño"; `itemKey` the selected question, which the inspector, the outline and the preview follow; `tab` the inspector's, `"phase"` or `"item"` (`editorSelection.js`) |
| `foldedItems` | the question cards the teacher folded, `{ [itemKey]: true }`; every other card is open (`itemCardOpen(state, itemKey)`), so all are on load and a question added or copied opens (#1639). Editor memory only: never in the document, the undo history or a save; a load forgets it |
| `lastApplied` | `{ change, version }` of the last change, undo (`{ kind: "undo", change }`) or redo |
| `lastRefusal` | the last refused action: the model's `{ ok: false, reason, ... }`, or `EDITOR_REFUSALS` (`read-only`, `columns-locked`) |

Actions answer what the model's operations answer (`{ ok, document, change }` or a refusal) and move the selection (a phase or question added or copied is selected, a deleted phase's place is taken by the next one):

- `load()`: GET the design with its tags (`designsApi.getWithTags`), its case (`designCase`) and the languages, replacing everything, history included; also what "Recargar el diseño" calls;
- `selectDesignData()`, `selectPhase(phaseKey)`, `selectItem(itemKey)`, `showInspectorTab(tab)`;
- `setItemFolded(itemKey, folded)`, the card header's toggle, which leaves the selection alone; `revealItem(itemKey)` selects the question and opens its card, for the outline's question rows and "Ir";
- `addPhase()`, `duplicatePhase(key)`, `movePhase(key, toIndex)`, `deletePhase(key)`;
- `addItem(phaseKey, type, { index })`, `duplicateItem(key)`, `moveItem(key, toIndex, { toPhaseKey })` (the editor moves within the phase), `deleteItem(key)`;
- `setField(path, value, { typing })`, `editPhase(key, edit, { path })`, `editItem(key, edit, { path })`;
- `setColumn(field, value)`: `"caseId"` (a case object, or null), `"languageCode"`, `"tagIds"` (tag objects); the case and the language are refused while `columnsLocked`;
- `undo()`, `redo()`;
- for saving: `savePoint()`, then `designsApi.update(id, saveFieldsOf(point.snapshot, state.contentRevision))`, then `markSaved(point, { contentRevision, complete, completenessErrors })`, which also puts the answer's completeness in `row` (an answer without `completenessErrors` keeps the row's); `setReadOnly(true)` after a save refused with `DESIGN_CHANGED`; `lockColumns()` after `DESIGN_CASE_LOCKED`. `isStructuralChange(state.lastApplied.change)` tells a change to save at once; `unsavedChanges(state.history)` lists the changes for the banner, and `changeText(change, t)` (`changeText.js`) gives each a sentence.

### Typing problems and the rich text field

- `store.reportTypingProblem(sourceId, problem)` records that a field holds a value the server would refuse (`problem`: `{ messageKey, params? }`), or clears it (null). `sourceId` is the field's own stable id, such as `${phaseKey}:duration`; a field clears its problem when it unmounts. `state.typingProblems` maps ids to problems; saving waits while it is not empty and the bar names the first one. A reload clears them.
- `richText/DesignRichTextEditor.jsx` is the editor's rich text field: the shared `RichTextEditor` with the design's additions. The phase instructions and the question texts both use it; the phase instructions add the case's videos there.

### Slots

The editor's parts fill these (`editorSlots.js`), each a component in its own folder. `DesignEditor` takes `slots` to override them, as tests do. Every slot gets `{ store, state }`, and:

| Slot | Where | Owner | Other props |
| --- | --- | --- | --- |
| `SaveState` (`saving/`) | editor bar | 08 | |
| `ProblemsCounter` (`problems/`) | editor bar | 11 | |
| `PreviewButton` (`preview/`) | editor bar | 12 | |
| `PhaseProblemsMark` (`problems/`) | outline rows, phase pills | 11 | `phaseKey`, `phaseNumber` |
| `ItemProblemsMark` (`problems/`) | outline question rows, question cards | 11 | `itemKey` |
| `PhaseChips` (`phase/`) | under the phase header | 09 | `phase`, `phaseIndex`, `onOpenSettings()` |
| `PhaseInstructions` (`phase/`) | phase area | 09 | `phase`, `phaseIndex` |
| `PhaseInspector` (`phase/`) | inspector, "Fase" | 09 | `phase`, `phaseIndex` |
| `ItemCardBody` (`items/`) | the open question card | 10 | `phase`, `item`, `itemIndex` |
| `ItemInspector` (`items/`) | inspector, "Pregunta" | 10 | `phase`, `item`, `itemIndex` |
| `ItemTypePicker` (`items/`) | "Agregar pregunta" | 10 | `phase` |

What they hold now: `SaveState` shows the saving controller's state ("Sin guardar" while the design has changes when the editor is rendered without a controller); `ProblemsCounter`, `PhaseProblemsMark` and `ItemProblemsMark` are 11's ("Problems" below); `PhaseChips`, `PhaseInstructions` and `PhaseInspector` are 09's ("Phase settings and instructions" below); `ItemCardBody`, `ItemInspector` and `ItemTypePicker` are 10's ("Item editors" below); `PreviewButton` is 12's ("Participant preview" below).

### Saving (`saving/`)

#1556, decision 2 and frame I of `docs/design/design-editor/`. `DesignEditorPage` creates the store and, beside it, the saving controller (`useDesignSaver(store, { api })`), passes it to `DesignEditor` as `saver`, and mounts `LeaveGuard`. `DesignEditor` provides it through `DesignSaverContext`; without one (the editor's other tests, `EditorHarness`) nothing saves, the bar says "Sin guardar" while the design has changes, and the notices below are not shown.

`designSaver.js`, `createDesignSaver({ store, api, debounceMs = 1000, retryDelaysMs = [2000, 4000, 8000, 16000, 30000] })`, is plain JavaScript (`start()`, `stop()`, `getState()`, `subscribe()`, `flush()`, `hasPendingWork()`, `dismissMessage()`), tested with fake timers:

- a change that is not structural (typing, a switch, the case, the language, the tags) is saved `debounceMs` after the last one; a structural change (`isStructuralChange`, undo and redo of one included) is saved at once, with what was typed before it;
- one save in flight; changes made meanwhile go in the next save, which sends `saveFieldsOf(store.savePoint().snapshot, contentRevision)` of the moment it starts, then `store.markSaved(point, { contentRevision, complete, completenessErrors })` with the answer's;
- nothing is sent while `state.typingProblems` is not empty (the bar says "Sin guardar: " and the first problem's message) or while the store is read-only; once the last problem clears, what waited is saved after the debounce;
- a network failure, an outage or another 5xx is tried again after `retryDelaysMs` (the last delay repeating); changes made meanwhile wait for that try; "Reintentar ahora" and the browser going back online try at once;
- the other outcomes are in `saveFailures.js`, with the keys of `saving/designSaveErrors.js`.

| Refusal | What the editor does |
| --- | --- |
| 409 `DESIGN_CHANGED` | stops saving, `store.setReadOnly(true)`; `DesignChangedBanner` lists `unsavedChanges(history)` as sentences (`unsavedChangeLines.js`), "Recargar el diseño guardado" calls `store.load()`, "Copiar mis cambios" writes the list to the clipboard and then reloads (if the clipboard refuses, the banner stays) |
| 404 `CASE_NOT_AVAILABLE` | clears the case (`setColumn("caseId", null)`), which is saved like any change; the message stays until dismissed |
| 409 `DESIGN_CASE_LOCKED` | puts back the case and language of the last saved snapshot, `store.lockColumns()`, and saves the rest; the message (`design_editor_saving_case_locked`) stays until dismissed |
| 400 `INVALID_DESIGN_DOCUMENT` | the message and the server's reasons, placed with `problems/designErrorView.js` |
| 400 `INVALID_SERVICE_CONFIGURATION`, `MISSING_CASE_INPUTS`, anything else | the message; the next change tries again |

The controller's state, `{ status, pending, attempt, retryInMs, message, conflict, lastAnswer }`, is what the UI reads (`useSaverState(saver)`, or `useDesignSaverContext()` inside the editor):

- `status`: `SAVE_STATUS` `idle`, `pending`, `saving`, `saved`, `retrying`, `waiting`, `refused`, `conflict`; the bar says "Guardando…" for `pending` and `saving`, "Guardado" for `saved`, and nothing for `idle`;
- `message`: `{ messageKey, tone, code, errors?, warnings?, sticky? }` of the last refusal. For `INVALID_SERVICE_CONFIGURATION` and `MISSING_CASE_INPUTS`, `errors` are the server's, for the phase's services to show beside each one;
- `lastAnswer`: the last successful PATCH answer (`designsApi.update`); its completeness is already in the store's `row`;
- `pending`: unsaved changes or a save in flight; `LeaveGuard` asks while it is true. An in-app navigation (react-router's `useBlocker`, which needs the data router the app uses) first saves what waits and goes on by itself when that save succeeds; otherwise a dialog asks ("Quedarme", "Salir sin guardar"). Leaving the page goes through `beforeunload`.

`UndoNotice` offers "Deshacer" for `UNDO_NOTICE_MS` (8 s) after a phase or a question is duplicated, moved or deleted; any later change takes it away, so it always undoes what it names, and the undo is saved at once. `SaveNotices` shows the banner or the refusal under the editor bar.

### Item editors (`items/`)

#1558 fills the slots `ItemCardBody`, `ItemInspector` and `ItemTypePicker`.

- `items/registry.js` lists the item types in the picker's order: semantic differential, rankable list, open response and multiple choice. Each entry has `type`, `definitionSchema`, `labelKey`, `descriptionKey` (what the participant does), `icon`, `available`, `newItem()`, `card` and `inspector` (components with the slot's props), `outlineSummary(item)` and `participantRenderer` (an id of `ITEM_RENDERERS` in `frontend-shared/participant-items/itemRenderers.js`). A type is `available` exactly when the model can add it (`ADDABLE_ITEM_TYPES`), so today only semantic differential.
- Queries: `itemTypeEntry(type)` (a generic entry for a type not listed), `itemTypeLabel(type)` (`{ labelKey, icon }`, the cards' type tag and the outline's icon), `itemEditorOf(item)` (the entry that edits the item, or null), `outlineSummary(item)` (the outline rows and folded cards) and `participantRendererOf(item)` (the renderer id for the preview, null for the unavailable-item notice).
- An item `itemEditorOf` cannot edit (a type not available, such as a converted ranking's rankable list, a type not listed, or another definition schema) opens as a read-only card with a notice (`UnsupportedItem.jsx`), and its object is never touched, so it is saved as loaded. It can still be moved, duplicated and deleted.
- The semantic differential card (`semanticDifferential/SemanticDifferentialCard.jsx`) holds the question (`DesignRichTextEditor`), the left and right poles (`PoleField.jsx`, text that wraps) and the scale's preview; the inspector (`SemanticDifferentialInspector.jsx`) holds the points (minus and plus, 2 to 10), "Requiere justificación" and the minimum length (`MinimumLengthField.jsx`). While the editor is read-only the question is shown without its editor and the other fields are disabled. A question just added focuses its text.
- What is stored is what the earlier editor stored for the same edits, through `sdItemDefinition.js` (the scale's buttons, the blank marks, `normalizeJustificationSettings`). The question is written as `q_text` with `q_text_content_type: "text/markdown"` once edited; the poles are stored trimmed and without line breaks; a minimum length turned on keeps its whole value, 0 included, which is marked and which the server reports as incomplete.
- Typing problems: the minimum length reports `${itemKey}:min_just_length` (`edit_error_sd_min_justification_length`) while it holds something other than a whole number of at least five words, and stores nothing until it is valid; leaving the field stores five words. The problem is cleared when the value is valid, when the field goes (justification turned off, another question selected) and on unmount.
- "Agregar pregunta" (`ItemTypePicker.jsx`, `pickerOptions.js`) opens the picker of frame C: one option per type, with a line on what the participant does. A type not available says "Próximamente", and a type the phase is full of carries the limit's note of `model/itemTypeLimitMessages.js`, which also shows under the button; both are `aria-disabled` and cannot be chosen. Escape closes the picker and returns to the button; a click outside closes it.

### Phase settings and instructions (`phase/`, `richText/`)

#1557, frame B: the slots `PhaseInstructions`, `PhaseInspector` and `PhaseChips`, and the case's videos in the rich text field. Each setting is stored as the earlier editor stored it, through the helpers `model/phaseEditionHelpers.js`, `model/contextItems.js` and `phase/phaseExternalServices.js` (`updatePhaseMode`, `togglePreviousPhase`, `setPhaseDurationEnabled`, `normalizeExternalServicesConfig`, `removeExternalService`, `setContextItemSelected`), and through `model/serviceConfigurationForm.js` over the common rules the server's validator uses.

- **Instructions** (`PhaseInstructions`): `DesignRichTextEditor` writing `instructions` and `instructionsContentType` (text/markdown). The first change that sets the content type is one `editPhase`; later ones are `setField` with `typing`, one undo step per stretch of typing. Empty instructions are marked (a completeness error, not a typing problem). The heading's row holds the checkbox "This phase has instructions" (#1491), an `editPhase` at `hasInstructions` with one undo step, written as `@ethicapp/common/phase-instructions.js` writes it: unchecked is `hasInstructions: false`, checked is no field. New phases (`newPhase`) have no field, so they start checked, and a phase with instructions is stored as before #1491. Unchecked, the rich text field is hidden, its text is kept in the document and comes back when the box is checked again, and nothing is marked: the server asks for no instructions in such a phase. A read-only editor shows the text, or "This phase has no instructions." for an unchecked phase.
- **The "Fase" tab** (`PhaseInspector`, keyed by phase so a draft never moves to another phase), in this order:
  - `ParticipationSection`: individual or team (`updatePhaseMode`), then for a team phase the grouping method (`grouping_algorithm`, null for none, with the three problems of `groupingProblemKeys`, the "preserve" one by the rule of `preserveGrouping.js`), the group size (2 to 10; hidden while keeping the previous groups), the chat and anonymity;
  - `DurationSection`: "Definir duración" (10 minutes, or deletes `durationMinutes`), and the minutes from 1 to 180;
  - `PreviousPhasesSection`: the earlier phases, "Fase *n* · Individual/Grupal"; nothing for the first phase;
  - `ServicesSection`: the catalog's services (scopes response and chat), each with its switch (turning one off keeps its settings), description, LLM notice, `ServiceSettingsForm` and the case analyses it needs; then the unlisted services (#1413), by id, which turning off removes with their settings; then `ContextItemsPicker` once a listed service is on. A registered service that is not usable now is neither shown nor dropped (#1458).
- **`ServiceSettingsForm`**: the instance configuration is read each time the form opens; a typed value is a `setField` with `typing`, a choice or a value going back to the default an `editPhase` with `setConfigurationValue`, so a service left without values loses its entry. Errors the stored design already had (`state.history.saved`) are not errors (#731). The server's field errors of a refused save (`INVALID_SERVICE_CONFIGURATION`) are not shown: saving holds them.
- **Typing problems** (`useTypingProblem`): a field holding a value the server would refuse reports it with the keys of the save errors and clears it when it goes away. Source ids: `${phaseKey}:groupSize` (`save_design_invalid_group_size`), `${phaseKey}:duration` (`save_design_invalid_phase_duration`), `${phaseKey}:service:${serviceId}` (`save_design_invalid_service_settings`). The number fields keep what the teacher types (`useWholeNumberDraft`) and store only valid values, so the document never holds the refused value; the service settings store what is typed, and the error holds saving.
- **What the settings read** (`phaseServices.js`): `PhaseServicesContext` holds `{ externalServices, designs }` (the page's APIs by default; tests provide fakes, `phase/__tests__/phaseTestSupport.js`, which `renderEditor` uses). `useServiceCatalog(store, locale)` reads the listing, the case services and the registered ids once per editor store and language, shared by the chips and the inspector. `useCaseInputs` asks POST `/designs/case-inputs` 400 ms after the case or a phase's services change, while some phase enables a service, and keeps the last answer per store.
- **Chips** (`phaseChips.js`) follow the settings: a team phase keeping the previous groups shows no size, and once the catalog has loaded each service has its own chip with its label (its id when not listed).
- **Case videos** (`richText/`): `useCaseVideos(store, state.columns.case)` gives the case's videos: those of the case object at once, then those of the full case (`casesApi.byId`, once per case and store, through `CaseVideosApiContext`) when the object's `videos` list is empty (a search result lists none) or lacks YouTube's metadata (GET `/designs/:id/case` gives ids only). No case means no videos (embedded ones warn); a case object without `videos` means unknown (no warning, no insert). While the case has videos and the editor is not read-only, "Insert a case video" opens `CaseVideoPickerDialog` (`caseVideoChoices`); cards show `embeddedVideoStatus`. The instructions editor offers them too, as #1557 asks.

### Problems (`problems/`)

#1559, frame F of `docs/design/design-editor/`. PATCH `/designs/:id` answers `complete` and `completenessErrors`, the completeness it stored, which GET `/designs/:id` answers after it; the saver passes them to `store.markSaved`, so `state.row.completenessErrors` is always the last save's (or the load's).

- **What a problem is** (`designProblems.js`, plain JavaScript): the server's completeness errors, placed on the document as it is now and worded by `problems/designErrorView.js`, an error about a phase or question that is gone being dropped; the fields that hold saving (`state.typingProblems`, source ids `${phaseKey}:groupSize`, `${phaseKey}:duration`, `${phaseKey}:service:${serviceId}`, `${itemKey}:${definitionField}`); and the `preserve` check. The same message at the same field counts once, so the `preserve` check and the server's `preserve-without-earlier-team-phase` are one problem. Each problem is `{ id, source, code, messageKey, params, phaseKey, phaseNumber, itemKey, itemNumber, targetId }`; `byPhaseKey` (a phase's and its questions'), `byItemKey`, `byTargetId` and `groups` (the design, then each phase) index them.
- **Errors older than the latest change.** The server's errors are those of the last save. While changes wait to be saved (the debounce, a save in flight, a typing problem holding saving), they stay listed, marked and shown next to their fields, placed by key where their phase or question is now, and the list says that it follows the saves (`design_editor_problems_after_save`). The next accepted save replaces them all. The editor's own checks follow every change.
- **Targets** (`problemTargets.js`): a field is named by its phase or question key and its path in the document: `design/title`, `design/phases`, `phase/<key>/<field>`, `item/<key>/<field>` (the server's JSON Pointer after the phase or question, as in `definition/l_pole`). `targetPlace(id)` says where the field is shown (design data, outline, phase area, "Fase" tab, card, "Pregunta" tab).
- **`ProblemsProvider`**, mounted once around the layout in `DesignEditor`, computes the problems and holds the focus registry. `useProblemTarget(targetId, ref?, { coversDescendants })` registers a field (its ref is an element or a handle with `focus()`, such as the rich text editor's); `useDesignProblems(state)`, `useFieldProblems(state, targetId)` (the server's errors at a field) and `useGoToProblem()` read it.
- **"Ir"** selects the problem's question (`revealItem`: its card opened if folded, the "Pregunta" tab), phase ("Fase" tab) or "Datos del diseño" through the store's selection actions, opens the inspector (the drawer below 1200 px, through `onOpenInspector`) when the field is there, and focuses the field once it is registered, scrolling it into view. A field that does not appear within `GO_TO_WAIT_MS` (1.5 s; an AI service's form loads first) gives way to the nearest registered target that holds it; a target registered with `coversDescendants` (a question shown read-only) stands for its fields at once.
- **Slots:** `ProblemsCounter` is a live region saying "N problemas" or "Sin problemas"; with problems it is a button opening the list, grouped by phase, with "Ir" on each entry (Escape or "Cerrar" go back to the button). `PhaseProblemsMark` marks a phase's problems and its questions' (the `preserve` check included), `ItemProblemsMark` a question's; their title and hidden text are the message, or the count when there are several.
- **Messages in place** (`FieldProblems`): each field shows the server's errors at its target under it, as `invalid-feedback`, and is marked `is-invalid` with `aria-describedby`. A field that shows its own check of the same rule (the grouping method, the minimum length) shows the server's only while its own finds nothing. Typing problems are shown by the fields that report them.

| Code (source) | Field | Target |
| --- | --- | --- |
| `empty-text` at `/title` | title, "Datos del diseño" | `design/title` |
| `no-phases` | "Agregar fase" in the outline, "+" in the pills | `design/phases` |
| `empty-text` at a phase's `instructions` | the instructions' rich text | `phase/<key>/instructions` |
| `grouping-algorithm-missing`, `preserve-without-earlier-team-phase`, the `preserve` check | the grouping method, "Fase" tab | `phase/<key>/grouping_algorithm` |
| `phase-without-items`, `too-many-items-of-type` | "Agregar pregunta" (the message under it) | `phase/<key>/items` |
| `empty-text` at `q_text`, `l_pole`, `r_pole` | the question's rich text, the poles, in the card | `item/<key>/definition/q_text` (`l_pole`, `r_pole`) |
| `too-few-points` | "+" of the scale, "Pregunta" tab | `item/<key>/definition/points` |
| `minimum-length-without-justification` | "Requiere justificación" | `item/<key>/definition/just_required` |
| `minimum-length-too-short`; typing `${itemKey}:min_just_length` | the minimum length | `item/<key>/definition/min_just_length` |
| `item-type-unavailable`; a rankable list's `too-few-elements`, `empty-text` at an element's `name`, `justify-order-without-justification`, `invalid-key`, `duplicate-key` | the notice of a question this editor cannot edit, which lists them | `item/<key>/type` and the rest under `item/<key>`, which covers them |
| typing `${phaseKey}:groupSize` | the group size (the grouping method while keeping the previous groups hides it) | `phase/<key>/stdntAmount` |
| typing `${phaseKey}:duration` | the minutes | `phase/<key>/durationMinutes` |
| typing `${phaseKey}:service:${serviceId}` | the service form's first invalid field | `phase/<key>/externalServices/configurations/<serviceId>` |

The shape errors of `design-validation.js` (`invalid-document`, `unsupported-schema-version`, `schema-violation`, `unknown-type`, `definition-schema-mismatch`, `invalid-item`, and the key rules `unique-key`, `previous-phase-not-earlier`, `context-item-not-in-phase`) are not problems: they refuse the save with 400 `INVALID_DESIGN_DOCUMENT`, whose reasons the save's message lists (`SaveRefusalAlert`). The editor's operations do not produce them.

Typing problems exist while their field is shown (a field clears its problem when it unmounts), so their "Ir" mostly brings a field back into view; below 1200 px the drawer covers the bar, and closing it clears them.

### Participant preview (`preview/`)

#1560, decision 4 and frames J and K of `docs/design/design-editor/`: "Vista previa" in the bar (`PreviewButton`, `aria-pressed`) shows the selected phase as participants see it in the student app, drawn with the student app's own components from `frontend-shared/` (`participant-items/`, `participant-phase/`, `case-material/` through the dashboard's `CaseTab`).

- **Where.** From 1200 px the panel (`ParticipantPreview`) takes the inspector's place in its column; ✕ or the bar's button brings the inspector back, and the outline and the phase stay in view and editable. "Teléfono" keeps the inspector's width with a phone-sized screen; "Escritorio" widens the panel over part of the phase (`min(780px, 62vw)`, absolutely positioned from the inspector's column, so the phase keeps its width). Below 1200 px the panel fills the inspector's drawer (`common/EditorDrawer`), which "Escritorio" widens to 780 px; the outline drawer, while open, hides it, and it comes back when the outline closes. Asking for the inspector (a settings chip, a question's "Ajustes") closes the preview.
- **State.** Whether it is open and its width are the editor's UI state (`previewState.js`: `usePreviewController()` in `DesignEditor`, provided through `PreviewContext`, read with `usePreview()`), never the document nor the undo history. What the teacher types in the preview stays in the panel, keyed by item instance id, until it closes.
- **What it draws.** `participantPhases.js` builds the phases a launch gives participants from the draft (see its header): the phase's number, instructions (none for a phase with `hasInstructions: false`, through the common `phaseInstructions`) and `features` as GET `/activities/:id/full_state` lists them, and its item instances as tasks. `__tests__/fixtures/launch-phases.json` holds the server's answer for one design, written and checked by `backend/helpers/__tests__/preview-launch-fixture.node-test.mjs` with the server's own functions (`UPDATE_PREVIEW_LAUNCH_FIXTURE=1` regenerates it); `participantPhases.test.js` checks the preview against it. An item instance id stays with its item key while the panel is open; an item the server cannot launch (a rankable list) is listed anyway and shows the unavailable-item notice.
- **The screen** (`PreviewPhasePage`, `PreviewPhaseView`): the design's title, the timer (`PhaseTimer`, still, at the phase's duration; hidden without one), the tabs (the case when the design has one, then phases 1 to the selected one; an earlier phase shows read only, as once it is over), the instructions, the items through the shared registry (`PREVIEW_RENDERERS`, `UnavailableItemView` for the others), the previous phases' responses and, in a team phase with chat, "Abrir Chat". The tabs repeat the markup of the student app's `ActivityTabsPanel.jsx`; `design-preview.scss` repeats the student theme within the screen (primary color, tabs, rich text, timer), with its narrow rules as container queries.
- **Nothing is sent.** The scale and the justification can be tried, the word count against the minimum included; "Enviar respuesta" is off (`submitDisabled`). The previous responses (`samplePreviousResponses`), the group (`sampleGroup`, member A of the phase's size, masked when the phase is anonymous) and the chat (`PreviewChat`, the shared `ChatMessageList` with `sampleChatMessages`, a disabled composer and, when the phase enables an AI service, a note where its agent would intervene) are samples from `previewSamples.js`. The only request is the case (GET `/cases/:id`, and its rendering's status while it renders), when its tab opens.
- **Following the editor.** The panel is built again from the store's state on every change, shows the selected phase (going back to its tab when the selection changes) and marks the selected question (`aria-current`, `.is-selected`) and scrolls it into view.

### Operations and reordering

Every operation of the proposal's table is in the phase header, the outline's "⋯" menu (phases) or the card's buttons and "⋯" menu (questions), and phases and questions also reorder by dragging their handle (`common/useReorderDrag.js`, native drag and drop, no library). Each drag has a menu equivalent for keyboard users, "Mover a la posición…" included. The operations that ask first or open a dialog go through `useEditorActions()` (`editorActionsContext.js`): deleting a phase asks with what goes and what changes (`phaseDeletion.js`, frame E), and deleting a question asks only when the phase's agents receive it (`common/itemContext.js`). Structural changes are announced to screen readers (`ChangeAnnouncer`).

### The `preserve` check

`phasesPreservingWithoutTeamPhase(document)` (`preserveGrouping.js`) lists the team phases with `grouping_algorithm: "preserve"` and no earlier team phase that forms groups. It is the server's `preserve-without-earlier-team-phase` rule (`backend/helpers/design-completeness-rules.js`); the two agreed on every design of up to five phases when this was written. The outline marks those phases right after the move or delete that caused it; the model leaves the setting as it is.
