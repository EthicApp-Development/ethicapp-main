# Profile area

The React profile area of epic #1503: the profile page at `/teacher/profile` (#1583, sub-issue 07) and the takeout export and import sections it mounts (#1582, sub-issue 06). The AngularJS route `#!/profile` redirects to the page (`REACT_ROUTE_REDIRECTS`), both shells' profile links lead to it, and the AngularJS page, its controller and its takeout components are gone.

## The page (`ProfilePage.jsx`)

The route `profile`. `Profile` takes `api` (the profile API), `languagesApi` (`{ languages() }`, `designsApi` by default) and `takeout` (whether to mount the takeout sections) for tests. It holds, as the AngularJS page did:

- the picture, with its "change" button over a hidden file input (`accept` JPG and PNG), the name and the role. A chosen picture shows at once from an object URL, with its file name; a file that is not a JPG or PNG, or larger than 500 KB, is refused before it is sent (`avatarFileProblem`), as the server would refuse it;
- the first and last name, the gender and the preferred language (GET `/languages`, labelled by their native names), saved together with the picture by "Save profile";
- "Change password", whose dialog (`PasswordResetDialog.jsx`, on the dashboard's `ModalDialog`) asks before emailing the reset link;
- the takeout export and import sections, below.

`useProfilePage.js` keeps the state: the profile (read once on mount, GET `/users/profile`), the form, the chosen picture, the save, and one notice at a time (`useTimedNotice` of the designs library). `profileForm.js` holds the plain rules: the form's values (an unknown gender is "O"), the language the select shows (the profile's, else the page's locale, else the first, as the AngularJS page chose), the picture's checks, the save's refusals by the server's `error` (`profile_avatar_*`, else `profile_update_error`) and the saved profile.

What a save does:

1. POST `/users/profile`, as JSON, or as multipart with the picture in `avatar`. No reCAPTCHA token: the endpoint stopped asking a signed-in teacher for one (decision of 2026-12-30 in the epic). An empty language is not sent, so the server keeps the saved one.
2. The page takes the saved fields and the server's answer (the picture's paths, the normalized locale), and renews the picture's cache token.
3. The shell gets the saved profile through `publishProfile` of its data source (`src/shell/shellData.js`): the top bar shows the new name and picture, with a new avatar token, without another read.
4. The app switches to the saved language through the i18n provider's `setLocale` (#1509), when it differs; the provider has no `persistLocale`, since the save already stored it.

An expired session shows no notice of its own: the app's expiry notice takes over.

Fixes over the AngularJS page: the gender options are always in the page's language (AngularJS translated them once and missed later language changes); each label names its own control (the "Change password" label pointed at the gender select); the picture's alternative text is translated (`profile_avatar_alt`); es_CL's `gender` reads "Género". The dialog's close button is named "Cerrar"/"Close" (`profile_password_reset_close`) so that it is not a second "Cancelar".

The password reset sends what the AngularJS page sent, POST `/api/auth/forgot` with the teacher's email, plus the CSRF token auth-backend requires of every POST (GET `/api/auth/csrf-token`), which the AngularJS page did not send. It sends no reCAPTCHA token: auth-backend asks for none when a signed-in user asks for their own address (#1593, decision of 2026-12-30 in the epic). During an administrator's impersonation, auth-backend's session is the administrator's, so it still asks for a token and the dialog says the recovery could not start.

## API (`profileApi.js`)

`createProfileApi(api)` over an API client, and `profileApi` over `teacherApi`.

| Method | Requests | Resolves |
| --- | --- | --- |
| `load()` | GET `/users/profile` | the profile's `data`; an answer without it rejects |
| `save(fields)` | POST `/users/profile`: `firstname`, `lastname`, `sex`, `preferred_locale` (left out when empty), and `avatar` as multipart when given | the answer's `data`: the picture's paths and the normalized `preferred_locale` |
| `requestPasswordReset(email)` | GET `/api/auth/csrf-token`, then POST `/api/auth/forgot` with `X-CSRF-Token` | auth-backend's answer |

## Takeout sections (`takeout/`)

| Component | Ports | Props |
| --- | --- | --- |
| `TakeoutExportSection.jsx` | "Download my data", epic #1296 | `api` (the takeout API) and `now` (the clock), both for tests |
| `TakeoutImportSection.jsx` | "Import my data", epic #1460 | `services`, `{ takeoutApi, casesApi, designsApi }` (`takeoutServices.js`), for tests |

Each section is a `<section>` labelled by its `h2` heading, so it reads as a region named "Descargar mis datos" or "Importar mis datos". The profile page places them below the password section.

Both keep their state in a small store (`sectionStore.js`) that a plain controller updates from promises and timers, as the AngularJS controllers updated their `vm`: `takeoutExportController.js` and `takeoutImportController.js`. `useSectionController.js` creates the controller once, starts it on mount, stops it on unmount and reads the store with `useSyncExternalStore`. `takeoutExportView(state, now)` and `takeoutImportView(state)` derive what the markup shows (the status, which buttons, the file problem).

What they keep from the AngularJS sections:

- the same states and texts, with the AngularJS catalogs' `takeout_*` and `takeout_import_*` keys;
- the first read on mount, then a poll every `TAKEOUT_POLL_INTERVAL_MS` while a package is built or an import runs, scheduled only once the previous read settles; a failed poll keeps what is shown, a failed first read offers to try again, and nothing polls once the section is gone;
- the file checks before an upload (a `.zip` within the limit), the upload's progress, and the refusals of `takeoutImportUploadFailure`;
- an expired session stops the import's polling and adds nothing: the app's expiry notice, started by `teacherApi`, takes over;
- the summary's links once the teacher's archived cases and designs are known: a case links to the case library (`casesLibraryTarget` of `src/cases/caseLinks.js`: `/home#!/cases` until sub-issue 04 of epic #1504, `?tab=archived` for an archived one), a design to the React library (`/designs`, `?tab=archived`) through the router (`summaryLinks.js`).

What differs:

- The import names its limit and file sizes in binary units, the unit of the server's limit (`ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES`, 100 MiB by default): "100 MiB" where the AngularJS section showed "104,9 MB" (`importSizes.js`, keys `takeout_import_size_*`). The export's package size keeps the decimal units of `formatTakeoutSize`.
- A ready package that expires while the section is open stops offering its download at its expiry, through a timer; the AngularJS digest read the clock on every change.
- StrictMode starts and stops each section once as it mounts. A status read still in flight is kept, so the first read is sent once.

The pure helpers: `takeout/takeoutRequest.js` (states, error keys, dates, the download URL, decimal sizes), the AngularJS app's `takeout.js`, moved here in #1585; and `takeout-import.js` (states, codes, file checks, upload failures, the summary view), which no AngularJS code uses since #1583 but which stays in the AngularJS helpers, read through `@ethicapp/teacher-helpers`, because its `node:test` suite checks its codes against the backend's.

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

The import's summary also reads the teacher's archived cases (`casesApi.archived()` of `src/cases/api/`, GET `/cases?scope=archived`) and designs (`designsApi.list()` of `src/designs/api/`).

## Tests

`__tests__/` covers the page inside the teacher shell with the real catalogs, a fake profile API and a fake shell client (`ProfilePage.test.jsx`: the fields in the profile's language, the labels, a save that switches the language and refreshes the top bar, the picture, the refusals, the dialog), plus `profileForm.js` and `profileApi.js`.

`takeout/__tests__/` covers every state of both sections over a fake API client (`takeoutTestSupport.jsx`), with fake timers for the polling and the expiry, plus the API module, the sizes and the links.

`e2e/teacher/tests/profile.spec.js` runs against the page, the takeout tests included, sends the password reset request to auth-backend once per locale when `E2E_SEND_MAIL=1`, and saves the name and the language once, restoring them when it ends.
