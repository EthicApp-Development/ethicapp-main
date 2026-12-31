# Home

The teacher's home in React (#1584, sub-issue 08 of epic #1503), at `/teacher/`, the index route of `src/router/index.jsx`. Sign-in lands here: the role `P` destination is `/teacher/` in auth-backend, the student app, ethicapp's impersonation start and the management console's fallback. `/home#!/` and a bare `/home` redirect here (`REACT_ROUTE_REDIRECTS`), and the AngularJS home was removed. `GET /home` still serves the AngularJS app for the cases pages, until epic #1504 ports them.

It is the port of the AngularJS home (`home.html`, `HomeActivitiesController`, `helpers/home-activities.js`, now `src/activities/model/homeActivitySections.js`, epic #1093), which follows `docs/design/teacher-home/`, with the same texts, rows and links.

| File | |
| --- | --- |
| `TeacherHomePage.jsx` | The route component: the title "Taller del Docente" and its intro, the launcher and the activities. It takes the Activities page's API modules as a `services` prop (`activitiesPageServices.js`), so tests pass modules over a fake client. |
| `HomeCards.jsx`, `homeCards.js` | The launcher's six cards, in the AngularJS order, each a link with its photo (`/assets/images/cards/`, served by ethicapp) and its caption. The targets come from the pages' target functions (`designLinks.js`, `activities/model/activityLinks.js`, `cases/caseLinks.js`), so a card follows its page when it is ported: the designs and activities cards lead to React through the router; "Create case" (`newCaseTarget`) and "Search cases" (`casesLibraryTarget`) lead to `/home#!/cases...` by a full navigation until sub-issues 08 and 04 of epic #1504 turn their flags on. |
| `HomeActivities.jsx` | "Actividades en curso" and "Terminadas recientemente". |
| `teacher-home.scss` | The AngularJS rules (`.home-card*`, `.home-activities*` of `main.css`) in the designs library's look, with the Activities page's colours for its tables. |

## The activities

Built from the Activities page's code (`src/activities/`, see its README), not copied:

- the list: `useActivitiesList` (GET `/activities`; for a teacher with none, GET `/designs` through `designStepNeeded` before the page shows);
- the rows: `activityTables`, then `homeActivitySections` (the first `HOME_ONGOING_ROWS` and `HOME_FINISHED_ROWS`, the totals, the "Sin iniciar" count and the singular or plural keys) and `homeActivityTargets` (the counts' and "Ver las n … →" links to the Activities page, through the router);
- the table, the notices and the empty page: `ActivitiesTable` (with the section's name as its caption), `ActivityNotice`, `ActivitiesEmptyPage`, `ActivitiesLoadFailed`;
- the row actions: `useActivityRowActions`. As on the AngularJS home, the rows count as Terminadas (`currentTab`): archiving offers "Deshacer" and "Ver Archivadas", which opens that tab of the Activities page; the restored activity is back in the finished section, so its notice has no "Ver en Terminadas". After an archive the next finished activity moves up.

What a teacher sees:

- no activities in any tab: the Activities page's empty page, with "Prepara un diseño" only while no design is ready to launch;
- activities, but none in progress (finished or archived only): one line, "No tienes actividades en curso.", with "Lanzar actividad";
- the finished section only when there are finished activities that are not archived;
- a failed GET `/activities`: its own message with "Reintentar". The AngularJS catalog answered an empty list, and the home then showed the empty page.

## Tests

`__tests__/TeacherHomePage.test.jsx` (the page over a fake API client). The browser tests are `e2e/teacher/tests/home.spec.js`, through `e2e/teacher/support/home.js`; `smoke.spec.js` signs in through the sign-in page and expects `/teacher/`, and `sign-in-destination.spec.js` checks the other ways in: a teacher who opens the student app, and an impersonation's start and stop.
