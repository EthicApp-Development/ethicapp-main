# Profile area

The React profile area of epic #1503. This folder holds the takeout export and import sections (#1582, sub-issue 06). Sub-issue 07 (#1583) adds the profile page at `/teacher/profile` beside them, mounts both sections, redirects `#!/profile` and removes the AngularJS page.

Until then the sections have no route of their own: the development route `/teacher/dev/takeout` (`src/dev/TakeoutDevPage.jsx`, registered only when `import.meta.env.DEV`) shows them against the stack's API. The AngularJS profile keeps its own takeout sections, `components/takeout-section.component.js` and `components/takeout-import-section.component.js`, which stay until 07.

## Takeout sections (`takeout/`)

| Component | Ports | Props |
| --- | --- | --- |
| `TakeoutExportSection.jsx` | "Download my data", epic #1296 | `api` (the takeout API) and `now` (the clock), both for tests |
| `TakeoutImportSection.jsx` | "Import my data", epic #1460 | `services`, `{ takeoutApi, casesApi, designsApi }` (`takeoutServices.js`), for tests |

Each section is a `<section>` labelled by its `h2` heading, so it reads as a region named "Descargar mis datos" or "Importar mis datos". The profile page decides the layout around them.

Both keep their state in a small store (`sectionStore.js`) that a plain controller updates from promises and timers, as the AngularJS controllers updated their `vm`: `takeoutExportController.js` and `takeoutImportController.js`. `useSectionController.js` creates the controller once, starts it on mount, stops it on unmount and reads the store with `useSyncExternalStore`. `takeoutExportView(state, now)` and `takeoutImportView(state)` derive what the markup shows (the status, which buttons, the file problem).

What they keep from the AngularJS sections:

- the same states and texts, with the AngularJS catalogs' `takeout_*` and `takeout_import_*` keys;
- the first read on mount, then a poll every `TAKEOUT_POLL_INTERVAL_MS` while a package is built or an import runs, scheduled only once the previous read settles; a failed poll keeps what is shown, a failed first read offers to try again, and nothing polls once the section is gone;
- the file checks before an upload (a `.zip` within the limit), the upload's progress, and the refusals of `takeoutImportUploadFailure`;
- an expired session stops the import's polling and adds nothing: the app's expiry notice, started by `teacherApi`, takes over;
- the summary's links once the teacher's archived cases and designs are known: a case links to the AngularJS Cases page (`/home#!/cases`, `?tab=archived` for an archived one), a design to the React library (`/designs`, `?tab=archived`) through the router (`summaryLinks.js`).

What differs:

- The import names its limit and file sizes in binary units, the unit of the server's limit (`ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES`, 100 MiB by default): "100 MiB" where the AngularJS section showed "104,9 MB" (`importSizes.js`, keys `takeout_import_size_*`). The export's package size keeps the decimal units of `formatTakeoutSize`.
- A ready package that expires while the section is open stops offering its download at its expiry, through a timer; the AngularJS digest read the clock on every change.
- StrictMode starts and stops each section once as it mounts. A status read still in flight is kept, so the first read is sent once.

The pure helpers come from the AngularJS app through `@ethicapp/teacher-helpers`: `takeout.js` (states, error keys, dates, the download URL, decimal sizes) and `takeout-import.js` (states, codes, file checks, upload failures, the summary view). Sub-issue 09 (#1585) moves them here once no AngularJS page uses them.

## API (`takeout/takeoutApi.js`)

`createTakeoutApi(api)` over an API client (`src/api/apiClient.js`), and `takeoutApi` over `teacherApi`. It sends what the AngularJS `TakeoutService` sends.

| Method | Requests | Resolves |
| --- | --- | --- |
| `getLatest()` | GET `/takeout` | the latest request, or null |
| `requestPackage()` | POST `/takeout` | `{ outcome, request }`: `created`, `in_progress`, or `impersonation` with no request for the 403 `IMPERSONATION_NOT_ALLOWED` |
| `downloadUrl(id)` | none | `/takeout/:id/download` |
| `getLatestImport()` | GET `/takeout/imports/latest` | `{ import, maxBytes }`, `maxBytes` null unless a positive number |
| `uploadImport(file, { onProgress, signal })` | POST `/takeout/imports`, the file in the multipart field `package` | the recorded import |

A refusal rejects with the client's `ApiError`, whose `body` carries the route's `code` and its `maxBytes` or `import`; an answer of another shape rejects with an `Error`. The upload goes through the client's `upload` method, which sends the body on XMLHttpRequest because fetch reports no upload progress; it answers with the same results, errors and expiry as the client's other calls.

The import's summary also reads the teacher's archived cases (`casesApi.archived()`, GET `/cases?scope=archived`) and designs (`designsApi.list()`), from `src/designs/api/`.

## Tests

`takeout/__tests__/` covers every state of both sections over a fake API client (`takeoutTestSupport.jsx`), with fake timers for the polling and the expiry, plus the API module, the sizes and the links. The takeout tests of `e2e/teacher/tests/profile.spec.js` run against the development route with `E2E_TAKEOUT_SECTIONS_URL=/teacher/dev/takeout`.
