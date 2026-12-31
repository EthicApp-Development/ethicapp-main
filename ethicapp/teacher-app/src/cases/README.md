# Cases area

The React cases area of epic #1504. This folder holds the API clients, the case model and the links (#1602, sub-issue 02) that the case library (#1604, 04), the analysis tabs (#1605, 05), the case view (#1606, 06), the case form sections (#1607, 07) and the create and edit pages (#1608, 08) share. Each page sub-issue adds its code under `library/`, `analyses/`, `view/` or `editor/`, redirects its AngularJS route, turns its flag on in `caseLinks.js` and removes the AngularJS page.

The case library is React at `/teacher/cases` since #1604 (`library/`, below), and `/home#!/cases` redirects to it with its query. The case view is React at `/teacher/cases/:id` since #1606 (`view/`, below), and the new case page and a case's editor at `/teacher/cases/new` and `/teacher/cases/:id/edit` since #1608 (`editor/`, below); `/home#!/cases/:id`, `/home#!/cases/new` and `/home#!/cases/:id/edit` redirect to them.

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
| `library` | `casesLibraryTarget` | 04 (#1604), on |
| `view` | `casePageTarget` | 06 (#1606), on |
| `editor` | `newCaseTarget`, `caseEditorTarget` | 08 (#1608), on |

`REACT_CASE_PAGES` holds them and `CASE_LINK_PAGES` gathers them; every target takes a `pages` argument, so tests pass the flags they want.

Where the other areas take their case targets from here:

- `designs/designLinks.js` re-exports `casePageTarget` and `newCaseTarget` for the designs pages (the viewer's summary and claim typology, the create page, the case selector, the publication dialog);
- `activities/model/activityLinks.js` takes `casePageTarget` ("Ver caso" of a row);
- `home/homeCards.js` takes `newCaseTarget` and `casesLibraryTarget` ("Create case", "Search cases");
- `profile/takeout/summaryLinks.js` takes `casesLibraryTarget`, with `tab: 'archived'` for an archived case;
- `dashboard/rail/ActivityCard.jsx`, `designs/create/CaseSearchSelector.jsx` and `designs/share/CasePublicationDialog.jsx` draw a plain link with `targetHref(casePageTarget(id))`.

The shell's navigation (`src/shell/navigation.js`) and the AngularJS sidebar (`backend/views/home.ejs`) are not targets: 04 pointed both at `/teacher/cases` with its switch (Cases has `reactRoute: '/cases'`).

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

The share switch's flow (`case-share-switch.js`) and the publication notice (`case-publication.js`, `confirmCasePublication`) stay helpers, which 04 and 08 use. `toggleCaseShareSwitch` writes the new visibility into the case object it is given, so a React page passes it a copy, not its state.

### Case view (`caseView.js`)

`caseViewModel({ caseItem, uses, profile, ownCases, languages, licenses, uiLanguage, pages })` is the helper's `buildCaseView`, with what the AngularJS controller worked out around it: whether the teacher is the author (`isCaseAuthor`, from the profile, else from the uses answer) and, for another teacher, their copy among `ownCases` (`importedCopyOf`). It gives `id`, `title`, `authors`, `createdOn`, `isAuthor`, `statusInfo`, `newDesign`, `primary`, `menu`, `chips`, `uses`, `rights` and `materialCount`, with targets where the helper builds AngularJS URLs:

- `newDesign.target`: the design form with the case;
- `primary.target` of "Imported · View copy" (`CASE_VIEW_ACTION_VIEW_COPY`): the copy's page, for the helper's `#!/cases/:id`, which only the AngularJS app resolves;
- `uses.designs[].target`: each design's viewer.

Without the uses answer (`uses` null) the view still shows the case, and a case in use stays locked by its `hasLaunchedDesignActivity`. User: 06.

## Library (`library/`)

The case library (#1604, sub-issue 04) at `/teacher/cases`, the route `cases` (index) of `src/router/index.jsx`: the port of the AngularJS page (`CasesPageController`, `cases.index.html` and its fragments, removed), after `docs/design/cases-index/`.

- `CasesLibraryPage.jsx`: the head ("Import a shared case", "New case", the role line with "Create a design →"), the tabs "My cases", "Shared by others" and "Archived" with their counts, what the actions leave, and one tab at a time. `services` (`casesLibraryServices.js`: `casesApi`, and `designsApi` for GET /languages) is a prop, for tests.
- `useCasesQuery.js`: `?tab=`, `?status=` and `?q=`, read with `casesQueryFromSearch` and written with `casesLibrarySearchParams`. A tab and a status chip add a history entry, typing replaces it (debounced 250 ms), a tab drops the filters. Nothing is removed when the teacher leaves the page. "Shared by others" keeps its search out of the URL (debounced 150 ms), and "Show more" is the page's state, as in AngularJS.
- `useCasesLibrary.js`: the three lists and the language names; `reload()` after every change (nothing is cached); the cases whose PDF is being rendered are polled every 5 s (`processingCases`, `documentProcessing`). A failed load says `cases_load_failed`.
- `useCaseActions.js`: carries out `caseActionPlan` and `caseNoticeActionPlan`: navigation through `followTarget`; duplicate, archive and restore, delete (the dialog first, which may archive instead), import, and the sharing switch, each with its notice. Refusals go through `deleteFailure` and `importFailure`. The switch runs `toggleCaseShareSwitch` on a copy of the case, shows the visibility being saved, and says `caseVisibilityOutcome(...).messages` for 12 s. One action per case at a time.
- `CasesTabSection.jsx` ("My cases", "Archived"), `SharedCasesSection.jsx`, `CasesTable.jsx`, `CaseRow.jsx`, `CaseRowMenu.jsx`, `SharedCasesTable.jsx`, `CasesSearch.jsx`, `CasesTableFooter.jsx`, `CasesFeedback.jsx` (the sharing messages and the notice, fixed at the bottom).
- `DeleteCaseDialog.jsx`: the AngularJS delete dialog's port; it reads GET /cases/:id/uses when it opens and lists the designs that lose the case (`designsLosingCase`), or says why the server would refuse (`deleteRefusalOf`).
- `CasePublicationNoticeDialog.jsx`: what the switch asks before a case becomes public (#939). The designs area's `CasePublicationDialog` says the same but edits the case's license and rights as part of sharing a design, so the switch does not use it. The editor pages (08) ask it before a save that makes a case public, and draw their notices with `CasesFeedback.jsx`.
- `casesListLocation.js`: the library's last URL in this page load. `useCasesQuery` remembers each URL of the page; `casesListTarget()` gives it back as a target ("My cases" after a new page load), for the case view's "← Cases" (06). `returnToCasesList(navigate, { notice })` goes there with a notice in the router's state (`CASES_LIST_NOTICE_STATE`), which the page shows once when it opens and then clears, so a reload does not show it again: the case view's return after a delete.
- `cases-library.scss`: the AngularJS rules of `main.css` (`.cases-*`, `.case-delete-confirm`) in the React app's look; table rows from 1200 px, compact rows below, one column below 768 px.

## Case view (`view/`)

The case view (#1606, sub-issue 06) at `/teacher/cases/:id`, the route `cases/:id` of `src/router/index.jsx`: the port of the AngularJS view (`CaseViewController`, `cases.view.html` and the components it hosted, removed), on `caseViewModel` and `caseActionPlan`.

- `CaseViewPage.jsx`: "← Cases" (`casesListTarget()`), then the title (the only level-2 heading inside `main`), the byline, the actions, the facts, "Where it is used" and the tabs. Another `:id` (a copy's "View copy", a link) starts the page over. `services` (`caseViewServices.js`: `casesApi`, `languagesApi`, `loadProfile`, and `analysisApis` for the tabs) is a prop, for tests.
- `useCaseView.js`: GET /cases/:id first: a 404, or an id that is not a positive integer (no request), is the not-found state (`case_view_not_found`), any other failure `case_view_load_failed`. Then the uses, the profile, the languages and the licenses, each optional (without the uses the panel says `case_view_uses_failed` and the case stays locked by `hasLaunchedDesignActivity`), and, for another teacher's case, the teacher's own and archived cases, where their copy is found. While the PDF is being rendered, GET /cases/:id/document-processing every 5 s, then the case again once it completed.
- `useCaseViewActions.js`: carries out the plans, one at a time, with the AngularJS view's notices (`ethical_cases_duplicate_success`, `ethical_cases_archive_success`, `ethical_cases_unarchive_success`, `ethical_cases_import_success`, and their failures): "Edit" and "Replace PDF" navigate through `caseLinks.js` to the editor (08); "Duplicate" stays, "Duplicate to edit" opens the copy's editor; "Archive" and "Restore" stay; "Import" loads the teacher's cases again and offers "Imported · View copy"; "Delete" asks first with the library's `DeleteCaseDialog` (which may archive instead), then `returnToCasesList` with `deleteNotice`. Refusals go through `deleteFailure` (a coded one loads the view again) and `importFailure`.
- `CaseViewActions.jsx` ("New design with this case", the primary action, and the library's `CaseRowMenu` with the toggle named `cases_more_actions`), `CaseFacts.jsx`, `CaseUses.jsx`, `CaseRights.jsx`; the notices are the library's `CasesFeedback`.
- The tabs are `CaseAnalysisTabs`, with the case text (`CaseDocumentViewer` of `frontend-shared/case-material/`, `keepMounted`), the material when there is any (`CaseMaterial` with `headingLevel={3}`, its heading visually hidden as the tab names it) and the rights. The open tab is the page's state, as the AngularJS view kept it out of the URL. `onAnalysisRemoved` shows `case_analysis_remove_notice`.
- `caseDocumentText.js`: the shared viewer's `sessionDetail.*` texts read as the AngularJS view's keys ("Abrir PDF", `ethical_cases_document_processing_wait`, `ethical_cases_document_page_alt`). The viewer falls back to the PDF in a frame named `ethical_cases_document_viewer_title`, with the toolbar fragment after its URL, where the AngularJS view had an `<embed>`.
- `case-view.scss`: the AngularJS `.case-view-*` rules in the React app's look; the rendered pages, the material and the video facades share `src/styles/_case-reading.scss` with the dashboard's Caso tab.

Differences from the AngularJS view: no full-screen view of the rendered pages (the shared viewer has none; "Abrir PDF" opens the PDF in a new tab), an import refusal says why (`importFailure`) where the AngularJS view said `ethical_cases_import_error`, and the delete notice is shown by the library, which the view returns to through the router.

## Analysis tabs (`analyses/`)

The case view's tabs with its analyses (#1605, sub-issue 05), the port of the AngularJS `case-view-tabs` component and what it hosts: `case-analysis-panel`, the "Add analysis" and "Remove analysis" dialogs (`CaseAnalysisAddDialogService`, `CaseAnalysisRemoveDialogService`), the component host and the four views. The case view (`view/`, 06) mounts it.

### Mounting it (`CaseAnalysisTabs.jsx`)

`CaseAnalysisTabs` is the whole tab set of the case view, not only its analyses: the view gives its fixed tabs, and the component draws one tab list (`role="tablist"`, named by `case_analysis_tabs_label`) with them and one tab per analysis between them, in the server's order, the panels, "Add analysis" after the tab bar and the two dialogs. The view needs no tab component of its own.

```jsx
<CaseAnalysisTabs
  caseId={caseItem.id}
  isCreator={view.isAuthor}
  leadingTabs={[
    { key: CASE_TAB_TEXT, label: t('case_analysis_tab_case_text'), icon: 'fa-solid fa-book', keepMounted: true, content: <CaseDocumentViewer ... /> },
    ...(view.materialCount > 0 ? [{ key: CASE_TAB_MATERIAL, label: t('case_view_tab_material'), count: view.materialCount, content: <CaseMaterial ... /> }] : [])
  ]}
  trailingTabs={[{ key: CASE_TAB_RIGHTS, label: t('case_view_tab_rights'), content: <dl>...</dl> }]}
  activeTab={tab}
  onActiveTabChange={setTab}
  onAnalysisRemoved={({ title }) => showNotice('case_analysis_remove_notice', { title })}
/>
```

| Prop | |
| --- | --- |
| `caseId` | the case; another id drops the list and reads the new case's |
| `isCreator` | whether the teacher created the case (`caseViewModel`'s `isAuthor`, as the AngularJS view's `can-add-analyses`): only the creator gets "Add analysis" and "Remove analysis", and only the creator may read the analyses at all (the list answers [] to anyone else, so another teacher sees no analysis tab) |
| `leadingTabs`, `trailingTabs` | the fixed tabs before and after the analyses: `{ key, label, icon?, count?, content, keepMounted?, className? }`. The first leading tab is the default one. `keepMounted` keeps a tab rendered, hidden, while another is open, as the AngularJS view keeps the case text so that its pages are not loaded again; every other tab renders only while open |
| `activeTab`, `onActiveTabChange(key)` | the open tab, when the view keeps it (for example in the URL); without `activeTab` the component keeps its own. A key that is not among the tabs, such as an analysis not listed yet or just removed, shows the first tab without calling `onActiveTabChange` |
| `onAnalysisRemoved({ serviceId, title })` | called once an analysis was removed, after the first tab opened. The AngularJS view shows `case_analysis_remove_notice` with the title; the React view shows it with its own notices |
| `apis`, `pollIntervalMs`, `logger` | for tests: `{ caseAnalysesApi, externalServicesApi }` default to the pages' instances |

`caseTabs.js` names the fixed tabs' keys: `CASE_TAB_TEXT` (`@text`), `CASE_TAB_MATERIAL` (`@material`), `CASE_TAB_RIGHTS` (`@rights`). An analysis tab's key is its service id, kebab-case, so it cannot collide with them. A case whose only tab is the case text, with nothing to add, shows no tab bar and no `tabpanel` role, as the AngularJS view; the view can rely on the first tab being drawn either way.

The tabs follow the WAI-ARIA tabs pattern with automatic activation (`CaseTabList.jsx`): the arrow keys, Home and End move between tabs and open them, and only the open tab is in the tab order. An analysis tab's accessible name is its title, then its status for screen readers ("Evaluación del caso (Listo)"); the visible status is its icon. The tab title is the manifest's `tabTitle` in the page's language, else its `label`, then the other language's, then the service id (`caseAnalysisTabTitle`).

What the e2e characterization tests (`e2e/teacher/tests/case-analyses.spec.js`) find through `support/case-view.js`, and the view must keep: the tab list inside `main`, a single visible `tabpanel`, "Add analysis" as a button of `main`, the panel's "Remove analysis", the two dialogs by their titles, and the removal notice by its text.

### The list and its polling (`caseAnalysesPoller.js`, `useCaseAnalyses.js`)

A plain poller per case, which `useCaseAnalyses` starts on mount and stops on unmount or when the case changes, with the AngularJS rules:

- GET `/cases/:id/analyses` (statuses, no documents) when it starts, and every `CASE_ANALYSES_POLL_INTERVAL_MS` (5 s, `helpers/case-analyses.js`) while an analysis is requested or processing and not stale;
- one list request at a time: a refresh asked while one runs sends one more after it, and the next poll is scheduled once the request settled;
- a local change (the list "Add analysis" answered, an accepted generation, an edit stored, an analysis removed) bumps a revision, and a list response requested before it is dropped and the list read again, so it cannot undo the change;
- a failed list keeps the analyses shown and says `case_analysis_list_failed` with "Retry"; "Add analysis" hides until the list reads again.

The poller also requests generations (`generate(serviceId)`): an accepted one is merged into the list (`mergeCaseAnalysis`, which keeps the list's `ui` and `usable`) and followed even if its panel closed; "busy" and "disabled" read the list again.

### The panel (`CaseAnalysisPanel.jsx`) and the views (`caseAnalysisViews.js`, `views/`)

An analysis's panel exists only while its tab is open. It reads GET `/cases/:id/analyses/:serviceId` on opening and again when the list reports another `status`, `updatedAt` or `stale` (`caseAnalysisChanged`), and shows the processing (with the previous result note), stuck, failed, ready and ready-with-error states, the dates, the unusable service note, "Generate again" with its confirmation and its busy, disabled and failure notices, and the creator's "Remove analysis".

The document is drawn by the view registered for the manifest's `ui.component` in `CASE_ANALYSIS_VIEWS`, whose names are the AngularJS allowlist's (`CASE_ANALYSIS_COMPONENTS`); any other name gets `GenericAnalysisView` (`genericCaseAnalysisFields`). A view receives `analysis`, `caseId`, `onAnalysisUpdated(analysis)`, `caseAnalysesApi` and `logger`.

| Component | View | Stores |
| --- | --- | --- |
| `case-evaluation` | `CaseEvaluationView` (#844, `case-evaluation.js`) | nothing |
| `case-evidence-inventory` | `EvidenceInventoryView` (#652, `evidence-inventory.js`) | PUT with the facts and exclusions, as reviewed |
| `case-topic-listing` | `TopicListingView` (#845, `topic-listing.js`, `ordered-list.js`) | PUT with the topics in order, new ones without id |
| `mock-case-analysis` | `MockCaseAnalysisView` | nothing |

The editable views keep the AngularJS form's rules (`views/analysisDrafts.js`): blank required texts block the save, the texts are trimmed as `ng-trim` kept them, and the draft is kept while the analysis reloads until it is saved or cancelled. A refused PUT shows the helper's message and, for a 400, the server's `details`; the helpers read a refusal as `$http` rejects it, and `caseAnalysisRefusals.js` hands them the ApiError in that shape.

### The dialogs

`AddCaseAnalysisDialog` reads the usable case-scoped services again when it opens (GET `/external-services?scope=case` in the page's language, `designs/api/externalServicesApi.js`), offers those the case has not chosen, asks for one at least, and sends POST `/cases/:id/analyses`; the list it answers replaces the tabs' and the first new analysis opens. `RemoveCaseAnalysisDialog` asks first, warns when a generation is running, and sends DELETE. Both stay open while their request runs and when it fails, on the shared `dashboard/corrections/ModalDialog.jsx`.

`CaseAnalysisServiceChoices.jsx`, the dialog's list of services (the AngularJS `case-analysis-options` without its switch), is a separate component, which the case form's analysis section (`AnalysisSection`, 07) also draws under its own switch since #1608, so both offer the services alike.

### Differences from the AngularJS tabs

- The tabs read the case-scoped services once per language for the creator, to know whether "Add analysis" has anything to offer, without the AngularJS catalog cache.
- The open tab can be kept by the view (`activeTab`), and a key not listed yet shows the case text until the list has it, so a link can open an analysis tab.
- The styles are Bootstrap 5's (`case-analyses.scss`, from the AngularJS rules of `css/main.css`).

## Editor (`editor/`)

The case form's sections (#1607, sub-issue 07), laid out as `docs/design/case-editor/` and the epic's decisions of 2026-12-31 settle: one page of sections in the order title, language and tags; PDF; videos; documents; authors; visibility, rights and license; and on creation the AI analyses. The create and edit pages (#1608, 08) mount them, at the routes `cases/new` and `cases/:id/edit` of `src/router/index.jsx`: the port of the AngularJS `CasesController`, `cases.new.html`, `cases.edit.html` and the `case-form-editor` component and its sections, removed with the development page that drew the sections before (`src/dev/CaseEditorDevPage.jsx`).

### The pages

- `NewCasePage.jsx` (`/teacher/cases/new`): the form starts private, under the default license, in the page's language when the catalog has it, with the case-scoped AI analyses once they load. Saving creates the case and opens its view (`casePageTarget`, which reaches whichever view is live; decision 10).
- `EditCasePage.jsx` (`/teacher/cases/:id/edit`): GET `/cases/:id`, the form from it (`caseFormFromCase`), and after a save the case read again for its PDF, visibility and public designs, while the form keeps what the teacher typed. It stays on the form and says "Caso actualizado" (`ethical_cases_update_success`). A case an activity has used saves only its sharing, and its lock notice's "Duplicar para editar" opens the copy in the editor. An unknown case, or one the teacher may not read (404), shows the not-found page; another failure says `case_editor_load_failed`.
- `CaseEditorScreen.jsx`: what both draw around the form: `CaseEditorBar`, `CaseForm`, `CasePublicationNoticeDialog` and `CasesFeedback` from `library/`, and `CaseLeaveGuard`.
- `useCaseEditorSave.js`: the save as "What a page uses" below says, with the publication notice before a save that makes the case public (`confirmCasePublication`), the notices (12 s for what the save did to the designs that use the case, `caseVisibilityOutcome`), and the refusals through `caseSaveFailure`. One save at a time.
- `CaseLeaveGuard.jsx`: the design editor's question (frame K, `design_editor_saving_leave_*` with `case_editor_leave_body`) while the form is `dirty`: react-router's blocker for the app's routes ("← Casos", "Cancelar", the sidebar), `beforeunload` for the rest. The design editor's `LeaveGuard` is tied to its autosave, so the case editor has its own. "Cancelar" and "← Casos" lead to the library as the teacher left it (`casesListTarget`), at once when nothing changed. After creating, the page lets its own navigation through (`allowLeaveRef`).
- `useDocumentProcessing.js`: while the stored PDF is pending or processing, GET `/cases/:id/document-processing` every 5 s, then the case again for its page images (frame J).
- `useCaseFormOptions`'s `ready` waits for the profile too (#1608), so the edit page knows whether the teacher is the first author.

### What a page uses

| Piece | What it does |
| --- | --- |
| `useCaseFormOptions({ services, locale, withAnalyses })` | loads the languages, licenses, profile, YouTube and Google support and, on creation, the case-scoped AI services; `ready` once the languages and licenses have, and the profile was asked for |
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

What the e2e helper (`e2e/teacher/support/case-form.js`) follows since #1608, compared with the AngularJS form:

- there is no "El caso incluye videos" or "El caso incluye documentos anexos" checkbox;
- labels: the email field is `case_editor_author_email` ("Correo"), the edit page's save `case_editor_save_changes` ("Guardar cambios"), the content section `case_editor_section_content`, and the author rows are groups named `case_editor_author_number`;
- a field's messages sit in its `.case-editor-field`, and chosen tags are TagSelector's `.design-tag-chip`;
- the stored PDF opens through "Abrir PDF" (`case_view_open_pdf`), and the lock notice reads `case_editor_locked_title`.

## Tests

Vitest, with a fake client for the API (`api/__tests__/`), and plain fixtures for the model (`model/__tests__/modelFixtures.js`) and the links (`__tests__/caseLinks.test.js`, with each flag off and on, and the other areas' case links). The editor's tests (`editor/__tests__/`) render each section with its value in state (`editorTestSupport.jsx`), the bar with the form on one `useCaseForm`, on the fixtures of `editorFixtures.js`, and the create and edit pages in a memory data router over a fake client whose store the saves change (`pageTestSupport.jsx`). The library's page (`library/__tests__/CasesLibraryPage.test.jsx`) runs over a fake client whose store the actions change.

The case view (`view/__tests__/CaseViewPage.test.jsx`) runs over a fake client whose store the actions change, with the analysis tabs' fakes. The analysis tabs (`analyses/__tests__/`) run on a fake case analyses API that keeps the case's analyses as the requests change them, as `e2e/teacher/support/case-analyses.js` does on the stack (`analysesTestSupport.jsx`), with fake timers for the polling: the poller's rules, each panel state, a generation that finishes while polling, a list answer that arrives after a local change, adding and removing an analysis, an unknown component name, and the edits stored with PUT, in both languages.
