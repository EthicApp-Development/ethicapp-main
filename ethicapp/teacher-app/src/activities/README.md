# Activities area

The React activities area of epic #1503. This folder holds the API client and the activity model (#1578, sub-issue 02) that the Activities page (#1579, 03), the reports page (#1580, 04), the launch wizard (#1581, 05) and the home (#1584, 08) share, and the pages ported so far. Each of those sub-issues adds its page under `list/`, `reports/`, `launch/` or `src/home/`, redirects its AngularJS route and removes the AngularJS page.

- `list/`: the Activities page at `/teacher/activities` (#1579). `/home#!/activities` redirects there with its query.
- `reports/`: the reports page at `/teacher/activities/:id/reports` (#1580). `/home#!/activities/:session_id/reports` redirects there.
- `launch/`: the launch wizard at `/teacher/activities/new[/:designId]` (#1581). `/home#!/activities/new[/:designId]` redirects there with its query (see [Launch wizard](#launch-wizard-launch)).
- The home (#1584) is in `src/home/` (its README), with the list's table, notices, empty page and row actions.

The model was built on the AngularJS pages' plain helpers, so both apps showed the same rows while some pages were still AngularJS. Sub-issue 09 (#1585) moved those only the React app uses into this folder, with their suites: `model/activitiesTable.js`, `activitiesFilters.js`, `activityListStatus.js`, `activityDates.js`, `activityOrder.js`, `activityTitle.js`, `activityActionFeedback.js`, `activityReportDownloads.js`, `homeActivitySections.js` and `launchPreviousDescriptions.js`, `list/activitiesEmptyPage.js`, and `launch/launchAiServices.js` and `launchTimeMode.js`; the activity bar's status, which `activityListStatus.js` reads, is `src/dashboard/bar/activityBar.js`. The launch list's helpers (`launch-design-list.js` and those it builds on), which the cases pages share, still come through `@ethicapp/teacher-helpers` (`ethicapp/frontend/assets/js/helpers/`).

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
| `activityLaunchTarget(designId?)` | `/activities/new[/:id]`, React since #1581 |
| `activityDashboardTarget(id)` | `/activities/:id`, React since #1535 |
| `designViewerTarget(id)`, `casePageTarget(id)` | `/designs/:id` (React); the case's page, `src/cases/caseLinks.js`'s target (`/home#!/cases/:id` until sub-issue 06 of epic #1504 turns its `view` flag on) |

The flags, each turned on by the sub-issue that ports the page, in the same PR as its switch:

| Flag | Where | Turned on by |
| --- | --- | --- |
| `activities` | `REACT_ACTIVITY_PAGES` in `activityLinks.js` | 03 (#1579), on |
| `reports` | `REACT_ACTIVITY_PAGES` in `activityLinks.js` | 04 (#1580), on; the dashboard bar's "Activity reports" also goes through `activityReportsTarget` |

`ACTIVITY_LINK_PAGES` gathers them; the targets of those pages take a `pages` argument, so tests pass the flags they want. The launch wizard's flag (`launchWizard` of `REACT_DESIGN_PAGES`) went with its switch (#1581): `activityLaunchTarget` always leads to the React wizard.

### Rows by tab (`activityTables.js`)

| Function | |
| --- | --- |
| `activityTables(activities, { uiLanguage, now, timeZone })` | the three tabs' rows (`ongoing`, `finished`, `archived`), newest first, by `buildActivityTables` with the dates of `createActivityDateFormatter`; rows without a session id are left out. Build them again when the locale changes. |
| `activitiesTabView(tables, tab, { status, query, visibleCount })` | one tab with the URL's filters: `columns`, `total`, `rows`, `visibleRows`, `hasMore`, `chips` ("En curso" only), `footer` (`showingKey`, `hintKey`, `params: { shown, total }`), `hasNoMatches` and `noMatches` (`messageKey`, `clearKey`) |
| `activityTabCounts(tables)`, `hasNoActivities(tables)` | the tab counts; whether the empty page replaces "En curso" |

A row is `buildActivityRow`'s (`activitiesTable.js`): `id` (the session), `titleText`, `meta`, `status`, `participants`, `launched`, `finished`, `primary` (the visible action) and `menu` (the "⋯" entries, each with `disabled` and its `reason`). Labels are translation keys with parameters, or plain `text`. "Mostrar más" adds `ACTIVITIES_PAGE_SIZE` to `visibleCount`. Users: 03, and 08 through `homeActivitySections`.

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

A disabled, unknown or missing entry has no plan (null). `rowActionTarget(row, action)` is the target of a navigating entry, for a page that draws it as a link. The page keeps a second action on a busy row from running, and shows one notice at a time for `NOTICE_TIMEOUT_MS`. `noticeActionPlan(action)` says what a notice's link does: "Deshacer" is a `set-archived` restore, "Ver Archivadas" and "Ver en Terminadas" are `{ kind: 'show-tab', tab }`. The home (08) passes `currentTab: 'finished'`, as the AngularJS home did, and its `show-tab` opens `activitiesPageTarget({ tab })`. Users: 03 and 08.

`activityActionFeedback.js` reads a refusal as `$http` rejects it (`data.code`); `archiveChangeFailure` hands it the `ApiError`'s `code` in that shape, so the "not finished" notice shows. Pass refusals through it, not to the helper directly.

### Home (`homeActivities.js`)

Used by `src/home/HomeActivities.jsx` (#1584).

`homeActivitySections(tables)` (the helper's: the first `HOME_ONGOING_ROWS` and `HOME_FINISHED_ROWS` rows, totals, the "Sin iniciar" count and the "Ver las n …" keys) and `homeActivityTargets()`, the home's links to "En curso", its "Sin iniciar" filter and "Terminadas" as targets that follow the `activities` flag. User: 08.

### Launch (`launch.js`)

`previousDescriptions(activities)`, the earlier descriptions offered under the description field, from `list()`; and `launchErrorKey(error)`, the wizard's message for a `LaunchActivityError` (or a refusal of the reads before it), ported from the AngularJS `components/launch-activity-step.component.js`, removed with the AngularJS wizard (#1581). User: 05.

### Reports (`activityReports.js`)

`reportDownloads(id, itemTypes, { includeSuperseded })`: one responses download per item type of `reports(id)`, with its label key, and the chat transcript, as server URLs the page opens with `window.open(href, '_blank', 'noopener')`. The URLs come from `activityReportDownloads.js`, so the files are the AngularJS page's. User: 04.

## Activities page (`list/`)

`ActivitiesPage.jsx` is the route `activities` of `src/router/index.jsx` (#1579), the port of the AngularJS page (`ActivitiesPageController`, `activity.index.html` and its fragments, epic #1046), which follows `docs/design/activities-index/`. It takes its API modules as a `services` prop (`activitiesPageServices.js`: `activitiesApi`, and `designsApi` for the empty page), so tests pass modules over a fake client.

| File | |
| --- | --- |
| `useActivitiesQuery.js` | the tab, status filter and search in the URL, by `activitiesQuery.js`; a tab and a chip add a history entry, typing replaces it; nothing is removed on leaving |
| `useActivitiesList.js` | GET /activities (also the home's), and for a teacher with none, `designStepNeeded` (`activitiesEmptyPage.js`) over GET /designs; a failed load is its own state with `retry`, not the empty page; `reload` after a 409; `setArchived` with the stored flag |
| `useActivityRowActions.js` | carries out `rowActionPlan` and `noticeActionPlan`: navigation through `followTarget`, the clipboard, archive and restore through `archiveChangeNotice` and `archiveChangeFailure`; one notice at a time (the designs library's `useTimedNotice`), and the busy rows |
| `ActivitiesTabSection.jsx` | one tab from `activitiesTabView`: the filter bar (`ActivitiesFilters.jsx`, search debounced 250 ms and the chips of "En curso"), the no-matches line, the table (`ActivitiesTable.jsx`, `ActivityRow.jsx`, `ActivityRowMenu.jsx`), the footer with "Mostrar más" (the designs library's `useVisibleCount`) and the empty tab's line |
| `ActivityNotice.jsx` | the notice region, a live region that stays in the page |
| `ActivitiesEmptyPage.jsx` | the empty page in place of "En curso", with "Prepara un diseño" only while the teacher has no design ready to launch; the home (#1584) shows it too |
| `ActivitiesLoadFailed.jsx` | the failed load with "Reintentar", also on the home |
| `activities-page.scss` | the AngularJS page's rules (`.activities-*`, `.cases-*` of `main.css`) in the designs library's look; compact rows below 1200 px |

Its links go through the targets above: the dashboard, the reports page, the launch wizard and the design viewer through the router, the cases by a full navigation. The browser tests are `e2e/teacher/tests/activities.spec.js` (#1577), through `e2e/teacher/support/activities.js`.

## Reports page (`reports/`)

The route `activities/:id/reports` (#1580, sub-issue 04), the React port of the AngularJS `#!/activities/:session_id/reports` (#1375), which redirects to it and was removed. Same content and names as the AngularJS page, which `e2e/teacher/tests/reports.spec.js` checks:

- `ActivityReportsPage.jsx`: the route reads `:id` with `reportsSessionId` (a positive integer, or null) and draws `ActivityReports({ sessionId, api })`, keyed by the id. The heading "Reportes de actividad", the notice and its consent; once accepted, the downloads of `reportDownloads` (one responses report per item type, then the chat transcript) and "include superseded", which adds what phase restarts replaced to both. Each download opens the server's URL in a new tab without an opener (`reportWindow.js`), as the AngularJS page did, so the files are the same.
- `useActivityReports.js`: `activitiesApi.reports(id)` gives the item types; its states are `invalid` (no request), `loading`, `ready` and `failed`, a refusal or an answer without `itemTypes`, which shows the load error. As on the AngularJS page, a failed read keeps "include superseded" and the transcript. Apart, `activitiesApi.list()` gives the activity's title, shown under the heading and in the browser tab (`useActivityDocumentTitle` of the dashboard); a failed list, or one without the activity, only leaves the title out. The AngularJS page showed no title.
- "Back" returns to the page before; without one, it opens the activity's dashboard, or the Activities page for an invalid id.
- The dashboard bar's "Activity reports" (`src/dashboard/bar/ActivityControls.jsx`) follows `activityReportsTarget` through the router; the rows of the Activities page and the home follow it too.

## Launch wizard (`launch/`)

The launch wizard (#1581, sub-issue 05) at `/teacher/activities/new` and `/teacher/activities/new/:designId`: the React port of the AngularJS wizard of epic #965 (`launch-activity-wizard.controller.js`, `activity.new.html`, the `launch-design-preview` and `launch-activity-step` components, removed in #1581; proposal `docs/design/launch-activity-wizard/`). `/home#!/activities/new[/:designId]` redirects there, query included, and every link to the wizard (the shell, the designs area, the AngularJS sidebar, home, Activities and its row's "Launch again") opens it.

| File | |
| --- | --- |
| `LaunchWizardPage.jsx` | The route component and `LaunchWizard`, which owns the wizard's state (the search, the chosen design, the description), so going back to step 1 and returning keeps them. `apis` (`{ designsApi, activitiesApi, externalServicesApi }`) default to the pages' clients. |
| `launchSteps.js` | The step in the URL, as the AngularJS wizard kept it: `?step=2` for step 2, `?step=1` for step 1 on the design's route, whose default is step 2. Step 2 without a launchable design replaces the URL with step 1. "Change design" goes back in the history when step 2 was reached from step 1 in the page, else adds step 1 (design's route) or replaces the URL (plain route). |
| `useLaunchData.js` | GET `/designs` (`designsApi.list()`) and GET `/activities` (`activitiesApi.list()`), then the route's design preselected when it can be launched, with enough rows shown for its row. A failed activities read leaves the launch dates and earlier descriptions out, as the AngularJS catalog's empty list did; a failed designs read shows an error with a retry, where the AngularJS wizard showed "no designs". |
| `launchDesigns.js` | Step 1's list (`launchList`), the preview (`designPreview`) and the preselection, over the AngularJS helpers `launch-design-list.js`, `listed-design.js`, `phase-duration.js` and `service-configuration-summary.js` through `@ethicapp/teacher-helpers`. |
| `useServiceListing.js` | GET `/external-services` in the UI language (`externalServicesApi.catalog({ locale })`), once per language, only once a design with AI services is previewed or step 2 opens. |
| `ChooseDesignStep.jsx`, `DesignPreview.jsx`, `AiBadge.jsx` | Step 1: the search, the count, the rows (a double click moves on), "Show more", the errors line with "Review in Designs", the preview (a panel from 1200 px, inside the chosen row below) with "View design" in a new tab, and the action bar with "Cancel" and "Next". |
| `LaunchActivityStep.jsx`, `useLaunchStep.js`, `AiServicesCard.jsx`, `TimeModeCard.jsx` | Step 2: the chosen design, the description with the earlier descriptions as chips, the AI services card (GET `/designs/:id/ai-services` through `designsApi.aiServices`, GET `/external-services/registered-ids`, `launchAiServices.js`), the time mode (`launchTimeMode.js`), the activity card preview, and the launch: GET `/designs/:id/valid` (`designsApi.isValid`), then `activitiesApi.launch()`, then the React dashboard through the router. A failure stays on step 2 with `launchErrorKey`'s message. |
| `launch-wizard.scss` | The AngularJS wizard's rules, with the same class names. The action bar sticks to the bottom of the page's column instead of being fixed to the viewport, so it follows the shell's sidebar; Bootstrap 5's switch and radios replace the hand-drawn ones. |

Differences from the AngularJS wizard, on purpose:

- The launch reads the chosen design from the wizard's GET `/designs`, as the AngularJS catalog's cache did, and no longer marks it in use in a shared catalog: no React page keeps one.
- An unexpected answer to POST `/sessions` fails the session stage (`activitiesApi.launch`), where AngularJS sent POST `/activities` without a session.
- "Cancel" without a previous page leads to the home through the shell's navigation map: the React home through the router since #1584.

Tests: `__tests__/LaunchWizard.test.jsx` (the page with fake APIs), `__tests__/launchModel.test.js` (the plain functions), and `src/router/__tests__/teacherRoutes.test.js` (the routes rank above the dashboard's `activities/:id`). The browser tests are `e2e/teacher/tests/launch.spec.js` and the first test of `dashboard.spec.js`.
