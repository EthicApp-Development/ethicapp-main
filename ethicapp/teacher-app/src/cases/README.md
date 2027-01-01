# Cases area

The teacher's cases pages (epic #1504): the case library at `/teacher/cases` (`library/`), a case's view at `/teacher/cases/:id` (`view/`) with its analysis tabs (`analyses/`), and the new case page and a case's editor at `/teacher/cases/new` and `/teacher/cases/:id/edit` (`editor/`). They share the API clients (`api/`), the case model (`model/`) and the links (`caseLinks.js`).

The old hash routes `/home#!/cases`, `/home#!/cases/new`, `/home#!/cases/:id` and `/home#!/cases/:id/edit` lead to these pages, query included (`GET /home` redirects to `/teacher/`, and `src/router/legacyHashRoutes.js` replaces the `#!` route, #1622), so bookmarks and links in emails keep working.

The model's plain helpers live beside their users, each with its Vitest suite: `model/` (`casesTable.js`, `casesFilters.js`, `casesSharedTable.js`, `caseStatus.js`, `caseViewBuilder.js`, `caseActionFeedback.js`, `casePublication.js`, `caseVisibilityResult.js`, `newDesignFromCase.js`, `orderedList.js`), `analyses/` (`caseAnalyses.js`, `caseAnalysisOptions.js`), `analyses/views/` (`caseEvaluation.js`, `evidenceInventory.js`, `topicListing.js`), `editor/` (`caseVideosForm.js`, `caseDocumentsForm.js`) and `library/` (`caseShareSwitch.js`).

## API (`api/`)

Two factories over an API client (`src/api/apiClient.js`), each with an instance over `teacherApi` for the pages. Tests build their own client with a fake fetch (`src/designs/api/__tests__/apiTestSupport.js`).

A refused request rejects with the client's `ApiError` (`status`, `code`, `kind`); an answer of another shape rejects with an `Error`; an id that is not a positive integer throws a `TypeError` before any request. An expired session starts the page's expiry flow through the client, as on every other page.

### Cases (`api/casesApi.js`)

`createCasesApi(api)` and `casesApi`, over the routes of `backend/controllers/cases.js`, `case-videos.js` and `case-documents.js` (GET `/licenses` is `designs.js`'s).

| Method | Request | Resolves | Used by |
| --- | --- | --- | --- |
| `own()` | GET `/cases` | the teacher's cases, not archived, with `usage` | library, view (the teacher's copy) |
| `shared()` | GET `/cases?scope=public` | the cases other teachers share, without `usage` | library |
| `archived()` | GET `/cases?scope=archived` | the teacher's archived cases | library, view, the takeout import (#1582) |
| `search(query)` | GET `/cases/search?q=` | at most 20 cases a design may use; [] without a request below two characters | the designs area |
| `byId(id)` | GET `/cases/:id` | the case with its document and material | view, editor pages, the designs area |
| `uses(id)` | GET `/cases/:id/uses` | `{ ownDesigns, activityCount }`, and for the author `otherDesignCount`, `otherTeacherCount`, `designsKeepingAccess` | library (delete dialog), view |
| `documentProcessing(id)` | GET `/cases/:id/document-processing` | `{ caseId, caseUuid, documentProcessing }` | library, view (polling) |
| `licenses()` | GET `/licenses` | the licenses, by code | view, form sections |
| `videoSupport()`, `documentSupport()` | GET `/cases/videos/support`, `/cases/documents/support` | `{ enabled }` | form sections |
| `previewVideo(url)`, `previewDocument(url)` | POST `/cases/videos/preview`, `/cases/documents/preview` with `{ url }` | the preview | form sections |
| `create(caseData)` | POST `/cases`, multipart | the new case | editor pages |
| `update(id, caseData)` | PATCH `/cases/:id`, multipart | the saved case, with `affectedDesignIds` | editor pages |
| `remove(id)` | DELETE `/cases/:id` | nothing | library, view |
| `updateVisibility(id, visibility)` | PATCH `/cases/:id/visibility` with `{ visibility }` | `{ id, visibility, public, licenseCode, affectedDesignIds, designsKeepingAccess }` | library (sharing switch) |
| `updateSharing(id, sharing)` | PATCH `/cases/:id/sharing` with the sharing fields given | the case's sharing, with `affectedDesignIds` | editor pages (a locked case), the designs area's publication dialog |
| `importCase(id)` | POST `/cases/:id/import` | the teacher's copy | library, view |
| `duplicate(id)` | POST `/cases/:id/duplicate` | the copy | library, view |
| `setArchived(id, archived)` | PATCH `/cases/:id/archive` with `{ archived }` | `{ id, archived }` | library, view |

Create and edit send multipart bodies, built by `createCaseFormData(caseData)` and `updateCaseFormData(caseData)` with the case form helpers (`editor/caseVideosForm.js`, `editor/caseDocumentsForm.js`, `analyses/caseAnalysisOptions.js`):

- `title`, then (create only) `pdf`; then `authors` (JSON), `visibility`, `license_code`, `rights_status`, `language_code`, `attribution_text`, `license_notes`, `permission_statement`, `commercial_source` and `tag_ids` (JSON), with a default for an empty field (`private`, `CC-BY-NC-SA-4.0`, `own_work`, `es_CL`, `""`);
- `videos` (JSON ids) and `documents` (JSON URLs) only when the list differs from `initialVideoIds` and `initialDocumentKeys`: the server keeps a case's videos and documents when the field is absent, and an emptied list removes them;
- create: `analysisServiceIds` (JSON) only when analysis is on with services chosen (`analysisEnabled`, `analysisSelection`); edit never sends it;
- edit: `pdf` last, only when a new one was chosen.

`caseData` is the form model: `title`, `pdf` (a `File`), `authors` (`{ authorFirstname, authorLastname, authorEmail }`), `visibility`, `licenseCode`, `rightsStatus`, `languageCode`, `attributionText`, `licenseNotes`, `permissionStatement`, `commercialSource`, `tags` (`{ id }`), `videos`, `initialVideoIds`, `documents`, `initialDocumentKeys`, `analysisEnabled`, `analysisSelection`. `editor/caseForm.js` produces it (`caseFormData`).

What the pages handle themselves:

- Nothing is cached: a page loads what it shows again (the library after each action, the view for the teacher's copy). The form reads the video and document support once per page and keeps them.
- After a save that made designs private, the page reads them from the answer with `caseVisibilityOutcome` (below).
- The lists reject an answer that is not a list.

### Case analyses (`api/caseAnalysesApi.js`)

`createCaseAnalysesApi(api)` and `caseAnalysesApi`, over the routes of `backend/controllers/case-analyses.js`. Only the case's creator may call these routes; another case answers 404.

| Method | Request | Resolves | Used by |
| --- | --- | --- | --- |
| `list(id)` | GET `/cases/:id/analyses` | the chosen services with `status`, `ui`, `usable`, no documents; [] on 403 or 404 | analysis tabs |
| `add(id, serviceIds)` | POST `/cases/:id/analyses` with `{ serviceIds }` | the case's analyses, the new ones reserved | analysis tabs |
| `get(id, serviceId)` | GET `/cases/:id/analyses/:serviceId` | one analysis with its document | analysis tabs, the claim typology (#1554) |
| `generate(id, serviceId)` | POST `.../generate` | `{ outcome, analysis }`: `accepted` (202), `busy` (409), `disabled` (503 `CASE_ANALYSIS_SERVICE_DISABLED`) | analysis tabs |
| `remove(id, serviceId)` | DELETE `/cases/:id/analyses/:serviceId` | nothing; a 404 `CASE_ANALYSIS_NOT_FOUND` (removed already) resolves too | analysis tabs |
| `save(id, serviceId, document)` | PUT `/cases/:id/analyses/:serviceId` with `{ document }` | the analysis with its document; 400 carries `details` in `error.body` | analysis tabs |

Only the server's 503 `CASE_ANALYSIS_SERVICE_DISABLED` resolves "disabled"; an outage of the edge rejects with an `ApiError` of kind `unavailable`.

The design viewer's claim typology reads the case's evidence inventory through `get` (`useClaimTypology`'s `caseAnalysesApi` option), in place of its own `designs/viewer/typology/caseAnalysisApi.js`.

## Links (`caseLinks.js`)

Every link to a cases page goes through a target function, as `src/designs/designLinks.js` and `src/activities/model/activityLinks.js` do. A target is a router path below `/teacher/`; the router's `<Link to>` draws one, `navigate` goes to one and `reactHref` (`src/shell/navigation.js`) gives its full URL for a plain link.

| Function | Leads to |
| --- | --- |
| `casesLibraryTarget({ tab, status, q })` | `/cases[?tab=&status=&q=]`, defaults and unknown values left out (`casesLibrarySearchParams`) |
| `casePageTarget(id)` | `/cases/:id` |
| `newCaseTarget()` | `/cases/new` |
| `caseEditorTarget(id)` | `/cases/:id/edit` |

Where the other areas take their case targets from here:

- `designs/designLinks.js` re-exports `casePageTarget` and `newCaseTarget` for the designs pages (the viewer's summary and claim typology, the create page, the case selector, the publication dialog);
- `activities/model/activityLinks.js` takes `casePageTarget` ("Ver caso" of a row);
- `home/homeCards.js` takes `newCaseTarget` and `casesLibraryTarget` ("Create case", "Search cases");
- `profile/takeout/summaryLinks.js` takes `casesLibraryTarget`, with `tab: 'archived'` for an archived case;
- `dashboard/rail/ActivityCard.jsx` takes `casePageTarget` for its router link to the activity's case;
- `designs/create/CaseSearchSelector.jsx` (its "Caso actual" line), `designs/create/ChosenCasePreview.jsx` ("Ver caso", in a new tab) and `designs/share/CasePublicationDialog.jsx` draw a plain link with `reactHref(casePageTarget(id))`; the design create page's notice links to `casesLibraryTarget({ tab: 'archived' })`.

The shell's navigation (`src/shell/navigation.js`, where Cases has `reactRoute: '/cases'`) links to `/teacher/cases` directly.

## Model (`model/`)

Plain functions, no React; `model/index.js` exports them all.

### Library (`casesLibrary.js`)

| Function | |
| --- | --- |
| `caseTables({ own, shared, archived }, languageNames)` | the three tabs' rows, newest first: `mine` and `archived` are `buildCaseRow`'s (`id`, `caseItem`, `title`, `meta`, `statusInfo`, `status`, `designs`, `primary`, `menu`, `sharing`), `shared` `buildSharedCaseRow`'s (`id`, `caseItem`, `title`, `meta`, `author`, `license`, `rightsKey`, `importState`, `copyId`) with `newDesignTarget` in place of `newDesignHref` |
| `casesTabView(tables, tab, { status, query, visibleCount })` | one tab with its filters: `total`, `rows`, `visibleRows`, `hasMore`, `chips` ("My cases" only), `hasNoMatches`. "My cases" takes the URL's status and search; "Shared by others" its own search, kept out of the URL; "Archived" shows every row |
| `caseTabCounts(tables)` | the tab counts |
| `processingCases(tables)` | the cases of "My cases" and "Archived" whose PDF is being rendered, to poll with `documentProcessing` |
| `casesQueryFromSearch(search)` | `{ tab, status, query }` from `?tab=`, `?status=`, `?q=`; `casesLibrarySearchParams` (`caseLinks.js`) writes them back |
| `languageNamesByCode(languages)` | code → name, from GET `/languages`, for the rows' language |

Labels are translation keys with their parameters (`{ key, params }`), or plain `text`. "Show more" adds `CASES_PAGE_SIZE` to `visibleCount`. Nothing removes the URL's parameters when the teacher leaves the page, so a bookmark keeps its query (#1576). User: the library.

### Actions (`caseActions.js`)

`caseActionPlan(subject, action, pages)` says what an action of a library row or of the case view does (`subject` is the row or the view, with `id` and `title`); the page carries it out:

- `{ kind: 'navigate', target }`: "Edit" and "Replace PDF" (the editor), "View" (the case), "New design with this case" (the design form);
- `{ kind: 'duplicate', caseId, thenEdit }`: `casesApi.duplicate`, then the copy's editor for "Duplicate to edit", or `duplicateNotice`;
- `{ kind: 'set-archived', caseId, title, archived }`: "Archive" and "Restore", `casesApi.setArchived`;
- `{ kind: 'delete', caseId, title }`: the delete dialog first (`designsLosingCase(uses)`, `deleteRefusalOf(uses)`, `deleteChoiceOf`), then `casesApi.remove`;
- `{ kind: 'import', caseId }`: the case view's "Import", `casesApi.importCase`.

A disabled, unknown or missing action has no plan (null). `caseActionTarget` is the target of a navigating action, for a page that draws it as a link. `caseNoticeActionPlan(action)` says what a notice's link does: "Edit copy" navigates to the copy's editor, "View in My cases" is `{ kind: 'show-tab', tab: 'mine' }`, "Undo" is a `set-archived` restore (the page names the case from its lists). Users: the library and the view.

### Notices (`caseNotices.js`)

The notices of `caseActionFeedback.js`, `{ messageKey, params, tone, actions }`, shown one at a time for `NOTICE_TIMEOUT_MS`: `duplicateNotice`, `importNotice`, `archiveNotice`, `restoreNotice`, `deleteNotice` and the failure notices.

The helper reads a refusal in the shape `{ status, data: { code } }`. `deleteFailure(error)` and `importFailure(error)` read the client's `ApiError` (`code`), hand the helper that shape, and say whether to load again: after a coded delete refusal (`CASE_NOT_FOUND`, `CASE_USED_BY_LAUNCHED_ACTIVITY`, `CASE_USED_BY_OTHER_TEACHERS`) the lists or the view, after `CASE_NOT_IMPORTABLE` the shared cases. Pass refusals through them, not to the helper: an `ApiError` given to the helper always gets the generic message. Users: the library and the view.

### Visibility (`caseVisibility.js`)

`caseVisibilityOutcome(result, previousVisibility)`, for the answer of `update`, `updateVisibility` or `updateSharing`: `{ caseId, visibility, madePrivate, affectedDesignIds, designsKeepingAccess, messages }`. `affectedDesignIds` are the designs the save made private; `messages` are what the page says, each `{ key, params }` (the helper's `values`), in order: those designs (#934), then, when the save took a public case private, the designs of other teachers that keep it (#939). Users: the library (sharing switch), the editor pages (save).

The share switch's flow (`library/caseShareSwitch.js`) and the publication notice (`model/casePublication.js`, `confirmCasePublication`) are helpers of their own, which the library and the editor pages use. `toggleCaseShareSwitch` writes the new visibility into the case object it is given, so a React page passes it a copy, not its state.

### Case view (`caseView.js`)

`caseViewModel({ caseItem, uses, profile, ownCases, languages, licenses, uiLanguage, pages })` is `buildCaseView` (`caseViewBuilder.js`) with what the page works out around it: whether the teacher is the author (`isCaseAuthor`, from the profile, else from the uses answer) and, for another teacher, their copy among `ownCases` (`importedCopyOf`). It gives `id`, `title`, `authors`, `createdOn`, `isAuthor`, `statusInfo`, `newDesign`, `primary`, `menu`, `chips`, `uses`, `rights` and `materialCount`, with router targets beside the builder's URLs:

- `newDesign.target`: the design form with the case;
- `primary.target` of "Imported · View copy" (`CASE_VIEW_ACTION_VIEW_COPY`): the copy's page;
- `uses.designs[].target`: each design's viewer.

`menu` starts with "Open PDF" (`CASE_VIEW_ACTION_OPEN_PDF`, `case_view_open_pdf`, #1641) whenever the case has a stored PDF, also while its pages are being rendered or after rendering failed: `caseViewOpenPdfAction` gives it the PDF the case text links to (the `content` representation, else `pdfPath`) as its `href`, which stays a URL since the protected upload is served outside the router. The author's menu goes on with Duplicate, Archive or Restore, and Delete; another teacher's holds only "Open PDF", and a case without a PDF gives them no menu.

Without the uses answer (`uses` null) the view still shows the case, and a case in use stays locked by its `hasLaunchedDesignActivity`. User: the view.

## Library (`library/`)

The case library (#1604) at `/teacher/cases`, the route `cases` (index) of `src/router/index.jsx`, after `docs/design/cases-index/`.

- `CasesLibraryPage.jsx`: the head ("Import a shared case", "New case", the role line with "Create a design →"), the tabs "My cases", "Shared by others" and "Archived" with their counts, what the actions leave, and one tab at a time. `services` (`casesLibraryServices.js`: `casesApi`, and `designsApi` for GET /languages) is a prop, for tests.
- `useCasesQuery.js`: `?tab=`, `?status=` and `?q=`, read with `casesQueryFromSearch` and written with `casesLibrarySearchParams`. A tab and a status chip add a history entry, typing replaces it (debounced 250 ms), a tab drops the filters. Nothing is removed when the teacher leaves the page. "Shared by others" keeps its search out of the URL (debounced 150 ms), and "Show more" is the page's state.
- `useCasesLibrary.js`: the three lists and the language names; `reload()` after every change (nothing is cached); the cases whose PDF is being rendered are polled every 5 s (`processingCases`, `documentProcessing`). A failed load says `cases_load_failed`.
- `useCaseActions.js`: carries out `caseActionPlan` and `caseNoticeActionPlan`: navigation through the router's `navigate`; duplicate, archive and restore, delete (the dialog first, which may archive instead), import, and the sharing switch, each with its notice. Refusals go through `deleteFailure` and `importFailure`. The switch runs `toggleCaseShareSwitch` on a copy of the case, shows the visibility being saved, and says `caseVisibilityOutcome(...).messages` for 12 s. One action per case at a time.
- `CasesTabSection.jsx` ("My cases", "Archived"), `SharedCasesSection.jsx`, `CasesTable.jsx`, `CaseRow.jsx`, `CaseRowMenu.jsx` (an entry with an `href` is a link that opens in a new tab, which only the case view's menu uses; the rows' menus hold actions only), `SharedCasesTable.jsx`, `CasesSearch.jsx`, `CasesTableFooter.jsx`, `CasesFeedback.jsx` (the sharing messages and the notice, fixed at the bottom).
- `DeleteCaseDialog.jsx`: asks before deleting; it reads GET /cases/:id/uses when it opens and lists the designs that lose the case (`designsLosingCase`), or says why the server would refuse (`deleteRefusalOf`).
- `CasePublicationNoticeDialog.jsx`: what the switch asks before a case becomes public (#939). The designs area's `CasePublicationDialog` says the same but edits the case's license and rights as part of sharing a design, so the switch does not use it. The editor pages ask it before a save that makes a case public, and draw their notices with `CasesFeedback.jsx`.
- `casesListLocation.js`: the library's last URL in this page load. `useCasesQuery` remembers each URL of the page; `casesListTarget()` gives it back as a target ("My cases" after a new page load), for the case view's "← Cases". `returnToCasesList(navigate, { notice })` goes there with a notice in the router's state (`CASES_LIST_NOTICE_STATE`), which the page shows once when it opens and then clears, so a reload does not show it again: the case view's return after a delete.
- `cases-library.scss`: the library's styles (`.cases-*`, `.case-delete-confirm`); table rows from 1200 px, compact rows below, one column below 768 px.

## Case view (`view/`)

The case view (#1606) at `/teacher/cases/:id`, the route `cases/:id` of `src/router/index.jsx`, on `caseViewModel` and `caseActionPlan`.

- `CaseViewPage.jsx`: "← Cases" (`casesListTarget()`), then the title (the only level-2 heading inside `main`), the byline, the actions, the facts, "Where it is used" and the tabs. Another `:id` (a copy's "View copy", a link) starts the page over. `services` (`caseViewServices.js`: `casesApi`, `languagesApi`, `loadProfile`, and `analysisApis` for the tabs) is a prop, for tests.
- `useCaseView.js`: GET /cases/:id first: a 404, or an id that is not a positive integer (no request), is the not-found state (`case_view_not_found`), any other failure `case_view_load_failed`. Then the uses, the profile, the languages and the licenses, each optional (without the uses the panel says `case_view_uses_failed` and the case stays locked by `hasLaunchedDesignActivity`), and, for another teacher's case, the teacher's own and archived cases, where their copy is found. While the PDF is being rendered, GET /cases/:id/document-processing every 5 s, then the case again once it completed.
- `useCaseViewActions.js`: carries out the plans, one at a time, with their notices (`ethical_cases_duplicate_success`, `ethical_cases_archive_success`, `ethical_cases_unarchive_success`, `ethical_cases_import_success`, and their failures): "Edit" and "Replace PDF" navigate through `caseLinks.js` to the editor; "Duplicate" stays, "Duplicate to edit" opens the copy's editor; "Archive" and "Restore" stay; "Import" loads the teacher's cases again and offers "Imported · View copy"; "Delete" asks first with the library's `DeleteCaseDialog` (which may archive instead), then `returnToCasesList` with `deleteNotice`. Refusals go through `deleteFailure` (a coded one loads the view again) and `importFailure`.
- `CaseViewActions.jsx` ("New design with this case", the primary action, and the library's `CaseRowMenu` with the toggle named `cases_more_actions`, drawn when the menu has entries), `CaseFacts.jsx`, `CaseUses.jsx`, `CaseRights.jsx`; the notices are the library's `CasesFeedback`. "Open PDF" is a link entry of the menu: a real `<a>` that opens the PDF in a new tab (`target="_blank"`, `rel="noreferrer"`), closes the menu when chosen, and opens on Space as on Enter. The link at the bottom of the case text stays.
- The tabs are `CaseAnalysisTabs`, with the case text (`CaseDocumentViewer` of `frontend-shared/case-material/`, `keepMounted`), the material when there is any (`CaseMaterial` with `headingLevel={3}`, its heading visually hidden as the tab names it) and the rights. The open tab is the page's state, kept out of the URL. `onAnalysisRemoved` shows `case_analysis_remove_notice`.
- `caseDocumentText.js`: the shared viewer's `sessionDetail.*` texts read as the case view's own keys ("Abrir PDF", `ethical_cases_document_processing_wait`, `ethical_cases_document_page_alt`), so the view keeps its words. The viewer falls back to the PDF in a frame named `ethical_cases_document_viewer_title`, with the toolbar fragment after its URL.
- `case-view.scss`: the view's styles (`.case-view-*`); the rendered pages, the material and the video facades share `src/styles/_case-reading.scss` with the dashboard's Caso tab.

The rendered pages have no full-screen view ("Abrir PDF", in the menu and below the case text, opens the PDF in a new tab), an import refusal says why (`importFailure`), and the delete notice is shown by the library, which the view returns to through the router.

## Analysis tabs (`analyses/`)

The case view's tabs with its analyses (#1605): the tab set, each analysis's panel, the "Add analysis" and "Remove analysis" dialogs and the four analysis views. The case view (`view/`) mounts it.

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
| `isCreator` | whether the teacher created the case (`caseViewModel`'s `isAuthor`): only the creator gets "Add analysis" and "Remove analysis", and only the creator may read the analyses at all (the list answers [] to anyone else, so another teacher sees no analysis tab) |
| `leadingTabs`, `trailingTabs` | the fixed tabs before and after the analyses: `{ key, label, icon?, count?, content, keepMounted?, className? }`. The first leading tab is the default one. `keepMounted` keeps a tab rendered, hidden, while another is open, as the view does for the case text so that its pages are not loaded again; every other tab renders only while open |
| `activeTab`, `onActiveTabChange(key)` | the open tab, when the view keeps it (for example in the URL); without `activeTab` the component keeps its own. A key that is not among the tabs, such as an analysis not listed yet or just removed, shows the first tab without calling `onActiveTabChange` |
| `onAnalysisRemoved({ serviceId, title })` | called once an analysis was removed, after the first tab opened. The view shows `case_analysis_remove_notice` with the title in its own notices |
| `apis`, `pollIntervalMs`, `logger` | for tests: `{ caseAnalysesApi, externalServicesApi }` default to the pages' instances |

`caseTabs.js` names the fixed tabs' keys: `CASE_TAB_TEXT` (`@text`), `CASE_TAB_MATERIAL` (`@material`), `CASE_TAB_RIGHTS` (`@rights`). An analysis tab's key is its service id, kebab-case, so it cannot collide with them. A case whose only tab is the case text, with nothing to add, shows no tab bar and no `tabpanel` role; the view can rely on the first tab being drawn either way.

The tabs follow the WAI-ARIA tabs pattern with automatic activation (`CaseTabList.jsx`): the arrow keys, Home and End move between tabs and open them, and only the open tab is in the tab order. An analysis tab's accessible name is its title, then its status for screen readers ("Evaluación del caso (Listo)"); the visible status is its icon. The tab title is the manifest's `tabTitle` in the page's language, else its `label`, then the other language's, then the service id (`caseAnalysisTabTitle`).

What the e2e characterization tests (`e2e/teacher/tests/case-analyses.spec.js`) find through `support/case-view.js`, and the view must keep: the tab list inside `main`, a single visible `tabpanel`, "Add analysis" as a button of `main`, the panel's "Remove analysis", the two dialogs by their titles, and the removal notice by its text.

### The list and its polling (`caseAnalysesPoller.js`, `useCaseAnalyses.js`)

A plain poller per case, which `useCaseAnalyses` starts on mount and stops on unmount or when the case changes:

- GET `/cases/:id/analyses` (statuses, no documents) when it starts, and every `CASE_ANALYSES_POLL_INTERVAL_MS` (5 s, `caseAnalyses.js`) while an analysis is requested or processing and not stale;
- one list request at a time: a refresh asked while one runs sends one more after it, and the next poll is scheduled once the request settled;
- a local change (the list "Add analysis" answered, an accepted generation, an edit stored, an analysis removed) bumps a revision, and a list response requested before it is dropped and the list read again, so it cannot undo the change;
- a failed list keeps the analyses shown and says `case_analysis_list_failed` with "Retry"; "Add analysis" hides until the list reads again.

The poller also requests generations (`generate(serviceId)`): an accepted one is merged into the list (`mergeCaseAnalysis`, which keeps the list's `ui` and `usable`) and followed even if its panel closed; "busy" and "disabled" read the list again.

### The panel (`CaseAnalysisPanel.jsx`) and the views (`caseAnalysisViews.js`, `views/`)

An analysis's panel exists only while its tab is open. It reads GET `/cases/:id/analyses/:serviceId` on opening and again when the list reports another `status`, `updatedAt` or `stale` (`caseAnalysisChanged`), and shows the processing (with the previous result note), stuck, failed, ready and ready-with-error states, the dates, the unusable service note, "Generate again" with its confirmation and its busy, disabled and failure notices, and the creator's "Remove analysis".

The document is drawn by the view registered for the manifest's `ui.component` in `CASE_ANALYSIS_VIEWS`, whose names are the allowlist of `CASE_ANALYSIS_COMPONENTS` (`caseAnalyses.js`); any other name gets `GenericAnalysisView` (`genericCaseAnalysisFields`). A view receives `analysis`, `caseId`, `onAnalysisUpdated(analysis)`, `caseAnalysesApi` and `logger`.

| Component | View | Stores |
| --- | --- | --- |
| `case-evaluation` | `CaseEvaluationView` (#844, `views/caseEvaluation.js`) | nothing |
| `case-evidence-inventory` | `EvidenceInventoryView` (#652, `views/evidenceInventory.js`) | PUT with the facts and exclusions, as reviewed |
| `case-topic-listing` | `TopicListingView` (#845, `views/topicListing.js`, `model/orderedList.js`) | PUT with the topics in order, new ones without id |
| `mock-case-analysis` | `MockCaseAnalysisView` | nothing |

The editable views share their draft rules (`views/analysisDrafts.js`): blank required texts block the save, the texts are trimmed, and the draft is kept while the analysis reloads until it is saved or cancelled. A refused PUT shows the helper's message and, for a 400, the server's `details`; the helpers read a refusal in the shape `{ status, data }`, and `caseAnalysisRefusals.js` hands them the ApiError in that shape.

### The dialogs

`AddCaseAnalysisDialog` reads the usable case-scoped services again when it opens (GET `/external-services?scope=case` in the page's language, `designs/api/externalServicesApi.js`), offers those the case has not chosen, asks for one at least, and sends POST `/cases/:id/analyses`; the list it answers replaces the tabs' and the first new analysis opens. `RemoveCaseAnalysisDialog` asks first, warns when a generation is running, and sends DELETE. Both stay open while their request runs and when it fails, on the shared `dashboard/corrections/ModalDialog.jsx`.

`CaseAnalysisServiceChoices.jsx`, the dialog's list of services, is a separate component, which the case form's analysis section (`AnalysisSection`) also draws under its own switch, so both offer the services alike.

### Services, open tab and styles

- The tabs read the case-scoped services once per language for the creator, to know whether "Add analysis" has anything to offer.
- The open tab can be kept by the view (`activeTab`), and a key not listed yet shows the case text until the list has it, so a link can open an analysis tab.
- The styles are Bootstrap 5's (`case-analyses.scss`).

## Editor (`editor/`)

The case form's sections (#1607), laid out as `docs/design/case-editor/` and the epic's decisions of 2026-12-31 settle: one page of sections in the order title, language and tags; PDF; videos; documents; authors; visibility, rights and license; and on creation the AI analyses. The create and edit pages (#1608) mount them, at the routes `cases/new` and `cases/:id/edit` of `src/router/index.jsx`.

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
| `CaseEditorBar` | the sticky bar: "← Casos", the title, the form's state ("n problemas", "Guardando…", "Sin guardar", "Sin cambios"), the "Secciones" menu below 1200 px, "Ver caso", "Cancelar" and the save, in `EditorBarLayout` |
| `CaseForm` | the lock notice, the problem summary, the sections, the edit page's line about analyses, "Cancelar" and the save at the end, and the "En esta página" index from 1200 px |
| `CASE_EDITOR_SERVICES` | the API modules (`caseEditorServices.js`), a `services` prop so tests pass fakes |

The design create page (`designs/create/NewDesignPage.jsx`, #1644) reuses some of these pieces with its own texts: `EditorBarLayout` (the bar's frame: the back link, the title, the state and the actions), `CaseFormState` (over an object with `mode`, `shownProblems`, `dirty` and `focusSummary`), `CaseFormActions` (`saveKey`, `disabled`), `ProblemSummary` (`headingKeys`), `CaseLeaveGuard` (`bodyKey`) and the sections' `EditorSection`, `FieldMessages` and `invalidProps`. Each prop defaults to the case editor's text.

Nothing saves by itself. The page saves what `requestSave()` returns: `casesApi.create(caseFormData(value))` or `casesApi.update(id, caseFormData(value))`, or on a locked case `casesApi.updateSharing(id, caseSharingFields(value))`. After an edit it calls `markSaved()`. A refusal goes through `caseSaveFailure(error)`: its `messageKey` is the page's notice, and `showSaveFailure` puts its marks on the PDF and on the refused videos and documents. The publication notice, the leave guard, the notices and the navigation belong to the page.

### The form's value (`caseForm.js`)

Plain functions. The value holds the form model's fields (`caseData` above), plus `currentPdfPath`, `uploadErrorKey`, `videoFieldErrors`, `documentFieldErrors` and `isFirstAuthorCurrentUser`:

- `emptyCaseForm({ languageCode })` and `caseFormFromCase(caseItem, { profile })`; `isCaseLocked(caseItem)` (`hasLaunchedDesignActivity`);
- `caseFormData(value)`: the form model `createCaseFormData` and `updateCaseFormData` read, with `initialVideoIds`, `initialDocumentKeys`, `analysisEnabled` and `analysisSelection`; `caseSharingFields(value)`: what `PATCH /cases/:id/sharing` takes;
- `caseFormProblems(value, { mode, locked })`: each problem with its section and the element it leads to (`CASE_FORM_FIELD_IDS`, `authorFieldId`). An email without "@" or without a domain is invalid. A locked case is checked for its sharing fields only;
- `caseFormSections(problems, context)`: the index entries, each with its marks;
- `hasCaseFormChanges`, `savedCaseForm`, `withPdfFile` (a file that is not a PDF of at most 5 MB is refused at once), `casePdfState` (the stored PDF's render state and first pages), `caseSaveFailure` and `withSaveFailure`.

### Sections (`editor/sections/`)

Each takes the value and `onChange` (a patch or an updater), and reads the problems shown.

- `ContentSection` uses `TagSelector` with the case scope, and `SharingSection` uses `CaseRightsFields`, both from the designs area.
- `VideosSection` and `DocumentsSection` share `MaterialListEditor`: the list, ↑ ↓ with the focus kept, dragging by the handle, the URL field and its preview.
- `PdfSection` takes `caseItem` and the latest `documentProcessing` on edit, which the page refreshes while the pages are being rendered.
- `AnalysisSection` shows nothing without services.
- A locked case shows content, material and authors as text.

What the e2e helper (`e2e/teacher/support/case-form.js`) relies on:

- each material section shows its list and the field to add, with no "includes videos" or "includes documents" checkbox;
- labels: the email field is `case_editor_author_email` ("Correo"), the edit page's save `case_editor_save_changes` ("Guardar cambios"), the content section `case_editor_section_content`, and the author rows are groups named `case_editor_author_number`;
- a field's messages sit in its `.case-editor-field`, and chosen tags are TagSelector's `.design-tag-chip`;
- the stored PDF opens through "Abrir PDF" (`case_view_open_pdf`), and the lock notice reads `case_editor_locked_title`.

## Tests

Vitest. Each plain helper has its suite in the `__tests__/` folder beside it. The API clients run with a fake client (`api/__tests__/`), and the model uses plain fixtures for the model (`model/__tests__/modelFixtures.js`) and the links (`__tests__/caseLinks.test.js`, with each flag off and on, and the other areas' case links). The editor's tests (`editor/__tests__/`) render each section with its value in state (`editorTestSupport.jsx`), the bar with the form on one `useCaseForm`, on the fixtures of `editorFixtures.js`, and the create and edit pages in a memory data router over a fake client whose store the saves change (`pageTestSupport.jsx`). The library's page (`library/__tests__/CasesLibraryPage.test.jsx`) runs over a fake client whose store the actions change.

The case view (`view/__tests__/CaseViewPage.test.jsx`) runs over a fake client whose store the actions change, with the analysis tabs' fakes. The analysis tabs (`analyses/__tests__/`) run on a fake case analyses API that keeps the case's analyses as the requests change them, as `e2e/teacher/support/case-analyses.js` does on the stack (`analysesTestSupport.jsx`), with fake timers for the polling: the poller's rules, each panel state, a generation that finishes while polling, a list answer that arrives after a local change, adding and removing an analysis, an unknown component name, and the edits stored with PUT, in both languages.
