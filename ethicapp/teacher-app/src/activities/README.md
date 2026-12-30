# Activities area

The React activities area of epic #1503. This folder holds the API client and the activity model (#1578, sub-issue 02) that the Activities page (#1579, 03), the reports page (#1580, 04), the launch wizard (#1581, 05) and the home (#1584, 08) share, and the pages ported so far. Each of those sub-issues adds its page under `list/`, `reports/`, `launch/` or `src/home/`, redirects its AngularJS route and removes the AngularJS page.

- `list/`: the Activities page at `/teacher/activities` (#1579). `/home#!/activities` redirects there with its query.
- `reports/`: the reports page at `/teacher/activities/:id/reports` (#1580). `/home#!/activities/:session_id/reports` redirects there.

The model is built on the AngularJS pages' plain helpers, imported through `@ethicapp/teacher-helpers` (`ethicapp/frontend/assets/js/helpers/`), so both apps show the same rows while some pages are still AngularJS. Sub-issue 09 (#1585) moves the helpers only the React app then uses into this folder, with their suites.

## API (`api/activitiesApi.js`)

`createActivitiesApi(api)` over an API client (`src/api/apiClient.js`), and `activitiesApi` over `teacherApi` for the pages. It sends what the AngularJS `ActivityCatalogService` and `ActivityReportsService` (removed in #1580) send, with the same bodies. Tests build their own client with a fake fetch (`src/designs/api/__tests__/apiTestSupport.js`).

| Method | Requests | Resolves | Used by |
| --- | --- | --- | --- |
| `list()` | GET `/activities` | the activities as listed (`sessionId`, `name`, `description`, `time`, `code`, `archived`, `status`, `designId`, `designTitle`, `currentPhase`, `phaseCount`, `participantCount`, `aiServicesEnabled`, `timeMode`, `finishedAt`, `caseId`, `caseTitle`) | 03, 05 (earlier descriptions), 08 |
| `launch(design, description, { aiServices, timeMode })` | POST `/sessions`, then POST `/activities` | `{ sessionId, activity }` | 05 |
| `archive(id, archived)` | PATCH `/activities/:id/archive` with `{ archived }` | `{ id, archived }`, the stored flag | 03, 08 |
| `reports(id)` | GET `/activity/:id/reports` | the item types with a responses report, once each, in order | 04 |

A refused request rejects with the client's `ApiError` (`status`, `code`, `kind`); an answer of another shape rejects with an `Error`; an id that is not a positive integer throws a `TypeError` before any request. An expired session starts the page's expiry flow through the client, as on every other page.

The launch:

- `design` is a design as GET `/designs/:id` answers it. POST `/sessions` sends `{ name, type, description, additionalConfig: {} }`, the name and type from `launchSessionFields` (`listed-design.js`: the design's title, `R` for a design with a rankable list, else `T`). `description` goes as given: the wizard trims it first, as today (`normalizeActivityDescription` of `@ethicapp/common/activity-description.js`).
- POST `/activities` sends `{ sessionId, designId }`, plus `aiServices: false` only when the AI services are turned off and `timeMode` only when given (`activityLaunchBody`).
- A failure rejects with a `LaunchActivityError`: `stage` (`LAUNCH_STAGES.SESSION` or `ACTIVITY`), `status` (null without an answer or for an answer of another shape), `code` (the server's, or null), `sessionId` (the session left behind when the activity request failed, null otherwise) and `cause` (the `ApiError` or `Error`).
- The launch stays two requests; a session whose activity request fails stays behind, as today. An unexpected answer to POST `/sessions` (no `id`) now fails the session stage, where the AngularJS catalog sent POST `/activities` with no session.
- POST `/activities` also answers `servicesNotRunning`. The dashboard reads that notice from GET `/activities/:id/launch-notice` (#1524), so the wizard only needs the session id.

Differences from the AngularJS services that later pages must handle: `list()` rejects when GET `/activities` fails, where the catalog answered an empty list (and the page then showed the empty page); `reports(id)` rejects an answer without `itemTypes`, where the service answered no item types.

`src/designs/api/activitiesApi.js` (#1552) also reads GET `/activities`, for the designs library. Sub-issue 09 can make it re-export `list` from here.

## Model (`model/`)

Plain functions, no React; `model/index.js` exports them all.

### Links (`activityLinks.js`)

Every link the activities pages draw goes through a target function, as `src/designs/designLinks.js` does. A target is `{ kind: 'react', to }` or `{ kind: 'angular', href }`; `DesignLink` draws one and `followTarget` goes to one (`src/designs/`).

| Function | Leads to |
| --- | --- |
| `activitiesPageTarget({ tab, status, query })` | `/activities[?…]` (React since #1579); `/home#!/activities[?…]` with the `activities` flag off |
| `activityReportsTarget(id)` | `/activities/:id/reports` (React since #1580, `reports` on) |
| `activityLaunchTarget(designId?)` | `/home#!/activities/new[/:id]`, or `/activities/new[/:id]` once `launchWizard` is on |
| `activityDashboardTarget(id)` | `/activities/:id`, React since #1535 |
| `designViewerTarget(id)`, `casePageTarget(id)` | `/designs/:id` (React); `/home#!/cases/:id` (AngularJS until epic #1504) |

The flags, each turned on by the sub-issue that ports the page, in the same PR as its switch:

| Flag | Where | Turned on by |
| --- | --- | --- |
| `activities` | `REACT_ACTIVITY_PAGES` in `activityLinks.js` | 03 (#1579), on |
| `reports` | `REACT_ACTIVITY_PAGES` in `activityLinks.js` | 04 (#1580), on; the dashboard bar's "Activity reports" also goes through `activityReportsTarget` |
| `launchWizard` | `REACT_DESIGN_PAGES` in `src/designs/designLinks.js`, one flag for the designs area's links and these | 05 (#1581) |

`ACTIVITY_LINK_PAGES` gathers the three; every target takes a `pages` argument, so tests pass the flags they want.

### Rows by tab (`activityTables.js`)

| Function | |
| --- | --- |
| `activityTables(activities, { uiLanguage, now, timeZone })` | the three tabs' rows (`ongoing`, `finished`, `archived`), newest first, by `buildActivityTables` with the dates of `createActivityDateFormatter`; rows without a session id are left out. Build them again when the locale changes. |
| `activitiesTabView(tables, tab, { status, query, visibleCount })` | one tab with the URL's filters: `columns`, `total`, `rows`, `visibleRows`, `hasMore`, `chips` ("En curso" only), `footer` (`showingKey`, `hintKey`, `params: { shown, total }`), `hasNoMatches` and `noMatches` (`messageKey`, `clearKey`) |
| `activityTabCounts(tables)`, `hasNoActivities(tables)` | the tab counts; whether the empty page replaces "En curso" |

A row is `buildActivityRow`'s (`helpers/activities-table.js`): `id` (the session), `titleText`, `meta`, `status`, `participants`, `launched`, `finished`, `primary` (the visible action) and `menu` (the "⋯" entries, each with `disabled` and its `reason`). Labels are translation keys with parameters, or plain `text`. "Mostrar más" adds `ACTIVITIES_PAGE_SIZE` to `visibleCount`. Users: 03, and 08 through `homeActivitySections`.

### The URL (`activitiesQuery.js`)

`activitiesQueryFromSearch(searchParams)` reads `{ tab, status, query }` from `?tab=`, `?status=` and `?q=`, with the AngularJS page's defaults and limits; `activitiesSearchParams(state)` writes them back, defaults left out. The page's changes, each `{ params, replace }` for `setSearchParams((current) => applySearchChange(current, change), { replace })`:

- `selectTabChange(tab)`: a new history entry, without the filters;
- `selectStatusChange(filter)`: a new history entry;
- `searchChange(text)`: replaces the entry while typing;
- `clearFiltersChange()`: "Quitar filtros" and "Quitar búsqueda".

The AngularJS page removed its parameters when the teacher left it, which also stripped a hash bookmark's query (#1576); a React route keeps its own query, so nothing here removes them. User: 03.

### Row actions and notices (`rowActions.js`, `activityNotices.js`)

`rowActionPlan(row, action)` says what an entry does, as `ActivityRowActionsService` does it; the page carries it out:

- `{ kind: 'navigate', target }`: "Abrir dashboard", "Reportes", "Ver diseño", "Ver caso", "Lanzar de nuevo";
- `{ kind: 'copy-code', code }`: then `codeCopiedNotice()` or `copyFailureNotice()`;
- `{ kind: 'set-archived', sessionId, title, archived }`: `activitiesApi.archive`, then `archiveChangeNotice({ sessionId, title, archived, currentTab })`, or on failure `archiveChangeFailure(error, archived)`, which gives `{ notice, reload }`: reload the list after a 409, as the AngularJS service does.

A disabled, unknown or missing entry has no plan (null). `rowActionTarget(row, action)` is the target of a navigating entry, for a page that draws it as a link. The page keeps a second action on a busy row from running, and shows one notice at a time for `NOTICE_TIMEOUT_MS`. `noticeActionPlan(action)` says what a notice's link does: "Deshacer" is a `set-archived` restore, "Ver Archivadas" and "Ver en Terminadas" are `{ kind: 'show-tab', tab }`. Off the Activities page (the home), `currentTab` is null, and a `show-tab` opens `activitiesPageTarget({ tab })`. Users: 03 and 08.

`activity-action-feedback.js` reads a refusal as `$http` rejects it (`data.code`); `archiveChangeFailure` hands it the `ApiError`'s `code` in that shape, so the "not finished" notice shows. Pass refusals through it, not to the helper directly.

### Home (`homeActivities.js`)

`homeActivitySections(tables)` (the helper's: the first `HOME_ONGOING_ROWS` and `HOME_FINISHED_ROWS` rows, totals, the "Sin iniciar" count and the "Ver las n …" keys) and `homeActivityTargets()`, the home's links to "En curso", its "Sin iniciar" filter and "Terminadas" as targets that follow the `activities` flag. User: 08.

### Launch (`launch.js`)

`previousDescriptions(activities)`, the earlier descriptions offered under the description field, from `list()`; and `launchErrorKey(error)`, the wizard's message for a `LaunchActivityError` (or a refusal of the reads before it), ported from `components/launch-activity-step.component.js`, which 05 removes. User: 05.

### Reports (`activityReports.js`)

`reportDownloads(id, itemTypes, { includeSuperseded })`: one responses download per item type of `reports(id)`, with its label key, and the chat transcript, as server URLs the page opens with `window.open(href, '_blank', 'noopener')`. The URLs come from `activity-report-downloads.js`, so the files are the AngularJS page's. User: 04.

## Activities page (`list/`)

`ActivitiesPage.jsx` is the route `activities` of `src/router/index.jsx` (#1579), the port of the AngularJS page (`ActivitiesPageController`, `activity.index.html` and its fragments, epic #1046), which follows `docs/design/activities-index/`. It takes its API modules as a `services` prop (`activitiesPageServices.js`: `activitiesApi`, and `designsApi` for the empty page), so tests pass modules over a fake client.

| File | |
| --- | --- |
| `useActivitiesQuery.js` | the tab, status filter and search in the URL, by `activitiesQuery.js`; a tab and a chip add a history entry, typing replaces it; nothing is removed on leaving |
| `useActivitiesList.js` | GET /activities, and for a teacher with none, `designStepNeeded` (`helpers/activities-empty-page.js`) over GET /designs; a failed load is its own state with `retry`, not the empty page; `reload` after a 409; `setArchived` with the stored flag |
| `useActivityRowActions.js` | carries out `rowActionPlan` and `noticeActionPlan`: navigation through `followTarget`, the clipboard, archive and restore through `archiveChangeNotice` and `archiveChangeFailure`; one notice at a time (the designs library's `useTimedNotice`), and the busy rows |
| `ActivitiesTabSection.jsx` | one tab from `activitiesTabView`: the filter bar (`ActivitiesFilters.jsx`, search debounced 250 ms and the chips of "En curso"), the no-matches line, the table (`ActivitiesTable.jsx`, `ActivityRow.jsx`, `ActivityRowMenu.jsx`), the footer with "Mostrar más" (the designs library's `useVisibleCount`) and the empty tab's line |
| `ActivityNotice.jsx` | the notice region, a live region that stays in the page |
| `ActivitiesEmptyPage.jsx` | the empty page in place of "En curso", with "Prepara un diseño" only while the teacher has no design ready to launch; the home (08) can show it too |
| `activities-page.scss` | the AngularJS page's rules (`.activities-*`, `.cases-*` of `main.css`) in the designs library's look; compact rows below 1200 px |

Its links go through the targets above: the dashboard, the reports page and the design viewer through the router, the launch wizard and the cases by a full navigation until their flags turn on. The browser tests are `e2e/teacher/tests/activities.spec.js` (#1577), through `e2e/teacher/support/activities.js`.

## Reports page (`reports/`)

The route `activities/:id/reports` (#1580, sub-issue 04), the React port of the AngularJS `#!/activities/:session_id/reports` (#1375), which redirects to it and was removed. Same content and names as the AngularJS page, which `e2e/teacher/tests/reports.spec.js` checks:

- `ActivityReportsPage.jsx`: the route reads `:id` with `reportsSessionId` (a positive integer, or null) and draws `ActivityReports({ sessionId, api })`, keyed by the id. The heading "Reportes de actividad", the notice and its consent; once accepted, the downloads of `reportDownloads` (one responses report per item type, then the chat transcript) and "include superseded", which adds what phase restarts replaced to both. Each download opens the server's URL in a new tab without an opener (`reportWindow.js`), as the AngularJS page did, so the files are the same.
- `useActivityReports.js`: `activitiesApi.reports(id)` gives the item types; its states are `invalid` (no request), `loading`, `ready` and `failed`, a refusal or an answer without `itemTypes`, which shows the load error. As on the AngularJS page, a failed read keeps "include superseded" and the transcript. Apart, `activitiesApi.list()` gives the activity's title, shown under the heading and in the browser tab (`useActivityDocumentTitle` of the dashboard); a failed list, or one without the activity, only leaves the title out. The AngularJS page showed no title.
- "Back" returns to the page before; without one, it opens the activity's dashboard, or the Activities page for an invalid id.
- The dashboard bar's "Activity reports" (`src/dashboard/bar/ActivityControls.jsx`) follows `activityReportsTarget` through the router; the AngularJS row actions open `/teacher/activities/:id/reports` with a full navigation (`activityReportsUrl` in `react-route-redirects.js`).
