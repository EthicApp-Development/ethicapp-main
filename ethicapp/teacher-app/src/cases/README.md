# Cases area

The React cases area of epic #1504. This folder holds the API clients, the case model and the links (#1602, sub-issue 02) that the case library (#1604, 04), the analysis tabs (#1605, 05), the case view (#1606, 06), the case form sections (#1607, 07) and the create and edit pages (#1608, 08) share. Each page sub-issue adds its code under `library/`, `analyses/`, `view/` or `editor/`, redirects its AngularJS route, turns its flag on in `caseLinks.js` and removes the AngularJS page.

Until then the cases pages are AngularJS (`#!/cases`, `#!/cases/new`, `#!/cases/:id`, `#!/cases/:id/edit`), and every React link to them is a full navigation to `/home#!/cases...`.

The model is built on the AngularJS pages' plain helpers (`ethicapp/frontend/assets/js/helpers/`), imported through `@ethicapp/teacher-helpers`, so both apps show the same rows and the same view while some pages are still AngularJS. Sub-issue 09 (#1609) moves the helpers only the React app uses into this folder, with their suites.

## API (`api/`)

Two factories over an API client (`src/api/apiClient.js`), each with an instance over `teacherApi` for the pages. Tests build their own client with a fake fetch (`src/designs/api/__tests__/apiTestSupport.js`).

A refused request rejects with the client's `ApiError` (`status`, `code`, `kind`); an answer of another shape rejects with an `Error`; an id that is not a positive integer throws a `TypeError` before any request. An expired session starts the page's expiry flow through the client, as on every other page.

### Cases (`api/casesApi.js`)

`createCasesApi(api)` and `casesApi`. It moved here from `src/designs/api/` (#1552), and sends what the AngularJS `CasesCatalogService` (`services/cases-catalog.service.js`) sends, with the same paths, queries and bodies (`backend/controllers/cases.js`, `case-videos.js`, `case-documents.js`; GET `/licenses` is `designs.js`'s).

| Method | Request | Resolves | Used by |
| --- | --- | --- | --- |
| `own()` | GET `/cases` | the teacher's cases, not archived, with `usage` | 04, 06 (the teacher's copy) |
| `shared()` | GET `/cases?scope=public` | the cases other teachers share, without `usage` | 04 |
| `archived()` | GET `/cases?scope=archived` | the teacher's archived cases | 04, 06, the takeout import (#1582) |
| `search(query)` | GET `/cases/search?q=` | at most 20 cases a design may use; [] without a request below two characters | the designs area |
| `byId(id)` | GET `/cases/:id` | the case with its document and material | 06, 08, the designs area |
| `uses(id)` | GET `/cases/:id/uses` | `{ ownDesigns, activityCount }`, and for the author `otherDesignCount`, `otherTeacherCount`, `designsKeepingAccess` | 04 (delete dialog), 06 |
| `documentProcessing(id)` | GET `/cases/:id/document-processing` | `{ caseId, caseUuid, documentProcessing }` | 04, 06 (polling) |
| `licenses()` | GET `/licenses` | the licenses, by code | 06, 07 |
| `videoSupport()`, `documentSupport()` | GET `/cases/videos/support`, `/cases/documents/support` | `{ enabled }` | 07 |
| `previewVideo(url)`, `previewDocument(url)` | POST `/cases/videos/preview`, `/cases/documents/preview` with `{ url }` | the preview | 07 |
| `create(caseData)` | POST `/cases`, multipart | the new case | 08 |
| `update(id, caseData)` | PATCH `/cases/:id`, multipart | the saved case, with `affectedDesignIds` | 08 |
| `remove(id)` | DELETE `/cases/:id` | nothing | 04, 06 |
| `updateVisibility(id, visibility)` | PATCH `/cases/:id/visibility` with `{ visibility }` | `{ id, visibility, public, licenseCode, affectedDesignIds, designsKeepingAccess }` | 04 (sharing switch) |
| `updateSharing(id, sharing)` | PATCH `/cases/:id/sharing` with the sharing fields given | the case's sharing, with `affectedDesignIds` | the designs area's publication dialog |
| `importCase(id)` | POST `/cases/:id/import` | the teacher's copy | 04, 06 |
| `duplicate(id)` | POST `/cases/:id/duplicate` | the copy | 04, 06 |
| `setArchived(id, archived)` | PATCH `/cases/:id/archive` with `{ archived }` | `{ id, archived }` | 04, 06 |

Create and edit send the multipart bodies of the AngularJS service, built by `createCaseFormData(caseData)` and `updateCaseFormData(caseData)` with the case form helpers (`case-videos-form.js`, `case-documents-form.js`, `case-analysis-options.js`):

- `title`, then (create only) `pdf`; then `authors` (JSON), `visibility`, `license_code`, `rights_status`, `language_code`, `attribution_text`, `license_notes`, `permission_statement`, `commercial_source` and `tag_ids` (JSON), with the AngularJS defaults for an empty field (`private`, `CC-BY-NC-SA-4.0`, `own_work`, `es_CL`, `""`);
- `videos` (JSON ids) and `documents` (JSON URLs) only when the list differs from `initialVideoIds` and `initialDocumentKeys`: the server keeps a case's videos and documents when the field is absent, and an emptied list removes them;
- create: `analysisServiceIds` (JSON) only when analysis is on with services chosen (`analysisEnabled`, `analysisSelection`); edit never sends it;
- edit: `pdf` last, only when a new one was chosen.

`caseData` is the AngularJS form model: `title`, `pdf` (a `File`), `authors` (`{ authorFirstname, authorLastname, authorEmail }`), `visibility`, `licenseCode`, `rightsStatus`, `languageCode`, `attributionText`, `licenseNotes`, `permissionStatement`, `commercialSource`, `tags` (`{ id }`), `videos`, `initialVideoIds`, `documents`, `initialDocumentKeys`, `analysisEnabled`, `analysisSelection`. Sub-issue 07's `caseForm.js` produces it.

Differences from the AngularJS service that later pages must handle:

- Nothing is cached. The service kept the three lists and reloaded them after every change; the page loads what it shows again (04 after each action, 06 for the teacher's copy). The video and document support were read once per page load; the page keeps them.
- No broadcast. The service sent `caseVisibilityUpdatedDesigns` on `$rootScope` after a save that made designs private; the page reads them from the answer with `caseVisibilityOutcome` (below).
- The lists reject an answer that is not a list, where the service answered [].

### Case analyses (`api/caseAnalysesApi.js`)

`createCaseAnalysesApi(api)` and `caseAnalysesApi`, a port of the AngularJS `CaseAnalysesService` (`backend/controllers/case-analyses.js`). Only the case's creator may call these routes; another case answers 404.

| Method | Request | Resolves | Used by |
| --- | --- | --- | --- |
| `list(id)` | GET `/cases/:id/analyses` | the chosen services with `status`, `ui`, `usable`, no documents; [] on 403 or 404 | 05 |
| `add(id, serviceIds)` | POST `/cases/:id/analyses` with `{ serviceIds }` | the case's analyses, the new ones reserved | 05 |
| `get(id, serviceId)` | GET `/cases/:id/analyses/:serviceId` | one analysis with its document | 05, the claim typology (#1554) |
| `generate(id, serviceId)` | POST `.../generate` | `{ outcome, analysis }`: `accepted` (202), `busy` (409), `disabled` (503 `CASE_ANALYSIS_SERVICE_DISABLED`) | 05 |
| `remove(id, serviceId)` | DELETE `/cases/:id/analyses/:serviceId` | nothing; a 404 `CASE_ANALYSIS_NOT_FOUND` (removed already) resolves too | 05 |
| `save(id, serviceId, document)` | PUT `/cases/:id/analyses/:serviceId` with `{ document }` | the analysis with its document; 400 carries `details` in `error.body` | 05 |

One difference: the AngularJS service resolved "disabled" for any 503; here only the server's `CASE_ANALYSIS_SERVICE_DISABLED` does, and an outage of the edge rejects with an `ApiError` of kind `unavailable`.

The design viewer's claim typology reads the case's evidence inventory through `get` (`useClaimTypology`'s `caseAnalysesApi` option), in place of its own `designs/viewer/typology/caseAnalysisApi.js`.

## Links (`caseLinks.js`)

Every link to a cases page goes through a target function, as `src/designs/designLinks.js` and `src/activities/model/activityLinks.js` do. A target is `{ kind: 'react', to }` or `{ kind: 'angular', href }`; `DesignLink` draws one, `followTarget` goes to one and `targetHref` gives its full URL for a plain link (`src/designs/designLinks.js`).

| Function | Leads to |
| --- | --- |
| `casesLibraryTarget({ tab, status, q })` | `/cases[?tab=&status=&q=]`, defaults and unknown values left out (`casesLibrarySearchParams`) |
| `casePageTarget(id)` | `/cases/:id` |
| `newCaseTarget()` | `/cases/new` |
| `caseEditorTarget(id)` | `/cases/:id/edit` |

Each is the AngularJS route (`/home#!/cases...`) until its flag is on, then the React route below `/teacher/`. The flags, each turned on by the sub-issue that ports the page, in the same PR as its switch:

| Flag | Pages | Turned on by |
| --- | --- | --- |
| `library` | `casesLibraryTarget` | 04 (#1604) |
| `view` | `casePageTarget` | 06 (#1606) |
| `editor` | `newCaseTarget`, `caseEditorTarget` | 08 (#1608) |

`REACT_CASE_PAGES` holds them and `CASE_LINK_PAGES` gathers them; every target takes a `pages` argument, so tests pass the flags they want.

Where the other areas take their case targets from here:

- `designs/designLinks.js` re-exports `casePageTarget` and `newCaseTarget` for the designs pages (the viewer's summary and claim typology, the create page, the case selector, the publication dialog);
- `activities/model/activityLinks.js` takes `casePageTarget` ("Ver caso" of a row);
- `home/homeCards.js` takes `newCaseTarget` and `casesLibraryTarget` ("Create case", "Search cases");
- `profile/takeout/summaryLinks.js` takes `casesLibraryTarget`, with `tab: 'archived'` for an archived case;
- `dashboard/rail/ActivityCard.jsx`, `designs/create/CaseSearchSelector.jsx` and `designs/share/CasePublicationDialog.jsx` draw a plain link with `targetHref(casePageTarget(id))`.

The shell's navigation (`src/shell/navigation.js`, Cases with `reactRoute: null`) and the AngularJS sidebar (`backend/views/home.ejs`) are not targets: 04 changes them with its switch.

## Model (`model/`)

Plain functions, no React; `model/index.js` exports them all.

### Library (`casesLibrary.js`)

| Function | |
| --- | --- |
| `caseTables({ own, shared, archived }, languageNames)` | the three tabs' rows, newest first: `mine` and `archived` are `buildCaseRow`'s (`id`, `caseItem`, `title`, `meta`, `statusInfo`, `status`, `designs`, `primary`, `menu`, `sharing`), `shared` `buildSharedCaseRow`'s (`id`, `caseItem`, `title`, `meta`, `author`, `license`, `rightsKey`, `importState`, `copyId`) with `newDesignTarget` in place of `newDesignHref` |
| `casesTabView(tables, tab, { status, query, visibleCount })` | one tab with its filters: `total`, `rows`, `visibleRows`, `hasMore`, `chips` ("My cases" only), `hasNoMatches`. "My cases" takes the URL's status and search; "Shared by others" its own search, which the AngularJS page keeps out of the URL; "Archived" shows every row |
| `caseTabCounts(tables)` | the tab counts |
| `processingCases(tables)` | the cases of "My cases" and "Archived" whose PDF is being rendered, to poll with `documentProcessing` |
| `casesQueryFromSearch(search)` | `{ tab, status, query }` from `?tab=`, `?status=`, `?q=`; `casesLibrarySearchParams` (`caseLinks.js`) writes them back |
| `languageNamesByCode(languages)` | code → name, from GET `/languages`, for the rows' language |

Labels are translation keys with their parameters (`{ key, params }`), or plain `text`. "Show more" adds `CASES_PAGE_SIZE` to `visibleCount`. The AngularJS page removed its parameters when the teacher left it, which also stripped a hash bookmark's query (#1576); a React route keeps its own query, so nothing here removes them. User: 04.

### Actions (`caseActions.js`)

`caseActionPlan(subject, action, pages)` says what an action of a library row or of the case view does (`subject` is the row or the view, with `id` and `title`); the page carries it out:

- `{ kind: 'navigate', target }`: "Edit" and "Replace PDF" (the editor), "View" (the case), "New design with this case" (the design form);
- `{ kind: 'duplicate', caseId, thenEdit }`: `casesApi.duplicate`, then the copy's editor for "Duplicate to edit", or `duplicateNotice`;
- `{ kind: 'set-archived', caseId, title, archived }`: "Archive" and "Restore", `casesApi.setArchived`;
- `{ kind: 'delete', caseId, title }`: the delete dialog first (`designsLosingCase(uses)`, `deleteRefusalOf(uses)`, `deleteChoiceOf`), then `casesApi.remove`;
- `{ kind: 'import', caseId }`: the case view's "Import", `casesApi.importCase`.

A disabled, unknown or missing action has no plan (null). `caseActionTarget` is the target of a navigating action, for a page that draws it as a link. `caseNoticeActionPlan(action)` says what a notice's link does: "Edit copy" navigates to the copy's editor, "View in My cases" is `{ kind: 'show-tab', tab: 'mine' }`, "Undo" is a `set-archived` restore (the page names the case from its lists). Users: 04 and 06.

### Notices (`caseNotices.js`)

The notices of `case-action-feedback.js`, `{ messageKey, params, tone, actions }`, shown one at a time for `NOTICE_TIMEOUT_MS`: `duplicateNotice`, `importNotice`, `archiveNotice`, `restoreNotice`, `deleteNotice` and the failure notices.

The helper reads a refusal as `$http` rejects it (`data.code`). `deleteFailure(error)` and `importFailure(error)` read the client's `ApiError` (`code`), hand the helper that shape, and say whether to load again: after a coded delete refusal (`CASE_NOT_FOUND`, `CASE_USED_BY_LAUNCHED_ACTIVITY`, `CASE_USED_BY_OTHER_TEACHERS`) the lists or the view, after `CASE_NOT_IMPORTABLE` the shared cases. Pass refusals through them, not to the helper: an `ApiError` given to the helper always gets the generic message. Users: 04 and 06.

### Visibility (`caseVisibility.js`)

`caseVisibilityOutcome(result, previousVisibility)`, for the answer of `update`, `updateVisibility` or `updateSharing`: `{ caseId, visibility, madePrivate, affectedDesignIds, designsKeepingAccess, messages }`. `affectedDesignIds` are the designs the save made private; `messages` are what the page says, each `{ key, params }` (the helper's `values`), in order: those designs (#934), then, when the save took a public case private, the designs of other teachers that keep it (#939). This replaces the AngularJS broadcast and the pages' `$translate` calls. Users: 04 (sharing switch), 08 (save).

The share switch's flow (`case-share-switch.js`) and the publication notice (`case-publication.js`) stay helpers for 04 and 08 to use. `toggleCaseShareSwitch` writes the new visibility into the case object it is given, so a React page passes it a copy, not its state.

### Case view (`caseView.js`)

`caseViewModel({ caseItem, uses, profile, ownCases, languages, licenses, uiLanguage, pages })` is the helper's `buildCaseView`, with what the AngularJS controller worked out around it: whether the teacher is the author (`isCaseAuthor`, from the profile, else from the uses answer) and, for another teacher, their copy among `ownCases` (`importedCopyOf`). It gives `id`, `title`, `authors`, `createdOn`, `isAuthor`, `statusInfo`, `newDesign`, `primary`, `menu`, `chips`, `uses`, `rights` and `materialCount`, with targets where the helper builds AngularJS URLs:

- `newDesign.target`: the design form with the case;
- `primary.target` of "Imported · View copy" (`CASE_VIEW_ACTION_VIEW_COPY`): the copy's page, for the helper's `#!/cases/:id`, which only the AngularJS app resolves;
- `uses.designs[].target`: each design's viewer.

Without the uses answer (`uses` null) the view still shows the case, and a case in use stays locked by its `hasLaunchedDesignActivity`. User: 06.

## Editor (`editor/`)

The case form's sections (#1607, sub-issue 07), laid out as `docs/design/case-editor/` and the epic's decisions of 2026-12-31 settle: one page of sections in the order title, language and tags; PDF; videos; documents; authors; visibility, rights and license; and on creation the AI analyses. The create and edit pages (#1608, 08) mount them. Until then `/teacher/dev/case-editor` draws them on the stack's catalogs (`src/dev/CaseEditorDevPage.jsx`, development only): `?caseId=42` edits case 42, `&locked=1` shows it locked, and "Save" shows what would be sent without sending it.

### What a page uses

| Piece | What it does |
| --- | --- |
| `useCaseFormOptions({ services, locale, withAnalyses })` | loads the languages, licenses, profile, YouTube and Google support and, on creation, the case-scoped AI services; `ready` once the languages and licenses have |
| `useCaseForm({ initialValue, mode, locked, analysisOffered })` | the form's value and starting point, `update`, `reset`, `requestSave()` (the value, or null after showing the problems and focusing their summary), `markSaved()`, `showSaveFailure(failure)`, `dirty`, `problems`, `shownProblems`, `sections` |
| `CaseEditorBar` | the sticky bar: "← Casos", the title, the form's state ("n problemas", "Guardando…", "Sin guardar", "Sin cambios"), the "Secciones" menu below 1200 px, "Ver caso", "Cancelar" and the save |
| `CaseForm` | the lock notice, the problem summary, the sections, the edit page's line about analyses, "Cancelar" and the save at the end, and the "En esta página" index from 1200 px |
| `CASE_EDITOR_SERVICES` | the API modules (`caseEditorServices.js`), a `services` prop so tests pass fakes |

Nothing saves by itself. The page saves what `requestSave()` returns: `casesApi.create(caseFormData(value))` or `casesApi.update(id, caseFormData(value))`, or on a locked case `casesApi.updateSharing(id, caseSharingFields(value))`. After an edit it calls `markSaved()`. A refusal goes through `caseSaveFailure(error)`: its `messageKey` is the page's notice, and `showSaveFailure` puts its marks on the PDF and on the refused videos and documents. The publication notice, the leave guard, the notices and the navigation belong to the page (08).

### The form's value (`caseForm.js`)

Plain functions. The value keeps the AngularJS form model's names, plus `currentPdfPath`, `uploadErrorKey`, `videoFieldErrors`, `documentFieldErrors` and `isFirstAuthorCurrentUser`:

- `emptyCaseForm({ languageCode })` and `caseFormFromCase(caseItem, { profile })`; `isCaseLocked(caseItem)` (`hasLaunchedDesignActivity`);
- `caseFormData(value)`: the form model `createCaseFormData` and `updateCaseFormData` read, with `initialVideoIds`, `initialDocumentKeys`, `analysisEnabled` and `analysisSelection`; `caseSharingFields(value)`: what `PATCH /cases/:id/sharing` takes;
- `caseFormProblems(value, { mode, locked })`: each problem with its section and the element it leads to (`CASE_FORM_FIELD_IDS`, `authorFieldId`). The messages are today's, except that an email without "@" or without a domain is called invalid. A locked case is checked for its sharing fields only;
- `caseFormSections(problems, context)`: the index entries, each with its marks;
- `hasCaseFormChanges`, `savedCaseForm`, `withPdfFile` (a file that is not a PDF of at most 5 MB is refused at once), `casePdfState` (the stored PDF's render state and first pages), `caseSaveFailure` and `withSaveFailure`.

### Sections (`editor/sections/`)

Each takes the value and `onChange` (a patch or an updater), and reads the problems shown.

- `ContentSection` uses `TagSelector` with the case scope, and `SharingSection` uses `CaseRightsFields`, both from the designs area.
- `VideosSection` and `DocumentsSection` share `MaterialListEditor`: the list, ↑ ↓ with the focus kept, dragging by the handle, the URL field and its preview.
- `PdfSection` takes `caseItem` and the latest `documentProcessing` on edit, which the page refreshes while the pages are being rendered.
- `AnalysisSection` shows nothing without services.
- A locked case shows content, material and authors as text.

What 08's e2e helper (`e2e/teacher/support/case-form.js`) must follow, compared with the AngularJS form:

- there is no "El caso incluye videos" or "El caso incluye documentos anexos" checkbox;
- labels: the email field is `case_editor_author_email` ("Correo"), the edit page's save `case_editor_save_changes` ("Guardar cambios"), the content section `case_editor_section_content`, and the author rows are groups named `case_editor_author_number`;
- a field's messages sit in its `.case-editor-field`, and chosen tags are TagSelector's `.design-tag-chip`;
- the stored PDF opens through "Abrir PDF" (`case_view_open_pdf`), and the lock notice reads `case_editor_locked_title`.

## Tests

Vitest, with a fake client for the API (`api/__tests__/`), and plain fixtures for the model (`model/__tests__/modelFixtures.js`) and the links (`__tests__/caseLinks.test.js`, with each flag off and on, and the other areas' case links). The editor's tests (`editor/__tests__/`) render each section with its value in state (`editorTestSupport.jsx`), and the bar with the form on one `useCaseForm`, on the fixtures of `editorFixtures.js`.
