# Designs area

The React designs area of epic #1505. This folder holds, so far, the API client and the editor's document model (#1552, sub-issue 04). The library, viewer and editor lanes build on them.

## API (`api/`)

One module per backend controller, each a factory over an API client (`src/api/apiClient.js`) plus an instance over `teacherApi` for the pages. Tests build their own client with a fake fetch (`api/__tests__/apiTestSupport.js`).

| Module | Methods | Routes |
| --- | --- | --- |
| `designsApi.js` | `list()`, `get(id)`, `getWithTags(id)`, `create(fields)`, `update(id, fields)`, `togglePublic(id)`, `setArchived(id, archived)`, `duplicate(id)`, `remove(id)`, `isValid(id)`, `designCase(id)`, `checkCaseInputs({ design, caseId, designId })`, `licenses()`, `languages()` | `controllers/designs.js` |
| `designAnalysesApi.js` | `list(id)`, `get(id, serviceId)`, `save(id, serviceId, document)`, `generate(id, serviceId)` | `controllers/design-analyses.js` |
| `externalServicesApi.js` | `catalog({ scopes, locale })`, `registeredIds()`, `instanceConfiguration(serviceId, { locale })` | `controllers/external-services.js` |
| `casesApi.js` | `search(query)`, `byId(caseId)`, `updateSharing(caseId, sharing)` | `controllers/cases.js` |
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
- `update` sends `expectedContentRevision` unless it is null or undefined, and resolves the new `contentRevision`.
- GET `/designs/:id` has no tags. `getWithTags(id)` reads the list as well and adds the design's tags, as the AngularJS editor does.
- `catalog` sends one `scope` parameter per scope; the server reads a comma-joined value as one unknown scope.

## Model (`model/`)

Plain functions over `ethicapp-design/v2` documents, with no React; `model/index.js` exports them all. Operations never change the document they receive, and copy only what changes, so untouched phases and items keep their identity. They reuse the AngularJS editor's helpers through `@ethicapp/teacher-helpers` (`phase-edition-helpers.js`, `context-items.js`) and the common templates and limits through `@ethicapp/common`.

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

Context items (`externalServices.contextItemKeys`) follow the AngularJS rules: a new, copied or arriving item joins an explicit list, a deleted or departing item leaves it, and a list left empty is removed, which means every item.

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
